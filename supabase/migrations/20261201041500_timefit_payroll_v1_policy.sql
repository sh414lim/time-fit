create function public.timefit_payroll_v1_manage_policy(
 p_org uuid,p_actor uuid,p_rules jsonb default null,p_start date default null,p_end date default null,p_expected integer default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare current_version integer; next_policy timefit_payroll_v1.policy_versions%rowtype; today_kr date;
begin
 if not exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=p_actor for share)
   then raise exception 'FORBIDDEN';end if;
 if p_rules is null and p_start is null and p_end is null and p_expected is null then
   return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',v.id,'organizationId',v.organization_id,'effectiveFrom',v.effective_from,'effectiveTo',v.effective_to,
    'version',v.version,'approved',true,'approvedBy',v.approved_by,'approvedAt',v.approved_at,'rules',v.rules
   ) order by version desc),'[]'::jsonb) from timefit_payroll_v1.policy_versions v where v.organization_id=p_org);
 end if;
 today_kr=(now() at time zone 'Asia/Seoul')::date;
 if p_start is null or p_start<today_kr or (p_end is not null and p_end<p_start)
   or p_expected is null or p_expected<0 or jsonb_typeof(p_rules) is distinct from 'object'
   or length(p_rules::text)>16000 or p_rules->>'rounding' is null
   or p_rules->>'rounding' not in ('HALF_UP','FLOOR','CEIL')
   or nullif(btrim(p_rules->>'approvalEvidence'),'') is null then raise exception 'INVALID_POLICY';end if;
 perform pg_advisory_xact_lock(hashtextextended('payroll-v1-policy:'||p_org::text,0));
 select coalesce(max(version),0) into current_version from timefit_payroll_v1.policy_versions where organization_id=p_org;
 if p_expected<>current_version then raise exception 'VERSION_CONFLICT';end if;
 if exists(select 1 from timefit_payroll_v1.policy_versions v where v.organization_id=p_org
     and daterange(v.effective_from,v.effective_to,'[]') && daterange(p_start,p_end,'[]'))
  then raise exception 'OVERLAPPING_VERSIONS';end if;
 if exists(select 1 from timefit_payroll_v1.runs r where r.organization_id=p_org
     and daterange(r.period_start,r.period_end,'[]') && daterange(p_start,p_end,'[]'))
  then raise exception 'POLICY_PERIOD_LOCKED';end if;
 insert into timefit_payroll_v1.policy_versions(organization_id,version,effective_from,effective_to,rules,approved_by)
   values(p_org,current_version+1,p_start,p_end,p_rules,p_actor) returning * into next_policy;
 return jsonb_build_object('id',next_policy.id,'version',next_policy.version);
end $$;
revoke all on function public.timefit_payroll_v1_manage_policy(uuid,uuid,jsonb,date,date,integer) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_manage_policy(uuid,uuid,jsonb,date,date,integer) to service_role;
