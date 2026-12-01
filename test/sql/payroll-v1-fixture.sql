\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema extensions;
create table auth.users(id uuid primary key);
create table public.timefit_user_organizations(id uuid primary key,owner_id uuid not null references auth.users(id));
create table public.timefit_user_staff(id uuid primary key,organization_id uuid not null references public.timefit_user_organizations(id),user_id uuid references auth.users(id));
create table public.timefit_user_memberships(organization_id uuid not null,user_id uuid not null, primary key(organization_id,user_id));
