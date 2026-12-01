-- Resolve the latest completed revision for exactly this calendar month. Partial periods stay explicit by run ID.
create function public.timefit_payroll_v1_finalized_month(p_org uuid,p_month date,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare run_id uuid;
begin
 if not exists(select 1 from public.timefit_user_organizations o where o.id=p_org and o.owner_id=p_actor for share)
 then raise exception 'FORBIDDEN'; end if;
 if p_month is null or extract(day from p_month)<>1 then raise exception 'INVALID_PERIOD'; end if;
 select r.id into run_id from timefit_payroll_v1.runs r
 where r.organization_id=p_org and r.period_start=p_month
   and r.period_end=(p_month+interval '1 month - 1 day')::date and r.status='FINALIZED'
 order by r.revision desc limit 1;
 if not found then raise exception 'DOCUMENT_SOURCE_NOT_FOUND'; end if;
 return public.timefit_payroll_v1_document_source(p_org,run_id,p_actor,null);
end $$;
revoke all on function public.timefit_payroll_v1_finalized_month(uuid,date,uuid) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_finalized_month(uuid,date,uuid) to service_role;

-- Production HTTP path always confines worker documents to the selected pilot.
create function public.timefit_payroll_v1_own_payslips_in_org(p_actor uuid,p_org uuid,p_doc uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare output jsonb;
begin
 if p_actor is null or p_org is null then raise exception 'FORBIDDEN'; end if;
 if p_doc is null then
   select coalesce(jsonb_agg(x),'[]'::jsonb) into output from (
     select p.id,p.paid_on,p.issued_at,r.period_start,r.period_end,r.revision
     from timefit_payroll_v1.payslips p join timefit_payroll_v1.runs r on r.id=p.run_id and r.status='FINALIZED'
     join public.timefit_user_staff st on st.id=p.staff_id and st.organization_id=r.organization_id and st.user_id=p_actor
     where r.organization_id=p_org and p.recipient_user_id=p_actor
       and exists(select 1 from public.timefit_user_memberships m where m.organization_id=r.organization_id and m.user_id=p_actor)
     order by p.issued_at desc,p.id limit 100
   ) x;
 else
   select jsonb_build_object('pdf',encode(p.content,'base64'),'sha256',p.sha256) into output
     from timefit_payroll_v1.payslips p join timefit_payroll_v1.runs r on r.id=p.run_id and r.status='FINALIZED'
     join public.timefit_user_staff st on st.id=p.staff_id and st.organization_id=r.organization_id and st.user_id=p_actor
     where r.organization_id=p_org and p.id=p_doc and p.recipient_user_id=p_actor
       and exists(select 1 from public.timefit_user_memberships m where m.organization_id=r.organization_id and m.user_id=p_actor);
   if not found then raise exception 'DOCUMENT_NOT_FOUND'; end if;
   insert into timefit_payroll_v1.delivery_events(document_id,actor_id,event) values(p_doc,p_actor,'DOWNLOAD_REQUESTED');
 end if;
 return output;
end $$;
revoke all on function public.timefit_payroll_v1_own_payslips_in_org(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_own_payslips_in_org(uuid,uuid,uuid) to service_role;
