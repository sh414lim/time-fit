-- Return one owner-scoped finalized read model; never called directly from the browser.
create function public.timefit_payroll_v1_document_source(p_org uuid,p_run uuid,p_actor uuid,p_staff uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; site text;
begin
 select o.name into site from public.timefit_user_organizations o where o.id=p_org and o.owner_id=p_actor for share;
 if not found then raise exception 'FORBIDDEN'; end if;
 select jsonb_build_object(
   'id',r.id,'organizationId',r.organization_id,'periodStart',r.period_start,'periodEnd',r.period_end,
   'scheduledPayDate',r.scheduled_pay_date,'createdOn',(r.created_at at time zone 'Asia/Seoul')::date,
   'revision',r.revision,'state',r.status,'siteName',site,'issuerName',site,'siteCode',left(r.organization_id::text,8),
   'employees',(select coalesce(jsonb_agg(s.payload order by s.staff_id),'[]'::jsonb)
      from timefit_payroll_v1.snapshots s where s.run_id=r.id and (p_staff is null or s.staff_id=p_staff))
 )
 into result from timefit_payroll_v1.runs r where r.id=p_run and r.organization_id=p_org and r.status='FINALIZED';
 if result is null or jsonb_array_length(result->'employees')=0 then raise exception 'DOCUMENT_SOURCE_NOT_FOUND'; end if;
 return result;
end $$;
revoke all on function public.timefit_payroll_v1_document_source(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_document_source(uuid,uuid,uuid,uuid) to service_role;
