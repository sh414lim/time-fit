-- Additive and isolated; does not replace any current web/mobile writer.
create extension if not exists btree_gist with schema extensions;
set local search_path = pg_catalog, public, extensions;
create schema if not exists timefit_payroll_v1;
revoke all on schema timefit_payroll_v1 from public, anon, authenticated;
create table timefit_payroll_v1.policy_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id),
  version integer not null check (version > 0),
  effective_from date not null,
  effective_to date,
  rules jsonb not null check (jsonb_typeof(rules) = 'object'),
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default now(),
  unique (organization_id,version),
  check (effective_to is null or effective_to >= effective_from),
  exclude using gist (
    organization_id with =,
    daterange(effective_from,effective_to,'[]') with &&
  )
);
create table timefit_payroll_v1.runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id),
  issuer_name text not null check(length(issuer_name) between 1 and 500),
  period_start date not null,
  period_end date not null,
  scheduled_pay_date date not null,
  revision integer not null check(revision > 0),
  lock_version integer not null default 0 check(lock_version >= 0),
  status text not null default 'DRAFT' check(status in ('DRAFT','CALCULATED','IN_REVIEW','FINALIZED')),
  previous_run_id uuid references timefit_payroll_v1.runs(id),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  finalized_by uuid references auth.users(id),
  finalized_at timestamptz,
  unique(organization_id,period_start,period_end,revision),
  check(period_start <= period_end and scheduled_pay_date >= period_end),
  check ((status = 'FINALIZED' and finalized_at is not null and finalized_by is not null) or
    (status <> 'FINALIZED' and finalized_at is null and finalized_by is null))
);
create table timefit_payroll_v1.snapshots (
  run_id uuid not null references timefit_payroll_v1.runs(id),
  staff_id uuid not null references public.timefit_user_staff(id),
  gross bigint not null check(gross >= 0),
  deduction bigint not null check(deduction between 0 and gross),
  net bigint generated always as (gross - deduction) stored,
  payload jsonb not null check(jsonb_typeof(payload) = 'object'),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  primary key(run_id, staff_id),
  check ((reviewed_by is null) = (reviewed_at is null))
);
create table timefit_payroll_v1.audit (
  id bigint generated always as identity primary key,
  run_id uuid not null references timefit_payroll_v1.runs(id),
  action text not null,
  actor_id uuid not null references auth.users(id),
  reason text,
  created_at timestamptz not null default now()
);
create index on timefit_payroll_v1.audit(run_id, id);
alter table timefit_payroll_v1.policy_versions enable row level security;
alter table timefit_payroll_v1.runs enable row level security;
alter table timefit_payroll_v1.snapshots enable row level security;
alter table timefit_payroll_v1.audit enable row level security;
revoke all on all tables in schema timefit_payroll_v1 from public, anon, authenticated;
