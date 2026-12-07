-- TEST ONLY. NEVER load into Supabase or a database containing TimeFit data.
do $$ begin
  if current_database() not like 'timefit_food_review_%'
    or to_regclass('public.timefit_user_organizations') is not null then
    raise exception 'DISPOSABLE_EMPTY_REVIEW_DATABASE_REQUIRED';
  end if;
end $$;

do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;

create table public.timefit_user_organizations (
  id uuid primary key default gen_random_uuid(), name text not null, owner_id uuid not null references auth.users(id)
);
create table public.timefit_user_memberships (
  organization_id uuid not null references public.timefit_user_organizations(id),
  user_id uuid not null references auth.users(id), role text not null,
  primary key (organization_id,user_id)
);
create table public.timefit_user_cost_centers (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id),
  parent_id uuid, name text not null, unique (id,organization_id)
);
create table public.timefit_user_finance_documents (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id)
);
create table public.timefit_user_expenses (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id),
  total_amount bigint not null, currency text not null default 'KRW'
);
create table public.timefit_user_receipt_extractions (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id),
  document_id uuid not null references public.timefit_user_finance_documents(id)
);
create table public.timefit_user_receipt_line_items (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id),
  document_id uuid not null references public.timefit_user_finance_documents(id),
  extraction_id uuid not null references public.timefit_user_receipt_extractions(id)
);
create table public.timefit_user_management_accounts (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.timefit_user_organizations(id),
  user_id uuid not null references auth.users(id), status text not null, unique (organization_id,user_id)
);
create table public.timefit_user_management_permissions (
  management_account_id uuid not null references public.timefit_user_management_accounts(id),
  permission_code text not null check (permission_code in ('finance.view','employee.view')),
  allowed boolean not null default true, primary key (management_account_id,permission_code)
);
create table public.timefit_user_management_cost_center_scopes (
  management_account_id uuid not null references public.timefit_user_management_accounts(id),
  cost_center_id uuid not null references public.timefit_user_cost_centers(id), primary key (management_account_id,cost_center_id)
);
create function public.timefit_user_is_organization_owner(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=auth.uid())
    or exists(select 1 from public.timefit_user_memberships where organization_id=p_org and user_id=auth.uid() and role='manager');
$$;

-- Fixtures model only required legacy columns. They do NOT establish live
-- migration compatibility, Supabase Auth/PostgREST behavior, or real JWT tests.
