-- WEB-R03 candidate. Additive. Deploy only after a tested cutover prevents old direct writers.
do $migration$
begin
alter table public.timefit_user_payroll_drafts
  add column if not exists atomic_request_id uuid,
  add column if not exists atomic_request_hash text,
  add column if not exists atomic_saved_at timestamptz;

create or replace function public.timefit_user_save_payroll_draft_atomic(
  p_organization_id uuid,
  p_month date,
  p_expected_updated_at timestamptz,
  p_request_id uuid,
  p_lines jsonb
) returns public.timefit_user_payroll_drafts
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  actor uuid := auth.uid();
  draft public.timefit_user_payroll_drafts;
  payload_hash text;
  saved_at timestamptz;
begin
  -- The legacy owner helper also accepts manager memberships. Financial
  -- writes require the explicit owner, matching the attendance correction RPC.
  if actor is null or not exists (
    select 1 from public.timefit_user_organizations
    where id = p_organization_id and owner_id = actor
  ) then
    raise exception 'payroll_draft_forbidden';
  end if;
  if p_month is null or date_trunc('month', p_month)::date <> p_month
      or p_request_id is null or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'invalid_payroll_draft';
  end if;
  if jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 5000 then
    raise exception 'invalid_payroll_draft_lines';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as req(staff_id uuid)
    left join public.timefit_user_staff s on s.id = req.staff_id and s.organization_id = p_organization_id
    where s.id is null
  ) or (
    select count(distinct x.staff_id) from jsonb_to_recordset(p_lines) as x(staff_id uuid)
  ) <> jsonb_array_length(p_lines) then
    raise exception 'invalid_payroll_draft_staff';
  end if;

  payload_hash := encode(sha256(convert_to(p_lines::text, 'UTF8')), 'hex');
  if p_expected_updated_at is null then
    insert into public.timefit_user_payroll_drafts(organization_id, settlement_month, status, created_by, updated_by)
      values(p_organization_id, p_month, 'draft', actor, actor)
      on conflict(organization_id, settlement_month) do nothing
      returning * into draft;
  end if;
  if draft.id is null then
    select * into draft from public.timefit_user_payroll_drafts
      where organization_id = p_organization_id and settlement_month = p_month for update;
    if draft.id is null then raise exception 'payroll_draft_changed'; end if;
    if draft.status = 'closed' then raise exception 'payroll_draft_closed'; end if;
    if draft.atomic_request_id = p_request_id and draft.atomic_saved_at = draft.updated_at then
      if draft.atomic_request_hash <> payload_hash or draft.updated_by is distinct from actor then
        raise exception 'payroll_draft_request_conflict';
      end if;
      return draft;
    end if;
    if draft.updated_at is distinct from p_expected_updated_at then raise exception 'payroll_draft_changed'; end if;
  end if;

  delete from public.timefit_user_payroll_draft_lines where payroll_draft_id = draft.id;
  insert into public.timefit_user_payroll_draft_lines(
    payroll_draft_id, staff_id, pay_type, applied_rate, scheduled_minutes, worked_minutes,
    completed_work_days, approved_leave_days, base_pay, adjustment_amount, adjustment_memo, estimated_total, calculation_note
  )
  select draft.id, l.staff_id, l.pay_type, coalesce(l.applied_rate,0), coalesce(l.scheduled_minutes,0),
    coalesce(l.worked_minutes,0), coalesce(l.completed_work_days,0), coalesce(l.approved_leave_days,0),
    coalesce(l.base_pay,0), coalesce(l.adjustment_amount,0), l.adjustment_memo, l.estimated_total, l.calculation_note
  from jsonb_to_recordset(p_lines) as l(
    staff_id uuid, pay_type public.timefit_user_pay_type, applied_rate numeric, scheduled_minutes integer,
    worked_minutes integer, completed_work_days numeric, approved_leave_days numeric, base_pay numeric,
    adjustment_amount numeric, adjustment_memo text, estimated_total numeric, calculation_note text
  );

  saved_at := clock_timestamp();
  update public.timefit_user_payroll_drafts set status = 'draft', updated_by = actor, updated_at = saved_at,
    atomic_request_id = p_request_id, atomic_request_hash = payload_hash, atomic_saved_at = saved_at
  where id = draft.id returning * into draft;
  return draft;
end;
$$;
revoke all on function public.timefit_user_save_payroll_draft_atomic(uuid,date,timestamptz,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.timefit_user_save_payroll_draft_atomic(uuid,date,timestamptz,uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';
end;
$migration$;
