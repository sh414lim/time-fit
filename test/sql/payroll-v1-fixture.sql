\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema extensions;
create table auth.users(id uuid primary key);
create table public.timefit_user_organizations(id uuid primary key,owner_id uuid not null references auth.users(id),name text not null default '가상 사업장');
create table public.timefit_user_staff(id uuid primary key,organization_id uuid not null references public.timefit_user_organizations(id),user_id uuid references auth.users(id));
create table public.timefit_user_memberships(organization_id uuid not null,user_id uuid not null, primary key(organization_id,user_id));
create table public.timefit_user_attendance_records(
 id uuid primary key, organization_id uuid not null, staff_id uuid not null, work_date date not null,
 checked_in_at timestamptz, checked_out_at timestamptz, updated_at timestamptz not null
);
