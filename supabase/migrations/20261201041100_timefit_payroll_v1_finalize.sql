create table timefit_payroll_v1.commands (
  run_id uuid not null references timefit_payroll_v1.runs(id),
  command_key uuid not null,
  request jsonb not null,
  response jsonb not null,
  primary key(run_id,command_key)
);
alter table timefit_payroll_v1.commands enable row level security;
revoke all on timefit_payroll_v1.commands from public,anon,authenticated;

create function timefit_payroll_v1.protect_finalized() returns trigger
language plpgsql set search_path=pg_catalog
as $$
declare parent_status text;
begin
  if tg_table_name = 'runs' then
    if old.status = 'FINALIZED' then raise exception 'RUN_LOCKED'; end if;
  else
    if tg_op = 'UPDATE' then
      if new.run_id is distinct from old.run_id or new.staff_id is distinct from old.staff_id then raise exception 'IMMUTABLE_ID'; end if;
    end if;
    select status into parent_status from timefit_payroll_v1.runs
      where id = case when tg_op='INSERT' then new.run_id else old.run_id end for update;
    if parent_status = 'FINALIZED' then raise exception 'RUN_LOCKED'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger protect_payroll_run before update or delete on timefit_payroll_v1.runs
 for each row execute function timefit_payroll_v1.protect_finalized();
create trigger protect_payroll_snapshot before insert or update or delete on timefit_payroll_v1.snapshots
 for each row execute function timefit_payroll_v1.protect_finalized();

-- No browser role can invoke this. The HTTP boundary derives p_actor from Supabase Auth.
create function public.timefit_payroll_v1_transition(
  p_org uuid, p_run uuid, p_actor uuid, p_key uuid, p_version integer,
  p_action text, p_staff uuid default null, p_reason text default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog
as $$
declare r timefit_payroll_v1.runs%rowtype;
  previous timefit_payroll_v1.commands%rowtype;
  request jsonb; result jsonb; next_id uuid; next_revision integer;
begin
  if not exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=p_actor for share)
    then raise exception 'FORBIDDEN'; end if;
  if p_key is null or p_version is null or p_version<0 or length(coalesce(p_reason,''))>1000
     or p_action is null or p_action not in ('REVIEW','FINALIZE','REVISE')
     or (p_action='REVIEW') <> (p_staff is not null) then raise exception 'INVALID_COMMAND'; end if;
  select * into r from timefit_payroll_v1.runs where id=p_run and organization_id=p_org for update;
  if not found then raise exception 'RUN_NOT_FOUND'; end if;
  request=jsonb_build_object('action',p_action,'version',p_version,'staff',p_staff,'reason',p_reason,'actor',p_actor);
  select * into previous from timefit_payroll_v1.commands where run_id=r.id and command_key=p_key;
  if found then
    if previous.request<>request then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return previous.response;
  end if;
  if r.lock_version<>p_version then raise exception 'VERSION_CONFLICT'; end if;

  if p_action='REVIEW' then
    if r.status not in ('CALCULATED','IN_REVIEW') then raise exception 'REVIEW_REQUIRED'; end if;
    update timefit_payroll_v1.snapshots s set reviewed_at=clock_timestamp(), reviewed_by=p_actor
      where s.run_id=r.id and s.staff_id=p_staff and exists(
        select 1 from public.timefit_user_staff st where st.id=s.staff_id and st.organization_id=p_org);
    if not found then raise exception 'STAFF_NOT_FOUND'; end if;
    update timefit_payroll_v1.runs set status='IN_REVIEW',lock_version=lock_version+1 where id=r.id returning * into r;
  elsif p_action='FINALIZE' then
    if r.status='FINALIZED' then raise exception 'RUN_LOCKED'; end if;
    if r.status<>'IN_REVIEW'
      or not exists(select 1 from timefit_payroll_v1.snapshots s where s.run_id=r.id)
      or exists(select 1 from timefit_payroll_v1.snapshots s where s.run_id=r.id and
        (s.reviewed_by is null or not exists(select 1 from public.timefit_user_staff st where st.id=s.staff_id and st.organization_id=p_org)))
      then raise exception 'REVIEW_REQUIRED'; end if;
    perform 1 from public.timefit_user_attendance_records a
      join timefit_payroll_v1.snapshots s on s.run_id=r.id and s.staff_id=a.staff_id
      where a.organization_id=p_org and a.work_date between r.period_start and r.period_end for share of a;
    if exists(select 1 from timefit_payroll_v1.snapshots s where s.run_id=r.id and (
      jsonb_typeof(s.payload#>'{attendance,lines}') is distinct from 'array'
      or jsonb_array_length(s.payload#>'{attendance,lines}') <> (
        select count(*) from public.timefit_user_attendance_records a where a.organization_id=p_org and a.staff_id=s.staff_id
          and a.work_date between r.period_start and r.period_end
      )
      or exists(select 1 from jsonb_array_elements(s.payload#>'{attendance,lines}') as l(el) where not exists(
        select 1 from public.timefit_user_attendance_records a where a.id=(el->>'attendanceId')::uuid and a.organization_id=p_org and a.staff_id=s.staff_id
          and a.work_date between r.period_start and r.period_end and a.updated_at=(el->>'sourceVersion')::timestamptz
          and a.checked_in_at=(el->>'from')::timestamptz and a.checked_out_at=(el->>'to')::timestamptz
      ))
    )) then raise exception 'STALE_ATTENDANCE_REVIEW'; end if;
    update timefit_payroll_v1.runs set status='FINALIZED',lock_version=lock_version+1,
      finalized_at=clock_timestamp(),finalized_by=p_actor where id=r.id returning * into r;
  else
    if r.status<>'FINALIZED' or nullif(btrim(p_reason),'') is null then raise exception 'REVISION_REASON_REQUIRED'; end if;
    -- Lock an organization/month across revisions without mutating the old record.
    perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||r.period_start::text||':'||r.period_end::text,0));
    select max(revision) into next_revision from timefit_payroll_v1.runs
      where organization_id=p_org and period_start=r.period_start and period_end=r.period_end;
    if r.revision<>next_revision then raise exception 'VERSION_CONFLICT'; end if;
    insert into timefit_payroll_v1.runs (organization_id,issuer_name,period_start,period_end,scheduled_pay_date,revision,previous_run_id,created_by)
      values (p_org,r.issuer_name,r.period_start,r.period_end,r.scheduled_pay_date,r.revision+1,r.id,p_actor)
      returning id into next_id;
  end if;
  insert into timefit_payroll_v1.audit(run_id,action,actor_id,reason) values(r.id,p_action,p_actor,p_reason);
  result=jsonb_build_object('runId',r.id,'state',r.status,'lockVersion',r.lock_version,'revisionRunId',next_id);
  insert into timefit_payroll_v1.commands values(r.id,p_key,request,result);
  return result;
end $$;
revoke all on function public.timefit_payroll_v1_transition(uuid,uuid,uuid,uuid,integer,text,uuid,text) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_transition(uuid,uuid,uuid,uuid,integer,text,uuid,text) to service_role;
