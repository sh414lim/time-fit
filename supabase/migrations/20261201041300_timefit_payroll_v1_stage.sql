-- Trusted worker boundary. No browser supplies calculated payloads to this RPC.
create function public.timefit_payroll_v1_stage(
  p_org uuid,p_run uuid,p_actor uuid,p_version integer,p_start date,p_end date,p_pay_day date,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare current_run timefit_payroll_v1.runs%rowtype;
 rec jsonb; r_id uuid; staff uuid; gross_amount bigint; deductions_amount bigint;
 attendance jsonb; issuer text;
begin
 select name into issuer from public.timefit_user_organizations where id=p_org and owner_id=p_actor for share;
 if not found then raise exception 'FORBIDDEN'; end if;
 if p_start is null or p_end is null or p_end-p_start not between 0 and 30 or p_pay_day is null or p_pay_day<p_end
   or jsonb_typeof(p_payload) is distinct from 'array' then raise exception 'INVALID_PAYLOAD'; end if;
 if jsonb_array_length(p_payload) not between 1 and 250 then raise exception 'INVALID_PAYLOAD'; end if;
 perform pg_advisory_xact_lock(hashtextextended('payroll-v1-stage:'||p_org::text,0));
 if p_run is null then
   if p_version is distinct from 0 or exists(select 1 from timefit_payroll_v1.runs r
    where r.organization_id=p_org and daterange(r.period_start,r.period_end,'[]') && daterange(p_start,p_end,'[]'))
   then raise exception 'PERIOD_CONFLICT'; end if;
   insert into timefit_payroll_v1.runs(organization_id,issuer_name,period_start,period_end,scheduled_pay_date,revision,created_by)
    values(p_org,issuer,p_start,p_end,p_pay_day,1,p_actor) returning * into current_run;
 else
   select * into current_run from timefit_payroll_v1.runs where id=p_run and organization_id=p_org for update;
   if not found then raise exception 'RUN_NOT_FOUND'; end if;
   if current_run.status='FINALIZED' then raise exception 'RUN_LOCKED'; end if;
   if current_run.lock_version is distinct from p_version then raise exception 'VERSION_CONFLICT'; end if;
   if (p_start,p_end,p_pay_day) is distinct from (current_run.period_start,current_run.period_end,current_run.scheduled_pay_date)
    then raise exception 'PERIOD_CONFLICT'; end if;
 end if;
 r_id=current_run.id;
 -- All work is transactional. A bad later employee leaves the old snapshots intact.
 delete from timefit_payroll_v1.snapshots where run_id=r_id;
 for rec in select val from jsonb_array_elements(p_payload) a(val) loop
   staff=(rec#>>'{employee,id}')::uuid;
   if (rec->>'organizationId')::uuid is distinct from p_org
    or (rec->>'periodStart')::date is distinct from p_start or (rec->>'periodEnd')::date is distinct from p_end
    or not exists(select 1 from public.timefit_user_staff s where s.id=staff and s.organization_id=p_org for share)
    then raise exception 'SCOPE_MISMATCH'; end if;
   if nullif(rec->>'reviewEvidence','') is null or rec->>'currency' is distinct from 'KRW'
      or jsonb_typeof(rec->'earnings') is distinct from 'array' or jsonb_typeof(rec->'deductions') is distinct from 'array'
      or jsonb_typeof(rec#>'{attendance,lines}') is distinct from 'array' then raise exception 'INVALID_PAYLOAD'; end if;
   attendance=rec#>'{attendance,lines}';
   perform 1 from public.timefit_user_attendance_records a where a.organization_id=p_org and a.staff_id=staff
    and a.work_date between p_start and p_end for share;
   if (select count(*) from public.timefit_user_attendance_records a where a.organization_id=p_org and a.staff_id=staff and a.work_date between p_start and p_end) <> jsonb_array_length(attendance)
    or (select count(distinct el->>'attendanceId') from jsonb_array_elements(attendance) as e(el)) <> jsonb_array_length(attendance)
    or exists(select 1 from jsonb_array_elements(attendance) as e(el) where not exists(
      select 1 from public.timefit_user_attendance_records a where a.id=(el->>'attendanceId')::uuid
        and a.organization_id=p_org and a.staff_id=staff and a.work_date between p_start and p_end
        and a.updated_at=(el->>'sourceVersion')::timestamptz and a.checked_in_at=(el->>'from')::timestamptz
        and a.checked_out_at=(el->>'to')::timestamptz
    )) then raise exception 'STALE_ATTENDANCE_REVIEW'; end if;
   select coalesce(sum((x->>'amount')::bigint),0) into gross_amount from jsonb_array_elements(rec->'earnings') t(x);
   select coalesce(sum((x->>'amount')::bigint),0) into deductions_amount from jsonb_array_elements(rec->'deductions') t(x);
   if gross_amount is distinct from (rec->>'gross')::bigint or deductions_amount is distinct from (rec->>'deduction')::bigint
     or gross_amount-deductions_amount is distinct from (rec->>'net')::bigint then raise exception 'AMOUNT_MISMATCH'; end if;
   insert into timefit_payroll_v1.snapshots(run_id,staff_id,gross,deduction,payload)
    values(r_id,staff,gross_amount,deductions_amount,rec);
 end loop;
 update timefit_payroll_v1.runs set status='CALCULATED',lock_version=lock_version+1 where id=r_id returning * into current_run;
 insert into timefit_payroll_v1.audit(run_id,action,actor_id) values(r_id,'CALCULATE',p_actor);
 return jsonb_build_object('runId',r_id,'status',current_run.status,'lockVersion',current_run.lock_version);
end $$;
revoke all on function public.timefit_payroll_v1_stage(uuid,uuid,uuid,integer,date,date,date,jsonb) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_stage(uuid,uuid,uuid,integer,date,date,date,jsonb) to service_role;
