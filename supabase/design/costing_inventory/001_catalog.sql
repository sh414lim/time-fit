-- R5 DESIGN ONLY, 2026-12-07. Not an automatically applied migration.
-- Apply 001..009 together ONLY in a disposable review database first.
begin;

create schema timefit_food_private;
revoke all on schema timefit_food_private from public, anon, authenticated, service_role;

create domain timefit_food_private.quantity as numeric(20,8)
  check (value <> 'NaN'::numeric);
create domain timefit_food_private.unit_cost as numeric(24,10)
  check (value <> 'NaN'::numeric and value >= 0);
create domain timefit_food_private.amount as numeric(20,4)
  check (value <> 'NaN'::numeric and value >= 0);

-- Secure tables within the SAME transaction that creates them, including when
-- the host has permissive default grants. Every DDL module calls this before
-- COMMIT; security does not depend on reaching module 005 successfully.
create function timefit_food_private.lock_down_food_tables()
returns void language plpgsql set search_path = '' as $$
declare r record;
begin
  for r in select tablename from pg_catalog.pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'
  loop
    execute format('alter table public.%I enable row level security',r.tablename);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role',r.tablename);
    execute format('grant select on public.%I to service_role',r.tablename);
  end loop;
end $$;
revoke all on function timefit_food_private.lock_down_food_tables() from public,anon,authenticated,service_role;

-- Existing UUID PKs are globally unique, but composite keys let PostgreSQL
-- enforce organization consistency on ALL new references to these parents.
-- These are design-time additions; check live schema/locking before promotion.
alter table public.timefit_user_finance_documents
  add constraint food_finance_document_tenant_key unique (id, organization_id);
alter table public.timefit_user_expenses
  add constraint food_expense_tenant_key unique (id, organization_id);
alter table public.timefit_user_management_accounts
  add constraint food_management_account_tenant_key unique (id, organization_id);
alter table public.timefit_user_receipt_extractions
  add constraint food_receipt_extraction_tenant_key unique (id, document_id, organization_id);
alter table public.timefit_user_receipt_line_items
  add constraint food_receipt_line_tenant_key unique (id, organization_id);

create table public.timefit_user_food_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  code text not null check (length(btrim(code)) between 1 and 64),
  name text not null check (length(btrim(name)) between 1 and 200),
  kind text not null check (kind in ('raw','packaging','prep','menu','set')),
  base_unit text not null check (base_unit in ('g','mL','ea','portion','set')),
  cost_center_id uuid,
  status text not null default 'active' check (status in ('active','archived')),
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, code),
  foreign key (cost_center_id, organization_id)
    references public.timefit_user_cost_centers(id, organization_id) on delete restrict
);

create table public.timefit_user_food_item_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  version integer not null check (version > 0),
  valid_from timestamptz not null,
  edible_yield numeric(12,8) not null default 1
    check (edible_yield > 0 and edible_yield <= 1),
  density_g_per_ml timefit_food_private.quantity check (density_g_per_ml > 0),
  grams_per_each timefit_food_private.quantity check (grams_per_each > 0),
  specification jsonb not null default '{}'::jsonb check (jsonb_typeof(specification) = 'object'),
  created_at timestamptz not null default now(),
  unique (id, item_id, organization_id),
  unique (item_id, organization_id, version),
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  business_number text,
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);

create table public.timefit_user_food_skus (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  supplier_id uuid not null,
  item_id uuid not null,
  external_code text not null,
  display_name text not null,
  purchase_unit text not null,
  base_quantity_per_pack timefit_food_private.quantity not null check (base_quantity_per_pack > 0),
  revision bigint not null default 0 check (revision >= 0),
  status text not null default 'active' check (status in ('active','archived')),
  unique (id, item_id, supplier_id, organization_id),
  unique (supplier_id, organization_id, external_code),
  foreign key (supplier_id, organization_id)
    references public.timefit_user_food_suppliers(id, organization_id) on delete restrict,
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_cost_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  version integer not null check (version > 0),
  effective_at timestamptz not null,
  price_method text not null default 'latest_confirmed' check (price_method = 'latest_confirmed'),
  tax_basis text not null check (tax_basis in ('net_recoverable','gross_nonrecoverable')),
  freight_method text not null check (freight_method in ('excluded','proportional_value','manual')),
  display_rounding text not null default 'half_up_krw' check (display_rounding = 'half_up_krw'),
  currency text not null default 'KRW' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, version)
);

create table public.timefit_user_food_stock_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  code text not null,
  name text not null,
  cost_center_id uuid,
  status text not null default 'active' check (status in ('active','archived')),
  unique (id, organization_id),
  unique (organization_id, code),
  foreign key (cost_center_id, organization_id)
    references public.timefit_user_cost_centers(id, organization_id) on delete restrict
);

-- Scope rows restrict a delegated manager; NO rows means every location only
-- for that active management account with a separately granted stock permission.
create table public.timefit_user_food_stock_scopes (
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  management_account_id uuid not null,
  location_id uuid not null,
  primary key (management_account_id, location_id),
  foreign key (management_account_id, organization_id)
    references public.timefit_user_management_accounts(id, organization_id) on delete cascade,
  foreign key (location_id, organization_id)
    references public.timefit_user_food_stock_locations(id, organization_id) on delete restrict
);

-- Ordinary employees receive explicit, expiring location/task assignments.
-- They do not gain the general finance/cost management account permissions.
create table public.timefit_user_food_stock_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  user_id uuid not null,
  location_id uuid not null,
  permission_code text not null check (permission_code in
    ('stock.view','stock.receive','stock.produce','stock.consume','stock.waste','stock.transfer','stock.count.submit')),
  expires_at timestamptz,
  granted_by uuid not null,
  unique (id, organization_id),
  unique (organization_id, user_id, location_id, permission_code),
  foreign key (organization_id, user_id)
    references public.timefit_user_memberships(organization_id, user_id) on delete cascade,
  foreign key (location_id, organization_id)
    references public.timefit_user_food_stock_locations(id, organization_id) on delete restrict
);

create index food_item_center_idx on public.timefit_user_food_items(organization_id, cost_center_id);
create index food_item_version_current_idx on public.timefit_user_food_item_versions(organization_id, item_id, valid_from desc);
create index food_sku_item_idx on public.timefit_user_food_skus(organization_id, item_id);
create index food_location_center_idx on public.timefit_user_food_stock_locations(organization_id, cost_center_id);
create index food_scope_location_idx on public.timefit_user_food_stock_scopes(organization_id, location_id);
create index food_assignment_lookup_idx on public.timefit_user_food_stock_assignments(organization_id, user_id, location_id);

select timefit_food_private.lock_down_food_tables();
commit;
