-- A single confirmed date per finalized employee snapshot; never rewrite an issued date.
create table timefit_payroll_v1.payment_evidence (
 run_id uuid not null,
 staff_id uuid not null,
 paid_on date not null,
 primary key(run_id,staff_id),
 foreign key(run_id,staff_id) references timefit_payroll_v1.snapshots(run_id,staff_id)
);
alter table timefit_payroll_v1.payment_evidence enable row level security;
revoke all on timefit_payroll_v1.payment_evidence from public,anon,authenticated;

-- Different historical dates for the same snapshot violate the PK and stop the migration.
insert into timefit_payroll_v1.payment_evidence(run_id,staff_id,paid_on)
select distinct run_id,staff_id,paid_on from timefit_payroll_v1.payslips;

-- Add persisted payment evidence to the same owner-scoped source used by exports.
-- A missing issued statement is not evidence of nonpayment.
create or replace function public.timefit_payroll_v1_document_source(p_org uuid,p_run uuid,p_actor uuid,p_staff uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 if not exists (select 1 from public.timefit_user_organizations o where o.id=p_org and o.owner_id=p_actor for share)
 then raise exception 'FORBIDDEN'; end if;
 select jsonb_build_object(
   'id',r.id,'organizationId',r.organization_id,'periodStart',r.period_start,'periodEnd',r.period_end,
   'scheduledPayDate',r.scheduled_pay_date,'createdOn',(r.created_at at time zone 'Asia/Seoul')::date,
   'revision',r.revision,'state',r.status,'siteName',r.issuer_name,'issuerName',r.issuer_name,'siteCode',left(r.organization_id::text,8),
   'employees',st.employees
 )
 into result
 from timefit_payroll_v1.runs r
 cross join lateral (
   select coalesce(jsonb_agg(s.payload || jsonb_build_object('actualPayDate',p.paid_on) order by s.staff_id),'[]'::jsonb) employees
   from timefit_payroll_v1.snapshots s
   left join timefit_payroll_v1.payment_evidence p on p.run_id=s.run_id and p.staff_id=s.staff_id
   where s.run_id=r.id and (p_staff is null or s.staff_id=p_staff)
 ) st
 where r.id=p_run and r.organization_id=p_org and r.status='FINALIZED';
 if result is null or jsonb_array_length(result->'employees')=0 then raise exception 'DOCUMENT_SOURCE_NOT_FOUND'; end if;
 return result;
end $$;
revoke all on function public.timefit_payroll_v1_document_source(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_document_source(uuid,uuid,uuid,uuid) to service_role;

-- Serialize issuance for each finalized employee snapshot, including across template versions.
create function timefit_payroll_v1.enforce_payslip_payment_date()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 insert into timefit_payroll_v1.payment_evidence as evidence(run_id,staff_id,paid_on)
 values(new.run_id,new.staff_id,new.paid_on)
 on conflict(run_id,staff_id) do update set paid_on=evidence.paid_on
 where evidence.paid_on=excluded.paid_on;
 if not found then raise exception 'PAYMENT_DATE_CONFLICT'; end if;
 return new;
end $$;
revoke all on function timefit_payroll_v1.enforce_payslip_payment_date() from public,anon,authenticated;
create trigger enforce_payslip_payment_date before insert on timefit_payroll_v1.payslips
for each row execute function timefit_payroll_v1.enforce_payslip_payment_date();
