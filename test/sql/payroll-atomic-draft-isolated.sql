-- Run only on an empty disposable PostgreSQL database; not on Supabase or production.
\set ON_ERROR_STOP 1
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.timefit_user_organizations(id uuid primary key, owner_id uuid references auth.users);
create type public.timefit_user_pay_type as enum ('hourly','daily','monthly','annual');
create type public.timefit_user_role as enum ('manager','employee');
create table public.timefit_user_staff(id uuid primary key,organization_id uuid references public.timefit_user_organizations,
  pay_type public.timefit_user_pay_type,hourly_wage numeric,daily_wage numeric,monthly_salary numeric,joined_on date);
create function public.timefit_user_is_organization_owner(oid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.timefit_user_organizations where id=oid and owner_id=auth.uid())
$$;
create function public.timefit_user_has_membership_role(oid uuid, roles public.timefit_user_role[]) returns boolean language sql stable as $$
  select public.timefit_user_is_organization_owner(oid) and 'manager'::public.timefit_user_role=any(roles)
$$;
\ir ../../supabase/migrations/20260826001200_payroll_contracts_and_drafts.sql
\ir ../../supabase/migrations/20261130054500_payroll_atomic_draft_save.sql
insert into auth.users values ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into public.timefit_user_organizations values
('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),
('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
insert into public.timefit_user_staff(id,organization_id) values
('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001'),
('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002');
set request.jwt.claim.sub='10000000-0000-0000-0000-000000000001';
set role authenticated;
do $test$
declare
 o uuid:='20000000-0000-0000-0000-000000000001';
 a uuid:='40000000-0000-0000-0000-000000000001';
 b uuid:='40000000-0000-0000-0000-000000000002';
 f jsonb:='[{"staff_id":"30000000-0000-0000-0000-000000000001","pay_type":"hourly","estimated_total":102000}]';
 cross_staff jsonb:='[{"staff_id":"30000000-0000-0000-0000-000000000002","pay_type":"hourly","estimated_total":102000}]';
 stale public.timefit_user_payroll_drafts;
 d public.timefit_user_payroll_drafts;
begin
 select * into d from public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',null,a,f);
 stale:=d;
 select * into d from public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',null,a,f);
 if d.id <> stale.id or d.updated_at <> stale.updated_at then raise exception 'non-idempotent'; end if;
 begin
  perform public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',null,b,f);
  raise exception 'expected stale rejection';
 exception when others then if sqlerrm <> 'payroll_draft_changed' then raise; end if; end;
 begin
  perform public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',d.updated_at,b,cross_staff);
  raise exception 'expected cross-staff rejection';
 exception when others then if sqlerrm <> 'invalid_payroll_draft_staff' then raise; end if; end;
 begin
  perform public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',d.updated_at,b,f #- '{0,estimated_total}');
  raise exception 'expected atomic rollback';
 exception when not_null_violation then null; end;
 if (select count(*) from public.timefit_user_payroll_draft_lines where payroll_draft_id=d.id and estimated_total=102000) <> 1 then
  raise exception 'previous lines not readable through legacy query'; end if;
 if (select updated_at from public.timefit_user_payroll_drafts where id=d.id) <> d.updated_at then raise exception 'header changed on failure'; end if;
 select * into d from public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',d.updated_at,b,jsonb_set(f,'{0,estimated_total}','108000'));
 if (select count(*) from public.timefit_user_payroll_draft_lines where payroll_draft_id=d.id and estimated_total=108000) <> 1 then raise exception 'replacement failed'; end if;
 update public.timefit_user_payroll_drafts set status='closed' where id=d.id;
 begin
  perform public.timefit_user_save_payroll_draft_atomic(o,'2026-11-01',d.updated_at,nullif(a,b),f);
  raise exception 'expected reject closed';
 exception when others then if sqlerrm <> 'payroll_draft_closed' then raise; end if; end;
 begin
  perform public.timefit_user_save_payroll_draft_atomic('20000000-0000-0000-0000-000000000002','2026-11-01',null,a,cross_staff);
  raise exception 'expected owner check';
 exception when others then if sqlerrm <> 'payroll_draft_forbidden' then raise; end if; end;
 raise notice 'PASS: same-request replay, stale writer, organization/staff guards, transaction rollback, legacy read, and closed protection';
end
$test$;
