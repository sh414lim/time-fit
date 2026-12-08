-- Generated costing foundation; source modules remain the editable reference.
-- Native DDL and rollback-only contract tests must pass before applying.
-- 001_catalog.sql sha256=b3f9f3b865a1e0485c09e97da26decd15c68afb2d4b8a18e7004ed9cbb36f7b1
-- 002_procurement.sql sha256=4df6f5aa1c448e1c5cc397c2f3ab87aa723626fb72058ad88bd6b5e5330a233c
-- 003_recipes_and_costs.sql sha256=8e8915f65befb1555e06633f410ec5e6136933426133c0cdef230b33ad709a05
-- 004_inventory.sql sha256=f38aa257359021483ac587028867c70fbb8449af4fb6472176c123da4e398d35
-- 005_invariants.sql sha256=309d0404fc5dd561bd67be20d265f9daf3d5425b0453e47d5bb5bcd75c07c6eb
-- 006_stock_transactions.sql sha256=adec9a125c341132b264ea1b3f28520a63d0ff6350265e1e9e7dc3325576b7c0
-- 007_safe_reads.sql sha256=8708d85f2d34f7756a27eb39471aaad1932a65c1d76aa8e50237ab1b1677cbbf
-- 008_foreign_key_indexes.sql sha256=a510a29f86dc916199bc52fac7e154e3d513365edcc41f1ebd2b54f16ef1dad3
-- 009_platform_foundations.sql sha256=2c7decc817ecb101f5d198fb7ada35f394ebf2f464385d2f0b68df7138cb088c
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';

do $$ begin
  if to_regnamespace('timefit_food_private') is not null or exists (
    select 1 from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'
  ) then raise exception 'FOOD_FOUNDATION_ALREADY_EXISTS_RECONCILE_MIGRATIONS'; end if;
end $$;


-- SOURCE: 001_catalog.sql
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

-- SOURCE: 002_procurement.sql
create table public.timefit_user_food_supplier_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  supplier_id uuid not null,
  provider text not null,
  provider_account_key text not null,
  credential_ref text not null, -- server vault reference ONLY; never a token/password
  allowed_scopes text[] not null default '{}',
  status text not null check (status in ('pending','active','suspended','revoked')),
  last_success_at timestamptz,
  cursor_ref text,
  revision bigint not null default 0 check (revision >= 0),
  unique (id, organization_id),
  unique (organization_id, provider, provider_account_key),
  foreign key (supplier_id, organization_id)
    references public.timefit_user_food_suppliers(id, organization_id) on delete restrict
);

create table public.timefit_user_food_supplier_sync_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  connection_id uuid not null,
  idempotency_key text not null,
  status text not null check (status in ('queued','running','succeeded','partial','failed')),
  started_at timestamptz,
  completed_at timestamptz,
  source_watermark timestamptz,
  counts jsonb not null default '{}'::jsonb,
  error_code text,
  unique (id, organization_id),
  unique (organization_id, idempotency_key),
  foreign key (connection_id, organization_id)
    references public.timefit_user_food_supplier_connections(id, organization_id) on delete restrict
);

create table public.timefit_user_food_procurement_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  connection_id uuid,
  sync_run_id uuid,
  finance_document_id uuid,
  receipt_extraction_id uuid,
  source_kind text not null check (source_kind in
    ('receipt','delivery_note','invoice','supplier_order','supplier_delivery','csv','manual')),
  provider text not null,
  account_scope text not null,
  external_key text not null,
  external_revision text not null,
  content_sha256 text check (content_sha256 ~ '^[a-f0-9]{64}$'),
  raw_payload_ref text,
  occurred_at timestamptz,
  imported_at timestamptz not null default now(),
  status text not null default 'candidate' check (status in ('candidate','review_required','matched','excluded')),
  extractor_version text,
  unique (id, organization_id),
  unique (organization_id, provider, account_scope, external_key, external_revision),
  check (receipt_extraction_id is null or finance_document_id is not null),
  foreign key (connection_id, organization_id)
    references public.timefit_user_food_supplier_connections(id, organization_id) on delete restrict,
  foreign key (sync_run_id, organization_id)
    references public.timefit_user_food_supplier_sync_runs(id, organization_id) on delete restrict,
  foreign key (finance_document_id, organization_id)
    references public.timefit_user_finance_documents(id, organization_id) on delete restrict,
  foreign key (receipt_extraction_id, finance_document_id, organization_id)
    references public.timefit_user_receipt_extractions(id, document_id, organization_id) on delete restrict
);

create table public.timefit_user_food_procurement_source_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  source_id uuid not null,
  finance_receipt_line_item_id uuid,
  line_key text not null,
  name_raw text,
  quantity_raw text,
  unit_raw text,
  normalized_candidate jsonb not null default '{}'::jsonb,
  confidence numeric(5,4) check (confidence >= 0 and confidence <= 1),
  validation_codes text[] not null default '{}',
  unique (id, organization_id),
  unique (source_id, organization_id, line_key),
  foreign key (source_id, organization_id)
    references public.timefit_user_food_procurement_sources(id, organization_id) on delete restrict,
  foreign key (finance_receipt_line_item_id, organization_id)
    references public.timefit_user_receipt_line_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_purchase_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  supplier_id uuid not null,
  business_key text not null,
  document_kind text not null check (document_kind in ('order','delivery','invoice','manual')),
  document_date date not null,
  currency text not null default 'KRW' check (currency ~ '^[A-Z]{3}$'),
  gross_amount timefit_food_private.amount,
  status text not null default 'draft' check (status in ('draft','confirmed','cancelled')),
  revision bigint not null default 0 check (revision >= 0),
  confirmed_at timestamptz,
  unique (id, organization_id),
  unique (id, supplier_id, organization_id),
  unique (organization_id, supplier_id, business_key),
  check ((status = 'confirmed') = (confirmed_at is not null)),
  foreign key (supplier_id, organization_id)
    references public.timefit_user_food_suppliers(id, organization_id) on delete restrict
);

create table public.timefit_user_food_purchase_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  purchase_document_id uuid not null,
  primary_source_line_id uuid,
  supplier_id uuid not null,
  item_id uuid not null,
  item_version_id uuid not null,
  sku_id uuid,
  line_number integer not null check (line_number > 0),
  pack_quantity timefit_food_private.quantity not null check (pack_quantity > 0),
  base_quantity_per_pack timefit_food_private.quantity not null check (base_quantity_per_pack > 0),
  purchase_unit_snapshot text not null,
  base_unit_snapshot text not null check (base_unit_snapshot in ('g','mL','ea','portion','set')),
  net_goods_amount timefit_food_private.amount,
  vat_amount timefit_food_private.amount,
  freight_amount timefit_food_private.amount,
  discount_amount timefit_food_private.amount not null default 0,
  tax_type text not null check (tax_type in ('taxable','tax_free','unknown')),
  cost_center_id uuid,
  unique (id, organization_id),
  unique (id, item_id, organization_id),
  unique (purchase_document_id, organization_id, line_number),
  foreign key (purchase_document_id, supplier_id, organization_id)
    references public.timefit_user_food_purchase_documents(id, supplier_id, organization_id) on delete restrict,
  foreign key (primary_source_line_id, organization_id)
    references public.timefit_user_food_procurement_source_lines(id, organization_id) on delete restrict,
  foreign key (item_version_id, item_id, organization_id)
    references public.timefit_user_food_item_versions(id, item_id, organization_id) on delete restrict,
  foreign key (sku_id, item_id, supplier_id, organization_id)
    references public.timefit_user_food_skus(id, item_id, supplier_id, organization_id) on delete restrict,
  foreign key (cost_center_id, organization_id)
    references public.timefit_user_cost_centers(id, organization_id) on delete restrict
);

-- Multiple documents and multiple deliveries can concern one purchase/order.
-- A confirmed price is NOT a physical receipt. Each receipt is one actual event.
create table public.timefit_user_food_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  supplier_id uuid not null,
  location_id uuid not null,
  delivery_key text not null,
  received_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft','confirmed')),
  confirmed_at timestamptz,
  revision bigint not null default 0 check (revision >= 0),
  unique (id, organization_id),
  unique (organization_id, supplier_id, delivery_key),
  check ((status = 'confirmed') = (confirmed_at is not null)),
  foreign key (supplier_id, organization_id)
    references public.timefit_user_food_suppliers(id, organization_id) on delete restrict,
  foreign key (location_id, organization_id)
    references public.timefit_user_food_stock_locations(id, organization_id) on delete restrict
);

create table public.timefit_user_food_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  receipt_id uuid not null,
  primary_source_line_id uuid,
  purchase_line_id uuid,
  item_id uuid not null,
  line_number integer not null check (line_number > 0),
  received_base_quantity timefit_food_private.quantity not null check (received_base_quantity > 0),
  quantity_evidence text not null,
  unique (id, item_id, organization_id),
  unique (receipt_id, organization_id, line_number),
  foreign key (receipt_id, organization_id)
    references public.timefit_user_food_receipts(id, organization_id) on delete restrict,
  foreign key (primary_source_line_id, organization_id)
    references public.timefit_user_food_procurement_source_lines(id, organization_id) on delete restrict,
  foreign key (purchase_line_id, item_id, organization_id)
    references public.timefit_user_food_purchase_lines(id, item_id, organization_id) on delete restrict,
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_procurement_evidence_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  source_id uuid not null,
  purchase_document_id uuid,
  receipt_id uuid,
  relation text not null check (relation in ('supports','duplicate_evidence','settles','corrects')),
  unique (id, organization_id),
  check (num_nonnulls(purchase_document_id, receipt_id) = 1),
  foreign key (source_id, organization_id)
    references public.timefit_user_food_procurement_sources(id, organization_id) on delete restrict,
  foreign key (purchase_document_id, organization_id)
    references public.timefit_user_food_purchase_documents(id, organization_id) on delete restrict,
  foreign key (receipt_id, organization_id)
    references public.timefit_user_food_receipts(id, organization_id) on delete restrict
);
create unique index food_evidence_purchase_key on public.timefit_user_food_procurement_evidence_links
  (organization_id, source_id, purchase_document_id, relation) where purchase_document_id is not null;
create unique index food_evidence_receipt_key on public.timefit_user_food_procurement_evidence_links
  (organization_id, source_id, receipt_id, relation) where receipt_id is not null;

create table public.timefit_user_food_price_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  purchase_line_id uuid,
  policy_id uuid not null,
  event_kind text not null check (event_kind in ('price','correction','reversal')),
  reverses_event_id uuid,
  effective_at timestamptz not null,
  confirmed_at timestamptz not null default now(),
  unit_cost_ap timefit_food_private.unit_cost,
  priced_cost_amount timefit_food_private.amount,
  priced_base_quantity timefit_food_private.quantity check (priced_base_quantity > 0),
  currency text not null default 'KRW' check (currency ~ '^[A-Z]{3}$'),
  cost_basis jsonb not null, -- actual priced denominator, tax/freight/discount snapshots
  reason text not null,
  idempotency_key text not null,
  unique (id, organization_id),
  unique (id, item_id, organization_id),
  unique (organization_id, idempotency_key),
  check ((event_kind = 'reversal' and reverses_event_id is not null
      and unit_cost_ap is null and priced_cost_amount is null and priced_base_quantity is null)
    or (event_kind <> 'reversal' and unit_cost_ap is not null
      and priced_cost_amount is not null and priced_base_quantity is not null
      and unit_cost_ap = round(priced_cost_amount / priced_base_quantity, 10))),
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict,
  foreign key (purchase_line_id, item_id, organization_id)
    references public.timefit_user_food_purchase_lines(id, item_id, organization_id) on delete restrict,
  foreign key (policy_id, organization_id)
    references public.timefit_user_food_cost_policies(id, organization_id) on delete restrict,
  foreign key (reverses_event_id, item_id, organization_id)
    references public.timefit_user_food_price_events(id, item_id, organization_id) on delete restrict
);
create unique index food_price_reversed_once on public.timefit_user_food_price_events
  (organization_id, reverses_event_id) where event_kind = 'reversal';

create table public.timefit_user_food_purchase_expense_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  purchase_document_id uuid not null,
  expense_id uuid not null,
  allocation_kind text not null check (allocation_kind in ('payment','refund')),
  allocated_amount timefit_food_private.amount not null check (allocated_amount > 0),
  currency text not null default 'KRW' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft' check (status in ('draft','confirmed','voided')),
  revision bigint not null default 0 check (revision >= 0),
  unique (id, organization_id),
  unique (organization_id, purchase_document_id, expense_id, allocation_kind),
  foreign key (purchase_document_id, organization_id)
    references public.timefit_user_food_purchase_documents(id, organization_id) on delete restrict,
  foreign key (expense_id, organization_id)
    references public.timefit_user_expenses(id, organization_id) on delete restrict
);

create index food_sync_connection_idx on public.timefit_user_food_supplier_sync_runs(organization_id, connection_id, started_at desc);
create index food_source_queue_idx on public.timefit_user_food_procurement_sources(organization_id, status, imported_at);
create index food_source_connection_idx on public.timefit_user_food_procurement_sources(organization_id, connection_id);
create index food_source_sync_idx on public.timefit_user_food_procurement_sources(organization_id, sync_run_id);
create index food_source_document_idx on public.timefit_user_food_procurement_sources(organization_id, finance_document_id);
create index food_purchase_supplier_idx on public.timefit_user_food_purchase_documents(organization_id, supplier_id, document_date desc);
create index food_purchase_item_idx on public.timefit_user_food_purchase_lines(organization_id, item_id);
create index food_receipt_location_idx on public.timefit_user_food_receipts(organization_id, location_id, received_at desc);
create index food_receipt_line_purchase_idx on public.timefit_user_food_receipt_lines(organization_id, purchase_line_id);
create index food_evidence_receipt_idx on public.timefit_user_food_procurement_evidence_links(organization_id, receipt_id);
create index food_evidence_purchase_idx on public.timefit_user_food_procurement_evidence_links(organization_id, purchase_document_id);
create index food_price_latest_idx on public.timefit_user_food_price_events(organization_id, item_id, effective_at desc, confirmed_at desc);
create index food_price_purchase_idx on public.timefit_user_food_price_events(organization_id, purchase_line_id);
create index food_expense_link_reverse_idx on public.timefit_user_food_purchase_expense_links(organization_id, expense_id);

select timefit_food_private.lock_down_food_tables();

-- SOURCE: 003_recipes_and_costs.sql
create table public.timefit_user_food_recipes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  output_item_id uuid not null,
  revision bigint not null default 0 check (revision >= 0),
  status text not null default 'active' check (status in ('active','archived')),
  unique (id, organization_id),
  unique (id, output_item_id, organization_id),
  unique (output_item_id, organization_id),
  foreign key (output_item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_recipe_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  recipe_id uuid not null,
  output_item_id uuid not null,
  version integer not null check (version > 0),
  status text not null default 'draft' check (status in ('draft','published')),
  output_quantity timefit_food_private.quantity not null check (output_quantity > 0),
  output_unit text not null check (output_unit in ('g','mL','ea','portion','set')),
  stock_mode text not null check (stock_mode in ('virtual','tracked')),
  manual_steps jsonb not null default '[]'::jsonb check (jsonb_typeof(manual_steps) = 'array'),
  revision bigint not null default 0 check (revision >= 0),
  published_at timestamptz,
  unique (id, organization_id),
  unique (id, output_item_id, organization_id),
  unique (recipe_id, organization_id, version),
  check ((status = 'published') = (published_at is not null)),
  foreign key (recipe_id, output_item_id, organization_id)
    references public.timefit_user_food_recipes(id, output_item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_recipe_components (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  recipe_version_id uuid not null,
  line_number integer not null check (line_number > 0),
  item_id uuid not null,
  item_version_id uuid,
  child_recipe_version_id uuid,
  quantity timefit_food_private.quantity not null check (quantity > 0),
  quantity_unit text not null check (quantity_unit in ('g','mL','ea','portion','set')),
  quantity_basis text not null check (quantity_basis in ('AP','EP','output')),
  channel text not null default 'all' check (channel in ('all','dine_in','takeout','delivery')),
  unique (id, organization_id),
  unique (recipe_version_id, organization_id, line_number),
  check (num_nonnulls(item_version_id, child_recipe_version_id) = 1),
  check ((child_recipe_version_id is not null and quantity_basis = 'output')
    or (item_version_id is not null and quantity_basis in ('AP','EP'))),
  foreign key (recipe_version_id, organization_id)
    references public.timefit_user_food_recipe_versions(id, organization_id) on delete restrict,
  foreign key (item_version_id, item_id, organization_id)
    references public.timefit_user_food_item_versions(id, item_id, organization_id) on delete restrict,
  foreign key (child_recipe_version_id, item_id, organization_id)
    references public.timefit_user_food_recipe_versions(id, output_item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_menu_price_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  version integer not null check (version > 0),
  channel text not null check (channel in ('dine_in','takeout','delivery')),
  effective_at timestamptz not null,
  gross_price timefit_food_private.amount not null,
  vat_rate numeric(12,8) check (vat_rate >= 0 and vat_rate <= 1),
  tax_type text not null check (tax_type in ('taxable','tax_free','unknown')),
  currency text not null default 'KRW' check (currency ~ '^[A-Z]{3}$'),
  unique (id, organization_id),
  unique (item_id, organization_id, channel, version),
  unique (id, item_id, organization_id),
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict
);

create table public.timefit_user_food_cost_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  policy_id uuid not null,
  input_sha256 text not null check (input_sha256 ~ '^[a-f0-9]{64}$'),
  input_revision bigint not null check (input_revision >= 0),
  engine_version text not null,
  input_manifest jsonb not null,
  status text not null check (status in ('running','computed','published','superseded','failed')),
  is_current boolean not null default false,
  as_of timestamptz not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (id, organization_id),
  unique (organization_id, input_sha256, engine_version),
  check (not is_current or status = 'published'),
  check (status <> 'published' or published_at is not null),
  foreign key (policy_id, organization_id)
    references public.timefit_user_food_cost_policies(id, organization_id) on delete restrict
);
create unique index food_cost_one_current on public.timefit_user_food_cost_runs(organization_id) where is_current;

create table public.timefit_user_food_cost_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  run_id uuid not null,
  recipe_version_id uuid not null,
  output_item_id uuid not null,
  menu_price_version_id uuid,
  channel text not null check (channel in ('dine_in','takeout','delivery')),
  sell_option_key text not null default '',
  calculation_status text not null check (calculation_status in ('complete','incomplete','blocked')),
  total_cost timefit_food_private.amount,
  known_partial_cost timefit_food_private.amount not null default 0,
  sell_price_net timefit_food_private.amount,
  cost_ratio numeric(24,10) check (cost_ratio >= 0 and cost_ratio <> 'NaN'::numeric),
  issue_codes text[] not null default '{}',
  unique (id, organization_id),
  unique (run_id, organization_id, recipe_version_id, channel, sell_option_key),
  check ((calculation_status = 'complete') = (total_cost is not null)),
  check (calculation_status = 'complete' or cost_ratio is null),
  check (cost_ratio is null or (sell_price_net is not null and sell_price_net>0 and total_cost is not null)),
  foreign key (run_id, organization_id)
    references public.timefit_user_food_cost_runs(id, organization_id) on delete restrict,
  foreign key (recipe_version_id, output_item_id, organization_id)
    references public.timefit_user_food_recipe_versions(id, output_item_id, organization_id) on delete restrict,
  foreign key (menu_price_version_id, output_item_id, organization_id)
    references public.timefit_user_food_menu_price_versions(id, item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_cost_snapshot_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  snapshot_id uuid not null,
  item_id uuid not null,
  item_version_id uuid not null,
  price_event_id uuid,
  component_path uuid[] not null,
  required_ap_quantity timefit_food_private.quantity not null check (required_ap_quantity > 0),
  applied_unit_cost timefit_food_private.unit_cost,
  line_cost timefit_food_private.amount,
  issue_code text,
  unique (id, organization_id),
  foreign key (snapshot_id, organization_id)
    references public.timefit_user_food_cost_snapshots(id, organization_id) on delete restrict,
  foreign key (item_version_id, item_id, organization_id)
    references public.timefit_user_food_item_versions(id, item_id, organization_id) on delete restrict,
  foreign key (price_event_id, item_id, organization_id)
    references public.timefit_user_food_price_events(id, item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_pos_mappings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  provider text not null,
  account_scope text not null,
  external_menu_key text not null,
  external_option_key text not null default '',
  channel text not null check (channel in ('dine_in','takeout','delivery')),
  recipe_version_id uuid not null,
  valid_from timestamptz not null,
  valid_to timestamptz,
  unique (id, organization_id),
  unique (organization_id, provider, account_scope, external_menu_key, external_option_key, channel, valid_from),
  check (valid_to is null or valid_to > valid_from),
  foreign key (recipe_version_id, organization_id)
    references public.timefit_user_food_recipe_versions(id, organization_id) on delete restrict
);
create unique index food_pos_mapping_one_current on public.timefit_user_food_pos_mappings
  (organization_id, provider, account_scope, external_menu_key, external_option_key, channel) where valid_to is null;

create table public.timefit_user_food_sales_line_facts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  provider text not null,
  account_scope text not null,
  order_key text not null,
  line_key text not null,
  option_key text not null default '',
  external_menu_key text not null,
  source_revision text not null,
  normalizer_version text not null,
  event_kind text not null check (event_kind in ('completed','amended','cancelled','refunded')),
  quantity timefit_food_private.quantity not null check (quantity >= 0),
  channel text not null check (channel in ('dine_in','takeout','delivery')),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  revenue_net timefit_food_private.amount,
  revenue_tax_status text not null check (revenue_tax_status in ('verified','unknown')),
  raw_source_ref text not null,
  unique (id, organization_id),
  unique (organization_id, provider, account_scope, order_key, line_key, option_key, source_revision),
  check (revenue_tax_status = 'verified' or revenue_net is null)
);

create table public.timefit_user_food_sales_cost_facts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  sales_line_id uuid not null,
  mapping_id uuid not null,
  snapshot_id uuid,
  action text not null check (action in ('consume','financial_refund','consumption_correction')),
  action_revision integer not null check (action_revision > 0),
  consumption_manifest jsonb not null,
  estimated_food_cost timefit_food_private.amount,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, sales_line_id, action, action_revision),
  foreign key (sales_line_id, organization_id)
    references public.timefit_user_food_sales_line_facts(id, organization_id) on delete restrict,
  foreign key (mapping_id, organization_id)
    references public.timefit_user_food_pos_mappings(id, organization_id) on delete restrict,
  foreign key (snapshot_id, organization_id)
    references public.timefit_user_food_cost_snapshots(id, organization_id) on delete restrict
);

-- Shared transactional outbox replaces recalculation_jobs and stock_jobs.
create table public.timefit_user_food_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  job_kind text not null check (job_kind in
    ('normalize_source','recalculate_cost','consume_sale','reconcile_stock','sync_supplier')),
  dedupe_key text not null,
  payload jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','succeeded','retry','dead','superseded')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  lease_owner text,
  lease_token uuid,
  lease_until timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, job_kind, dedupe_key),
  check (status <> 'running' or (lease_owner is not null and lease_token is not null and lease_until is not null))
);

create table public.timefit_user_food_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  actor_kind text not null check (actor_kind in ('user','worker','system')),
  actor_user_id uuid, -- captured by trusted write boundary, never a client input
  actor_ref text,
  action text not null,
  subject_type text not null,
  subject_id uuid,
  request_id text not null,
  safe_details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  check ((actor_kind = 'user' and actor_user_id is not null)
    or (actor_kind <> 'user' and actor_user_id is null and actor_ref is not null))
);

create index food_component_reverse_item_idx on public.timefit_user_food_recipe_components(organization_id, item_id, recipe_version_id);
create index food_component_reverse_recipe_idx on public.timefit_user_food_recipe_components(organization_id, child_recipe_version_id);
create index food_snapshot_recipe_idx on public.timefit_user_food_cost_snapshots(organization_id, recipe_version_id);
create index food_snapshot_line_parent_idx on public.timefit_user_food_cost_snapshot_lines(organization_id, snapshot_id);
create index food_snapshot_line_price_idx on public.timefit_user_food_cost_snapshot_lines(organization_id, price_event_id);
create index food_sales_time_idx on public.timefit_user_food_sales_line_facts(organization_id, occurred_at desc, id);
create index food_sales_cost_snapshot_idx on public.timefit_user_food_sales_cost_facts(organization_id, snapshot_id);
create index food_jobs_claim_idx on public.timefit_user_food_jobs(available_at, created_at, id) where status in ('queued','retry');
create index food_jobs_expired_lease_idx on public.timefit_user_food_jobs(lease_until) where status = 'running';
create index food_audit_subject_idx on public.timefit_user_food_audit_events(organization_id, subject_type, subject_id, created_at desc);

select timefit_food_private.lock_down_food_tables();

-- SOURCE: 004_inventory.sql
create table public.timefit_user_food_stock_item_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  location_id uuid not null,
  tracked_from timestamptz not null,
  opening_operation_id uuid,
  last_counted_at timestamptz,
  last_count_quantity timefit_food_private.quantity check (last_count_quantity >= 0),
  last_count_operation_id uuid,
  safety_quantity timefit_food_private.quantity not null default 0 check (safety_quantity >= 0),
  reorder_quantity timefit_food_private.quantity check (reorder_quantity > 0),
  picking_method text not null default 'FEFO' check (picking_method in ('FEFO','FIFO','manual')),
  status text not null default 'active' check (status in ('active','paused','archived')),
  revision bigint not null default 0 check (revision >= 0),
  unique (id, organization_id),
  unique (item_id, location_id, organization_id),
  check (num_nonnulls(last_counted_at, last_count_quantity, last_count_operation_id) in (0,3)),
  check (opening_operation_id is null or last_counted_at is not null),
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict,
  foreign key (location_id, organization_id)
    references public.timefit_user_food_stock_locations(id, organization_id) on delete restrict
);

create table public.timefit_user_food_stock_lots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  lot_key text not null,
  lot_kind text not null default 'physical' check (lot_kind in ('physical','unallocated')),
  expires_at timestamptz,
  receipt_line_id uuid,
  received_at timestamptz,
  unique (id, item_id, organization_id),
  unique (organization_id, item_id, lot_key),
  check (lot_kind <> 'unallocated' or expires_at is null),
  foreign key (item_id, organization_id)
    references public.timefit_user_food_items(id, organization_id) on delete restrict,
  foreign key (receipt_line_id, item_id, organization_id)
    references public.timefit_user_food_receipt_lines(id, item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_stock_counts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  location_id uuid not null,
  count_kind text not null check (count_kind in ('opening','cycle')),
  counted_at timestamptz not null,
  captured_ledger_seq bigint not null check (captured_ledger_seq >= 0),
  complete_lot_coverage boolean not null default false,
  counted_by uuid not null,
  submitted_by uuid,
  submitted_at timestamptz,
  session_key text,
  created_at timestamptz not null default now(),
  status text not null default 'draft' check (status in ('draft','submitted','applied')),
  revision bigint not null default 0 check (revision >= 0),
  applied_operation_id uuid,
  applied_at timestamptz,
  unique (id, organization_id),
  unique (id, location_id, organization_id),
  check ((status = 'applied') = (applied_operation_id is not null and applied_at is not null)),
  check (status='draft' or (submitted_by is not null and submitted_at is not null)),
  foreign key (location_id, organization_id)
    references public.timefit_user_food_stock_locations(id, organization_id) on delete restrict
);

create table public.timefit_user_food_stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  count_id uuid not null,
  location_id uuid not null,
  item_id uuid not null,
  lot_id uuid not null,
  condition text not null check (condition in ('available','held')),
  observed_quantity timefit_food_private.quantity not null check (observed_quantity >= 0),
  baseline_quantity timefit_food_private.quantity not null,
  unique (id, organization_id),
  unique (count_id, organization_id, item_id, lot_id, condition),
  foreign key (count_id, location_id, organization_id)
    references public.timefit_user_food_stock_counts(id, location_id, organization_id) on delete restrict,
  foreign key (item_id, location_id, organization_id)
    references public.timefit_user_food_stock_item_policies(item_id, location_id, organization_id) on delete restrict,
  foreign key (lot_id, item_id, organization_id)
    references public.timefit_user_food_stock_lots(id, item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_prep_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  recipe_version_id uuid not null,
  output_item_id uuid not null,
  output_lot_id uuid not null,
  actual_output_quantity timefit_food_private.quantity not null check (actual_output_quantity > 0),
  made_at timestamptz not null,
  batch_key text not null,
  unique (id, organization_id),
  unique (organization_id, batch_key),
  foreign key (recipe_version_id, output_item_id, organization_id)
    references public.timefit_user_food_recipe_versions(id, output_item_id, organization_id) on delete restrict,
  foreign key (output_lot_id, output_item_id, organization_id)
    references public.timefit_user_food_stock_lots(id, item_id, organization_id) on delete restrict
);

create sequence timefit_food_private.stock_ledger_seq;

create table public.timefit_user_food_stock_operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  operation_kind text not null check (operation_kind in
    ('receipt','production','transfer','waste','consume','sale','return_supplier','return_customer',
     'opening_count','count_adjustment','correction','reversal','hold')),
  status text not null default 'draft' check (status in ('draft','posted')),
  effective_at timestamptz not null,
  posted_at timestamptz,
  ledger_seq bigint unique,
  idempotency_key text not null,
  request_sha256 text not null check (request_sha256 ~ '^[a-f0-9]{64}$'),
  receipt_id uuid,
  prep_batch_id uuid,
  count_id uuid,
  sales_cost_fact_id uuid,
  related_operation_id uuid,
  reverses_operation_id uuid,
  allow_shortage boolean not null default false,
  reason text not null check (length(btrim(reason)) > 0),
  actor_kind text not null check (actor_kind in ('user','worker','system')),
  actor_user_id uuid,
  actor_ref text,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, idempotency_key),
  check ((status = 'posted') = (posted_at is not null and ledger_seq is not null)),
  check (not allow_shortage or operation_kind in ('sale','correction','reversal')),
  check ((operation_kind = 'receipt') = (receipt_id is not null)),
  check ((operation_kind = 'production') = (prep_batch_id is not null)),
  check ((operation_kind in ('opening_count','count_adjustment')) = (count_id is not null)),
  check ((operation_kind in ('sale','return_customer')) = (sales_cost_fact_id is not null)),
  check (operation_kind not in ('return_supplier','return_customer','correction') or related_operation_id is not null),
  check ((operation_kind = 'reversal') = (reverses_operation_id is not null)),
  check ((actor_kind = 'user' and actor_user_id is not null)
    or (actor_kind <> 'user' and actor_user_id is null and actor_ref is not null)),
  foreign key (receipt_id, organization_id)
    references public.timefit_user_food_receipts(id, organization_id) on delete restrict,
  foreign key (prep_batch_id, organization_id)
    references public.timefit_user_food_prep_batches(id, organization_id) on delete restrict,
  foreign key (count_id, organization_id)
    references public.timefit_user_food_stock_counts(id, organization_id) on delete restrict,
  foreign key (sales_cost_fact_id, organization_id)
    references public.timefit_user_food_sales_cost_facts(id, organization_id) on delete restrict,
  foreign key (related_operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict,
  foreign key (reverses_operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict
);
create unique index food_receipt_one_operation on public.timefit_user_food_stock_operations(organization_id, receipt_id) where receipt_id is not null;
create unique index food_batch_one_operation on public.timefit_user_food_stock_operations(organization_id, prep_batch_id) where prep_batch_id is not null;
create unique index food_count_one_operation on public.timefit_user_food_stock_operations(organization_id, count_id) where count_id is not null;
create unique index food_sale_one_operation on public.timefit_user_food_stock_operations(organization_id, sales_cost_fact_id) where operation_kind='sale';
create unique index food_reverse_once on public.timefit_user_food_stock_operations(organization_id, reverses_operation_id) where reverses_operation_id is not null;

create table public.timefit_user_food_stock_operation_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  operation_id uuid not null,
  item_id uuid not null,
  location_id uuid not null,
  lot_id uuid not null,
  condition text not null check (condition in ('available','held')),
  quantity_delta timefit_food_private.quantity not null,
  receipt_line_id uuid,
  unique (id, organization_id),
  unique (operation_id, organization_id, item_id, location_id, lot_id, condition),
  foreign key (operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict,
  foreign key (item_id, location_id, organization_id)
    references public.timefit_user_food_stock_item_policies(item_id, location_id, organization_id) on delete restrict,
  foreign key (lot_id, item_id, organization_id)
    references public.timefit_user_food_stock_lots(id, item_id, organization_id) on delete restrict,
  foreign key (receipt_line_id, item_id, organization_id)
    references public.timefit_user_food_receipt_lines(id, item_id, organization_id) on delete restrict
);

-- Rebuildable cache. 0 here is a delta until policy.opening_operation_id exists.
create table public.timefit_user_food_stock_balances (
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  item_id uuid not null,
  location_id uuid not null,
  lot_id uuid not null,
  condition text not null check (condition in ('available','held')),
  quantity timefit_food_private.quantity not null default 0,
  last_ledger_seq bigint not null check (last_ledger_seq > 0),
  revision bigint not null default 1 check (revision > 0),
  primary key (organization_id, item_id, location_id, lot_id, condition),
  foreign key (item_id, location_id, organization_id)
    references public.timefit_user_food_stock_item_policies(item_id, location_id, organization_id) on delete restrict,
  foreign key (lot_id, item_id, organization_id)
    references public.timefit_user_food_stock_lots(id, item_id, organization_id) on delete restrict
);

create table public.timefit_user_food_stock_source_bindings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  source_type text not null check (source_type in ('receipt','prep_batch','sales_fact','stock_count','manual')),
  source_key text not null,
  source_revision text not null,
  action text not null,
  operation_id uuid not null,
  request_sha256 text not null check (request_sha256 ~ '^[a-f0-9]{64}$'),
  unique (id, organization_id),
  unique (operation_id, organization_id),
  unique (organization_id, source_type, source_key, source_revision, action),
  foreign key (operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict
);

create table public.timefit_user_food_stock_period_locks (
  organization_id uuid primary key references public.timefit_user_organizations(id) on delete restrict,
  locked_before timestamptz not null,
  revision bigint not null default 0 check (revision >= 0),
  reason text not null
);

create table public.timefit_user_food_source_watermarks (
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  source_name text not null,
  latest_observed_at timestamptz,
  fully_processed_through timestamptz,
  last_success_at timestamptz,
  unresolved_count integer not null default 0 check (unresolved_count >= 0),
  status text not null check (status in ('healthy','delayed','gap','disabled')),
  revision bigint not null default 0 check (revision >= 0),
  primary key (organization_id, source_name)
);

alter table public.timefit_user_food_stock_item_policies
  add foreign key (opening_operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict,
  add foreign key (last_count_operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict;
alter table public.timefit_user_food_stock_counts
  add foreign key (applied_operation_id, organization_id)
    references public.timefit_user_food_stock_operations(id, organization_id) on delete restrict;

create index food_policy_location_idx on public.timefit_user_food_stock_item_policies(organization_id, location_id, status);
create index food_lot_expiry_idx on public.timefit_user_food_stock_lots(organization_id, item_id, expires_at);
create index food_count_queue_idx on public.timefit_user_food_stock_counts(organization_id, location_id, status, counted_at desc);
create index food_batch_recipe_idx on public.timefit_user_food_prep_batches(organization_id, recipe_version_id, made_at desc);
create index food_operation_time_idx on public.timefit_user_food_stock_operations(organization_id, effective_at, ledger_seq) where status = 'posted';
create index food_line_history_idx on public.timefit_user_food_stock_operation_lines(organization_id, item_id, location_id, operation_id);
create index food_line_operation_idx on public.timefit_user_food_stock_operation_lines(organization_id, operation_id);
create index food_balance_location_idx on public.timefit_user_food_stock_balances(organization_id, location_id, item_id);

select timefit_food_private.lock_down_food_tables();

-- SOURCE: 005_invariants.sql
create function timefit_food_private.immutable_row()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '55000', message = 'FOOD_IMMUTABLE_FACT';
end $$;

create function timefit_food_private.tenant_identity_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.organization_id is distinct from old.organization_id
     or (to_jsonb(new)->'id') is distinct from (to_jsonb(old)->'id') then
    raise exception using errcode = '23514', message = 'FOOD_TENANT_OR_ID_IMMUTABLE';
  end if;
  return new;
end $$;

-- All child edits lock their parent so publication/posting cannot race a line
-- insert, delete, or edit. Both old and new parent are checked on a reparent.
create function timefit_food_private.draft_child_guard()
returns trigger language plpgsql set search_path = '' as $$
declare r jsonb; v_status text; v_parent uuid;
begin
  for r in select x from unnest(case when tg_op = 'INSERT' then array[to_jsonb(new)]
    when tg_op = 'DELETE' then array[to_jsonb(old)] else array[to_jsonb(old),to_jsonb(new)] end) x
  loop
    v_parent := (r->>tg_argv[1])::uuid;
    execute format('select status from public.%I where id=$1 and organization_id=$2 for update', tg_argv[0])
      into v_status using v_parent, (r->>'organization_id')::uuid;
    if v_status is distinct from 'draft' then
      raise exception using errcode = '55000', message = 'FOOD_PARENT_NOT_DRAFT';
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create function timefit_food_private.confirmed_header_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status in ('confirmed','applied') then
    raise exception using errcode = '55000', message = 'FOOD_CONFIRMED_IMMUTABLE';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create function timefit_food_private.recipe_publish_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_kind text; v_unit text; v_bad boolean;
begin
  if tg_op <> 'INSERT' and old.status = 'published' then
    raise exception using errcode = '55000', message = 'RECIPE_PUBLISHED_IMMUTABLE';
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.status <> 'published' then return new; end if;
  if tg_op = 'INSERT' then raise exception 'RECIPE_PUBLISH_AFTER_COMPONENTS'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||new.organization_id::text,0));
  select kind, base_unit into v_kind, v_unit from public.timefit_user_food_items
    where id = new.output_item_id and organization_id = new.organization_id;
  if v_kind not in ('prep','menu','set') or new.output_unit <> v_unit
     or (new.stock_mode = 'tracked' and v_kind <> 'prep') then
    raise exception 'RECIPE_OUTPUT_INVALID';
  end if;
  if not exists (select 1 from public.timefit_user_food_recipe_components
    where recipe_version_id = new.id and organization_id = new.organization_id) then
    raise exception 'RECIPE_EMPTY';
  end if;
  if exists (
    select 1 from public.timefit_user_food_recipe_components c
    left join public.timefit_user_food_recipe_versions child
      on child.id=c.child_recipe_version_id and child.organization_id=c.organization_id
    join public.timefit_user_food_items item on item.id=c.item_id and item.organization_id=c.organization_id
    left join public.timefit_user_food_item_versions iv on iv.id=c.item_version_id and iv.organization_id=c.organization_id
    where c.recipe_version_id=new.id and c.organization_id=new.organization_id and (
      (c.child_recipe_version_id is not null and (child.status <> 'published' or c.quantity_unit <> child.output_unit))
      or (c.item_version_id is not null and (item.kind not in ('raw','packaging') or not (
        c.quantity_unit=item.base_unit
        or (c.quantity_unit in ('g','mL') and item.base_unit in ('g','mL') and iv.density_g_per_ml is not null)
        or (c.quantity_unit in ('g','ea') and item.base_unit in ('g','ea') and iv.grams_per_each is not null)
      )))
    )
  ) then raise exception 'RECIPE_COMPONENT_UNPUBLISHED_OR_UNIT_MISSING'; end if;
  with recursive walk(version_id, item_path, depth, bad) as (
    select new.id, array[new.output_item_id], 1, false
    union all
    select c.child_recipe_version_id, w.item_path||c.item_id, w.depth+1,
      c.item_id=any(w.item_path)
    from walk w join public.timefit_user_food_recipe_components c
      on c.recipe_version_id=w.version_id and c.organization_id=new.organization_id
    where c.child_recipe_version_id is not null and not w.bad and w.depth<=16
  ) select exists(select 1 from walk where bad or depth>16) into v_bad;
  if v_bad then raise exception 'RECIPE_CYCLE_OR_DEPTH_LIMIT'; end if;
  new.published_at := clock_timestamp();
  return new;
end $$;

create function timefit_food_private.item_identity_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.kind, new.base_unit) is distinct from (old.kind, old.base_unit) and (
    exists(select 1 from public.timefit_user_food_item_versions where item_id=old.id and organization_id=old.organization_id)
    or exists(select 1 from public.timefit_user_food_stock_item_policies where item_id=old.id and organization_id=old.organization_id)
    or exists(select 1 from public.timefit_user_food_recipes where output_item_id=old.id and organization_id=old.organization_id)
  ) then raise exception 'ITEM_UNIT_OR_KIND_REQUIRES_NEW_ITEM'; end if;
  return new;
end $$;

create function timefit_food_private.stock_policy_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_kind text;
begin
  select kind into v_kind from public.timefit_user_food_items where id=new.item_id and organization_id=new.organization_id;
  if v_kind not in ('raw','packaging','prep') then raise exception 'STOCK_ITEM_KIND_INVALID'; end if;
  if tg_op='UPDATE' and (new.item_id, new.location_id, new.tracked_from)
      is distinct from (old.item_id, old.location_id, old.tracked_from) then
    raise exception 'STOCK_POLICY_CUTOVER_IMMUTABLE';
  end if;
  if tg_op='UPDATE' and old.opening_operation_id is not null
    and new.opening_operation_id is distinct from old.opening_operation_id then
    raise exception 'STOCK_OPENING_IMMUTABLE';
  end if;
  if new.opening_operation_id is not null and not exists (
    select 1 from public.timefit_user_food_stock_operations o
    join public.timefit_user_food_stock_operation_lines l on l.operation_id=o.id and l.organization_id=o.organization_id
    where o.id=new.opening_operation_id and o.organization_id=new.organization_id
      and o.status='posted' and o.operation_kind='opening_count'
      and l.item_id=new.item_id and l.location_id=new.location_id
  ) then raise exception 'STOCK_OPENING_OPERATION_INVALID'; end if;
  return new;
end $$;

create function timefit_food_private.stock_header_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then
    if old.status='posted' then raise exception 'STOCK_POSTED_IMMUTABLE'; end if;
    return old;
  end if;
  if tg_op='UPDATE' and old.status='posted' then raise exception 'STOCK_POSTED_IMMUTABLE'; end if;
  if new.status='posted' and current_setting('timefit_food.posting_operation',true) is distinct from new.id::text then
    raise exception 'STOCK_USE_POSTING_FUNCTION';
  end if;
  return new;
end $$;

create function timefit_food_private.price_reversal_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists(select 1 from public.timefit_user_food_cost_policies p
    where p.id=new.policy_id and p.organization_id=new.organization_id and p.currency=new.currency) then
    raise exception 'PRICE_POLICY_CURRENCY_MISMATCH';
  end if;
  if new.reverses_event_id is not null and (
    new.reverses_event_id=new.id or not exists(select 1 from public.timefit_user_food_price_events p
      where p.id=new.reverses_event_id and p.organization_id=new.organization_id
        and p.item_id=new.item_id and p.event_kind<>'reversal')
  ) then raise exception 'PRICE_REVERSAL_INVALID'; end if;
  return new;
end $$;

create function timefit_food_private.document_confirmation_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status<>'confirmed' then return new; end if;
  if tg_table_name='timefit_user_food_purchase_documents' then
    if not exists(select 1 from public.timefit_user_food_purchase_lines where purchase_document_id=new.id and organization_id=new.organization_id) then
      raise exception 'PURCHASE_EMPTY';
    end if;
  else
    if not exists(select 1 from public.timefit_user_food_receipt_lines where receipt_id=new.id and organization_id=new.organization_id)
      or exists (
        select 1 from public.timefit_user_food_receipt_lines rl
        join public.timefit_user_food_purchase_lines pl on pl.id=rl.purchase_line_id and pl.organization_id=rl.organization_id
        where rl.receipt_id=new.id and rl.organization_id=new.organization_id and pl.supplier_id<>new.supplier_id
      ) then raise exception 'RECEIPT_EMPTY_OR_SUPPLIER_MISMATCH'; end if;
  end if;
  return new;
end $$;

create function timefit_food_private.receipt_source_line_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.finance_receipt_line_item_id is not null and not exists (
    select 1 from public.timefit_user_food_procurement_sources s
    join public.timefit_user_receipt_line_items l on l.id=new.finance_receipt_line_item_id and l.organization_id=s.organization_id
    where s.id=new.source_id and s.organization_id=new.organization_id
      and l.document_id=s.finance_document_id and l.extraction_id=s.receipt_extraction_id
  ) then raise exception 'RECEIPT_SOURCE_LINE_LINEAGE_MISMATCH'; end if;
  return new;
end $$;

create function timefit_food_private.source_origin_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status') then
    raise exception 'PROCUREMENT_ORIGIN_IMMUTABLE';
  end if;
  return new;
end $$;

create function timefit_food_private.cost_run_input_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new)-array['status','is_current','published_at'])
    is distinct from (to_jsonb(old)-array['status','is_current','published_at'])
    or (old.published_at is not null and new.published_at is distinct from old.published_at) then
    raise exception 'COST_INPUT_BUNDLE_IMMUTABLE';
  end if;
  return new;
end $$;

create function timefit_food_private.pos_mapping_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||new.organization_id::text,0));
  if tg_op='UPDATE' and (
    (new.provider,new.account_scope,new.external_menu_key,new.external_option_key,new.channel,new.recipe_version_id,new.valid_from)
      is distinct from (old.provider,old.account_scope,old.external_menu_key,old.external_option_key,old.channel,old.recipe_version_id,old.valid_from)
    or (old.valid_to is not null and new.valid_to is distinct from old.valid_to)
  ) then raise exception 'POS_MAPPING_VERSION_IMMUTABLE'; end if;
  if not exists(select 1 from public.timefit_user_food_recipe_versions where id=new.recipe_version_id
    and organization_id=new.organization_id and status='published') then raise exception 'POS_MAPPING_RECIPE_UNPUBLISHED'; end if;
  if exists (
    select 1 from public.timefit_user_food_pos_mappings m where m.organization_id=new.organization_id and m.id<>new.id
      and (m.provider,m.account_scope,m.external_menu_key,m.external_option_key,m.channel)
        =(new.provider,new.account_scope,new.external_menu_key,new.external_option_key,new.channel)
      and tstzrange(m.valid_from,m.valid_to,'[)') && tstzrange(new.valid_from,new.valid_to,'[)')
  ) then raise exception 'POS_MAPPING_PERIOD_OVERLAP'; end if;
  return new;
end $$;

create function timefit_food_private.sales_cost_mapping_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.timefit_user_food_sales_line_facts s
    join public.timefit_user_food_pos_mappings m on m.id=new.mapping_id and m.organization_id=s.organization_id
    where s.id=new.sales_line_id and s.organization_id=new.organization_id
      and (s.provider,s.account_scope,s.external_menu_key,s.option_key,s.channel)
        =(m.provider,m.account_scope,m.external_menu_key,m.external_option_key,m.channel)
      and s.occurred_at>=m.valid_from and (m.valid_to is null or s.occurred_at<m.valid_to)
      and (new.snapshot_id is null or exists(select 1 from public.timefit_user_food_cost_snapshots cs
        where cs.id=new.snapshot_id and cs.organization_id=new.organization_id and cs.recipe_version_id=m.recipe_version_id))
  ) then raise exception 'SALES_COST_MAPPING_MISMATCH'; end if;
  return new;
end $$;

create function timefit_food_private.expense_allocation_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_org uuid := coalesce(new.organization_id,old.organization_id);
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
  if exists (
    select 1 from public.timefit_user_food_purchase_expense_links l
    join public.timefit_user_food_purchase_documents d on d.id=l.purchase_document_id and d.organization_id=l.organization_id
    join public.timefit_user_expenses e on e.id=l.expense_id and e.organization_id=l.organization_id
    where l.organization_id=v_org and l.status='confirmed' and (l.currency<>d.currency or l.currency<>e.currency or d.gross_amount is null)
  ) or exists (
    select 1 from public.timefit_user_food_purchase_expense_links l
    join public.timefit_user_expenses e on e.id=l.expense_id and e.organization_id=l.organization_id
    where l.organization_id=v_org and l.status='confirmed'
    group by l.expense_id,e.total_amount having sum(l.allocated_amount)>e.total_amount
  ) or exists (
    select 1 from public.timefit_user_food_purchase_expense_links l
    join public.timefit_user_food_purchase_documents d on d.id=l.purchase_document_id and d.organization_id=l.organization_id
    where l.organization_id=v_org and l.status='confirmed'
    group by l.purchase_document_id,d.gross_amount
    having sum(case when l.allocation_kind='payment' then l.allocated_amount else -l.allocated_amount end)>d.gross_amount
      or sum(case when l.allocation_kind='payment' then l.allocated_amount else -l.allocated_amount end)<0
  ) then raise exception 'PURCHASE_EXPENSE_ALLOCATION_INVALID'; end if;
  return null;
end $$;

-- Preserve every existing permission (including other in-flight migrations).
-- Extend the local CHECK expression rather than replacing it with a stale list.
do $$
declare v_name text; v_expr text; v_count integer;
begin
  select count(*) into v_count from pg_catalog.pg_constraint
    where conrelid='public.timefit_user_management_permissions'::regclass and contype='c'
      and pg_catalog.pg_get_constraintdef(oid) like '%permission_code%';
  if v_count<>1 then raise exception 'REVIEW_MANAGEMENT_PERMISSION_CHECK_COUNT'; end if;
  select conname, pg_catalog.pg_get_expr(conbin,conrelid) into v_name,v_expr from pg_catalog.pg_constraint
    where conrelid='public.timefit_user_management_permissions'::regclass and contype='c'
      and pg_catalog.pg_get_constraintdef(oid) like '%permission_code%';
  execute format('alter table public.timefit_user_management_permissions drop constraint %I',v_name);
  execute format('alter table public.timefit_user_management_permissions add constraint %I check ((%s) or permission_code = any (%L::text[]))',
    v_name,v_expr,'{cost.view,cost.ingredient.manage,cost.purchase.manage,cost.purchase.confirm,cost.source.view,cost.integration.manage,cost.recipe.manage,cost.recipe.publish,cost.manual.view,cost.export,cost.policy.manage,stock.view,stock.receive,stock.produce,stock.consume,stock.waste,stock.transfer,stock.count.submit,stock.count.apply,stock.adjust,stock.settings.manage,stock.value.view}');
end $$;

create trigger food_recipe_publish before insert or update or delete on public.timefit_user_food_recipe_versions
  for each row execute function timefit_food_private.recipe_publish_guard();
create trigger food_recipe_component_draft before insert or update or delete on public.timefit_user_food_recipe_components
  for each row execute function timefit_food_private.draft_child_guard('timefit_user_food_recipe_versions','recipe_version_id');
create trigger food_purchase_line_draft before insert or update or delete on public.timefit_user_food_purchase_lines
  for each row execute function timefit_food_private.draft_child_guard('timefit_user_food_purchase_documents','purchase_document_id');
create trigger food_receipt_line_draft before insert or update or delete on public.timefit_user_food_receipt_lines
  for each row execute function timefit_food_private.draft_child_guard('timefit_user_food_receipts','receipt_id');
create trigger food_count_line_draft before insert or update or delete on public.timefit_user_food_stock_count_lines
  for each row execute function timefit_food_private.draft_child_guard('timefit_user_food_stock_counts','count_id');
create trigger food_stock_line_draft before insert or update or delete on public.timefit_user_food_stock_operation_lines
  for each row execute function timefit_food_private.draft_child_guard('timefit_user_food_stock_operations','operation_id');
create trigger food_stock_header before insert or update or delete on public.timefit_user_food_stock_operations
  for each row execute function timefit_food_private.stock_header_guard();
create trigger food_item_identity before update on public.timefit_user_food_items
  for each row execute function timefit_food_private.item_identity_guard();
create trigger food_stock_policy before insert or update on public.timefit_user_food_stock_item_policies
  for each row execute function timefit_food_private.stock_policy_guard();
create trigger food_price_reversal before insert on public.timefit_user_food_price_events
  for each row execute function timefit_food_private.price_reversal_guard();
create trigger food_purchase_confirmation before insert or update on public.timefit_user_food_purchase_documents
  for each row execute function timefit_food_private.document_confirmation_guard();
create trigger food_receipt_confirmation before insert or update on public.timefit_user_food_receipts
  for each row execute function timefit_food_private.document_confirmation_guard();
create trigger food_receipt_source_line before insert on public.timefit_user_food_procurement_source_lines
  for each row execute function timefit_food_private.receipt_source_line_guard();
create trigger food_source_origin before update on public.timefit_user_food_procurement_sources
  for each row execute function timefit_food_private.source_origin_guard();
create trigger food_cost_input before update on public.timefit_user_food_cost_runs
  for each row execute function timefit_food_private.cost_run_input_guard();
create trigger food_pos_mapping before insert or update on public.timefit_user_food_pos_mappings
  for each row execute function timefit_food_private.pos_mapping_guard();
create trigger food_sales_cost_mapping before insert on public.timefit_user_food_sales_cost_facts
  for each row execute function timefit_food_private.sales_cost_mapping_guard();
create constraint trigger food_expense_allocation after insert or update or delete on public.timefit_user_food_purchase_expense_links
  deferrable initially deferred for each row execute function timefit_food_private.expense_allocation_guard();

do $$
declare v_table text;
begin
  foreach v_table in array array['item_versions','cost_policies','price_events','menu_price_versions',
    'cost_snapshots','cost_snapshot_lines','sales_line_facts','sales_cost_facts','audit_events','prep_batches','stock_source_bindings','procurement_source_lines']
  loop
    execute format('create trigger food_fact_immutable before update or delete on public.timefit_user_food_%I for each row execute function timefit_food_private.immutable_row()',v_table);
  end loop;
  foreach v_table in array array['purchase_documents','receipts','stock_counts'] loop
    execute format('create trigger food_confirmed_immutable before update or delete on public.timefit_user_food_%I for each row execute function timefit_food_private.confirmed_header_guard()',v_table);
  end loop;
end $$;

-- Every new table denies direct browser reads/writes. Service reads remain
-- server-only; writes wait for authenticated, scoped command RPCs (R5 contract).
do $$
declare r record;
begin
  for r in select tablename from pg_catalog.pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'
  loop
    execute format('alter table public.%I enable row level security', r.tablename);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', r.tablename);
    execute format('grant select on public.%I to service_role', r.tablename);
    execute format('create trigger food_tenant_identity before update on public.%I for each row execute function timefit_food_private.tenant_identity_guard()',r.tablename);
  end loop;
end $$;

revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role;
revoke all on all sequences in schema timefit_food_private from public, anon, authenticated, service_role;

-- SOURCE: 006_stock_transactions.sql
create function timefit_food_private.post_stock_operation(p_operation_id uuid, p_request_sha256 text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_org uuid; v_op public.timefit_user_food_stock_operations;
  v_seq bigint; v_user uuid := auth.uid();
begin
  select organization_id into v_org from public.timefit_user_food_stock_operations where id=p_operation_id;
  if v_org is null then raise exception 'STOCK_OPERATION_NOT_FOUND'; end if;
  -- One organization lock serializes posting, count application and graph
  -- publication in the MVP. No mutable caller-supplied advisory lock key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
  select * into v_op from public.timefit_user_food_stock_operations
    where id=p_operation_id and organization_id=v_org for update;
  if v_op.request_sha256 is distinct from p_request_sha256 then raise exception 'IDEMPOTENCY_INPUT_CONFLICT'; end if;
  if v_op.status='posted' then return v_op.id; end if;
  perform timefit_food_private.assert_pilot_enabled(v_org,true);
  if (v_user is not null and (v_op.actor_kind<>'user' or v_op.actor_user_id is distinct from v_user))
    or (v_user is null and v_op.actor_kind='user') then raise exception 'STOCK_ACTOR_MISMATCH'; end if;
  if v_op.operation_kind in ('return_supplier','return_customer','correction','reversal') then
    raise exception 'STOCK_KIND_REQUIRES_SPECIALIZED_COMMAND';
  end if;
  if not exists(select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org) then
    raise exception 'STOCK_OPERATION_EMPTY';
  end if;
  if exists(select 1 from public.timefit_user_food_stock_period_locks where organization_id=v_org and v_op.effective_at<locked_before) then
    raise exception 'STOCK_PERIOD_LOCKED';
  end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org
      and (v_op.effective_at<p.tracked_from or p.status<>'active')
  ) then raise exception 'STOCK_BEFORE_CUTOVER_OR_POLICY_PAUSED'; end if;
  if v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org and v_op.effective_at<=p.last_counted_at
  ) then raise exception 'STOCK_LATE_MOVE_REQUIRES_RECONCILIATION'; end if;
  if v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta=0
  ) then raise exception 'STOCK_ZERO_MOVEMENT_INVALID'; end if;
  if v_op.operation_kind in ('receipt','return_customer') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta<=0
  ) then raise exception 'STOCK_INBOUND_SIGN_INVALID'; end if;
  if v_op.operation_kind in ('waste','consume','sale','return_supplier') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta>=0
  ) then raise exception 'STOCK_OUTBOUND_SIGN_INVALID'; end if;
  if v_op.operation_kind in ('consume','sale','production') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(l.lot_id,l.item_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta<0
      and (l.condition='held' or lot.expires_at<=v_op.effective_at)
  ) then raise exception 'STOCK_UNUSABLE_LOT'; end if;

  if v_op.operation_kind='receipt' then
    if not exists(select 1 from public.timefit_user_food_receipts r where r.id=v_op.receipt_id
      and r.organization_id=v_org and r.status='confirmed' and r.received_at=v_op.effective_at)
      or exists(select 1 from public.timefit_user_food_stock_operation_lines l
        join public.timefit_user_food_receipts r on r.id=v_op.receipt_id and r.organization_id=l.organization_id
        where l.operation_id=v_op.id and l.organization_id=v_org and (l.location_id<>r.location_id or l.receipt_line_id is null))
      or exists (
        select 1 from
          (select id,item_id,received_base_quantity from public.timefit_user_food_receipt_lines where receipt_id=v_op.receipt_id and organization_id=v_org) expected
        full join
          (select receipt_line_id,item_id,sum(quantity_delta) qty from public.timefit_user_food_stock_operation_lines
           where operation_id=v_op.id and organization_id=v_org group by receipt_line_id,item_id) actual
        on actual.receipt_line_id=expected.id and actual.item_id=expected.item_id
        where actual.qty is distinct from expected.received_base_quantity
      ) then raise exception 'STOCK_RECEIPT_QUANTITY_MISMATCH'; end if;
  end if;
  if v_op.operation_kind='production' then
    if not exists (
      select 1 from public.timefit_user_food_prep_batches b
      join public.timefit_user_food_recipe_versions r on r.id=b.recipe_version_id and r.organization_id=b.organization_id
      where b.id=v_op.prep_batch_id and b.organization_id=v_org and r.status='published'
        and r.stock_mode='tracked' and b.made_at=v_op.effective_at
        and b.actual_output_quantity=(select sum(quantity_delta) from public.timefit_user_food_stock_operation_lines
          where operation_id=v_op.id and organization_id=v_org and quantity_delta>0)
    ) or exists (
      select 1 from public.timefit_user_food_stock_operation_lines l
      join public.timefit_user_food_prep_batches b on b.id=v_op.prep_batch_id and b.organization_id=l.organization_id
      where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta>0
        and (l.item_id<>b.output_item_id or l.lot_id<>b.output_lot_id or l.condition<>'available')
    ) or not exists(select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta<0)
    then raise exception 'STOCK_PRODUCTION_OUTPUT_INVALID'; end if;
  end if;
  if v_op.operation_kind='sale' and not exists (
    select 1 from public.timefit_user_food_sales_cost_facts c
    join public.timefit_user_food_sales_line_facts s on s.id=c.sales_line_id and s.organization_id=c.organization_id
    where c.id=v_op.sales_cost_fact_id and c.organization_id=v_org
      and c.action='consume' and s.event_kind in ('completed','amended')
  ) then raise exception 'STOCK_SALE_CONSUMPTION_FACT_REQUIRED'; end if;
  if v_op.operation_kind='transfer' and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
      group by item_id,lot_id,condition having sum(quantity_delta)<>0 or count(distinct location_id)<>2
  ) then raise exception 'STOCK_TRANSFER_NOT_BALANCED'; end if;
  if v_op.operation_kind='hold' and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
      group by item_id,lot_id,location_id having sum(quantity_delta)<>0 or count(distinct condition)<>2
  ) then raise exception 'STOCK_HOLD_NOT_BALANCED'; end if;

  if not v_op.allow_shortage and v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    left join public.timefit_user_food_stock_balances b
      on (b.organization_id,b.item_id,b.location_id,b.lot_id,b.condition)=(l.organization_id,l.item_id,l.location_id,l.lot_id,l.condition)
    where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta<0
      and (p.opening_operation_id is null or coalesce(b.quantity,0)+l.quantity_delta<0)
  ) then raise exception 'STOCK_OPENING_REQUIRED_OR_INSUFFICIENT'; end if;
  if v_op.operation_kind in ('receipt','production','sale','opening_count','count_adjustment') and not exists (
    select 1 from public.timefit_user_food_stock_source_bindings where operation_id=v_op.id and organization_id=v_org
      and request_sha256=v_op.request_sha256
  ) then raise exception 'STOCK_SOURCE_BINDING_REQUIRED'; end if;

  v_seq := nextval('timefit_food_private.stock_ledger_seq'::regclass);
  perform pg_catalog.set_config('timefit_food.posting_operation',v_op.id::text,true);
  update public.timefit_user_food_stock_operations set status='posted',posted_at=clock_timestamp(),ledger_seq=v_seq
    where id=v_op.id and organization_id=v_org;
  perform pg_catalog.set_config('timefit_food.posting_operation','',true);
  insert into public.timefit_user_food_stock_balances as b
    (organization_id,item_id,location_id,lot_id,condition,quantity,last_ledger_seq)
  select organization_id,item_id,location_id,lot_id,condition,quantity_delta,v_seq
    from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
  on conflict (organization_id,item_id,location_id,lot_id,condition) do update
    set quantity=b.quantity+excluded.quantity,last_ledger_seq=excluded.last_ledger_seq,revision=b.revision+1;
  update public.timefit_user_food_stock_item_policies p set revision=p.revision+1 where p.organization_id=v_org and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l where l.operation_id=v_op.id
      and (l.item_id,l.location_id,l.organization_id)=(p.item_id,p.location_id,p.organization_id)
  );
  insert into public.timefit_user_food_audit_events
    (organization_id,actor_kind,actor_user_id,actor_ref,action,subject_type,subject_id,request_id,safe_details)
  values (v_org,v_op.actor_kind,v_user,v_op.actor_ref,'stock.post','stock_operation',v_op.id,v_op.idempotency_key,
    jsonb_build_object('kind',v_op.operation_kind,'ledgerSeq',v_seq));
  return v_op.id;
end $$;

create function timefit_food_private.apply_stock_count(
  p_count_id uuid, p_expected_revision bigint, p_idempotency_key text, p_request_sha256 text
)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_org uuid; v_count public.timefit_user_food_stock_counts;
  v_op public.timefit_user_food_stock_operations;
  v_id uuid := gen_random_uuid(); v_user uuid := auth.uid();
begin
  select organization_id into v_org from public.timefit_user_food_stock_counts where id=p_count_id;
  if v_org is null then raise exception 'STOCK_COUNT_NOT_FOUND'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
  select * into v_count from public.timefit_user_food_stock_counts where id=p_count_id and organization_id=v_org for update;
  if v_count.status='applied' then
    select * into v_op from public.timefit_user_food_stock_operations where id=v_count.applied_operation_id and organization_id=v_org;
    if v_op.idempotency_key is distinct from p_idempotency_key or v_op.request_sha256 is distinct from p_request_sha256 then
      raise exception 'IDEMPOTENCY_INPUT_CONFLICT';
    end if;
    return v_op.id;
  end if;
  if p_expected_revision is null or p_expected_revision<0 or v_count.status<>'submitted'
    or v_count.revision<>p_expected_revision then raise exception 'STOCK_COUNT_REVISION_CONFLICT'; end if;
  if not v_count.complete_lot_coverage or not exists (
    select 1 from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org
  ) then raise exception 'STOCK_COUNT_COVERAGE_REQUIRED'; end if;
  if v_count.captured_ledger_seq>coalesce((select max(ledger_seq) from public.timefit_user_food_stock_operations
    where organization_id=v_org and status='posted'),0) then raise exception 'STOCK_COUNT_WATERMARK_INVALID'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_count_lines cl
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(cl.item_id,cl.location_id,cl.organization_id)
    where cl.count_id=v_count.id and cl.organization_id=v_org and (
      p.last_counted_at>=v_count.counted_at
      or (v_count.count_kind='opening' and p.opening_operation_id is not null)
      or (v_count.count_kind='cycle' and p.opening_operation_id is null)
    )
  ) then raise exception 'STOCK_COUNT_SEQUENCE_INVALID'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
    where l.organization_id=v_org and l.location_id=v_count.location_id and o.status='posted'
      and o.ledger_seq>v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      and exists (select 1 from public.timefit_user_food_stock_count_lines cl
        where cl.count_id=v_count.id and cl.organization_id=v_org and cl.item_id=l.item_id)
  ) then raise exception 'STOCK_COUNT_BASELINE_STALE'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_count_lines cl
    join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(cl.lot_id,cl.item_id,cl.organization_id)
    where cl.count_id=v_count.id and cl.organization_id=v_org and (
      (lot.lot_kind='unallocated' and cl.observed_quantity<>0)
      or cl.baseline_quantity is distinct from coalesce((
        select sum(l.quantity_delta) from public.timefit_user_food_stock_operation_lines l
        join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
        where (l.organization_id,l.item_id,l.location_id,l.lot_id,l.condition)
          =(cl.organization_id,cl.item_id,cl.location_id,cl.lot_id,cl.condition)
          and o.status='posted' and o.ledger_seq<=v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      ),0)
    )
  ) then raise exception 'STOCK_COUNT_BASELINE_MISMATCH'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
    where l.organization_id=v_org and l.location_id=v_count.location_id and o.status='posted'
      and o.ledger_seq<=v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      and l.item_id in (select item_id from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org)
    group by l.item_id,l.lot_id,l.condition
    having sum(l.quantity_delta)<>0 and not exists (
      select 1 from public.timefit_user_food_stock_count_lines cl where cl.count_id=v_count.id and cl.organization_id=v_org
        and cl.item_id=l.item_id and cl.lot_id=l.lot_id and cl.condition=l.condition
    )
  ) then raise exception 'STOCK_COUNT_LOT_OMITTED'; end if;

  insert into public.timefit_user_food_stock_operations
    (id,organization_id,operation_kind,effective_at,idempotency_key,request_sha256,count_id,reason,actor_kind,actor_user_id,actor_ref)
  values (v_id,v_org,case when v_count.count_kind='opening' then 'opening_count' else 'count_adjustment' end,
    v_count.counted_at,p_idempotency_key,p_request_sha256,v_count.id,'physical count difference',
    case when v_user is null then 'worker' else 'user' end,v_user,
    case when v_user is null then 'internal-db-owner' else null end);
  insert into public.timefit_user_food_stock_operation_lines
    (organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
  select organization_id,v_id,item_id,location_id,lot_id,condition,observed_quantity-baseline_quantity
    from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org;
  insert into public.timefit_user_food_stock_source_bindings
    (organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
  values (v_org,'stock_count',v_count.id::text,v_count.revision::text,'apply',v_id,p_request_sha256);
  perform timefit_food_private.post_stock_operation(v_id,p_request_sha256);
  update public.timefit_user_food_stock_item_policies p
    set opening_operation_id=coalesce(p.opening_operation_id,v_id),last_count_operation_id=v_id,
      last_counted_at=v_count.counted_at,last_count_quantity=(
        select sum(observed_quantity) from public.timefit_user_food_stock_count_lines cl
        where cl.count_id=v_count.id and (cl.item_id,cl.location_id,cl.organization_id)=(p.item_id,p.location_id,p.organization_id)
      ),revision=p.revision+1
    where p.organization_id=v_org and p.location_id=v_count.location_id and p.item_id in (
      select item_id from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org
    );
  update public.timefit_user_food_stock_counts set status='applied',applied_operation_id=v_id,
    applied_at=clock_timestamp(),revision=revision+1 where id=v_count.id and organization_id=v_org;
  return v_id;
end $$;

revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role;

-- SOURCE: 007_safe_reads.sql
create function timefit_food_private.is_organization_admin(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=auth.uid())
    or exists(select 1 from public.timefit_user_memberships m where m.organization_id=p_org and m.user_id=auth.uid() and m.role='manager'
      and not exists(select 1 from public.timefit_user_management_accounts a where a.organization_id=p_org and a.user_id=auth.uid()))
  );
$$;

create function timefit_food_private.can_use_stock_location(p_org uuid, p_location uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.timefit_user_food_stock_locations l
    where l.id=p_location and l.organization_id=p_org and l.status='active' and (
      timefit_food_private.is_organization_admin(p_org)
      or not exists(select 1 from public.timefit_user_management_accounts a
        where a.organization_id=p_org and a.user_id=auth.uid() and a.status<>'active')
    ) and (
      timefit_food_private.is_organization_admin(p_org)
      or exists (
        select 1 from public.timefit_user_management_accounts a
        join public.timefit_user_memberships m on m.organization_id=a.organization_id and m.user_id=a.user_id
        join public.timefit_user_management_permissions p on p.management_account_id=a.id
        where a.organization_id=p_org and a.user_id=auth.uid() and a.status='active'
          and p.permission_code=p_permission and p.allowed
          and (not exists(select 1 from public.timefit_user_food_stock_scopes s where s.management_account_id=a.id)
            or exists(select 1 from public.timefit_user_food_stock_scopes s where s.management_account_id=a.id and s.location_id=l.id))
          and (not exists(select 1 from public.timefit_user_management_cost_center_scopes s where s.management_account_id=a.id)
            or exists (
              select 1 from public.timefit_user_management_cost_center_scopes s
              join public.timefit_user_cost_centers target on target.id=l.cost_center_id and target.organization_id=p_org
              join public.timefit_user_cost_centers granted on granted.id=s.cost_center_id and granted.organization_id=p_org
              where s.management_account_id=a.id and (granted.id=target.id or granted.id=target.parent_id)
            ))
      ) or exists (
        select 1 from public.timefit_user_food_stock_assignments a
        join public.timefit_user_memberships m on m.organization_id=a.organization_id and m.user_id=a.user_id
        where a.organization_id=p_org and a.user_id=auth.uid() and a.location_id=l.id
          and a.permission_code=p_permission and (a.expires_at is null or a.expires_at>now())
      )
    )
  );
$$;

create function timefit_food_private.read_stock_quantities(p_org uuid, p_location uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb; v_as_of timestamptz := statement_timestamp(); v_watermarks jsonb; v_source_gaps boolean;
begin
  if auth.uid() is null then raise exception using errcode='28000',message='AUTH_REQUIRED'; end if;
  if (p_location is not null and not timefit_food_private.can_use_stock_location(p_org,p_location,'stock.view'))
     or not exists(select 1 from public.timefit_user_food_stock_locations l
       where l.organization_id=p_org and timefit_food_private.can_use_stock_location(p_org,l.id,'stock.view')) then
    raise exception using errcode='42501',message='STOCK_SCOPE_FORBIDDEN';
  end if;
  perform timefit_food_private.assert_pilot_enabled(p_org,false);
  select coalesce(jsonb_agg(jsonb_build_object(
    'source',source_name,'fullyProcessedThrough',fully_processed_through,
    'lastSuccessAt',last_success_at,'status',status,'unresolvedCount',unresolved_count
  ) order by source_name),'[]'::jsonb),coalesce(bool_or(status in ('delayed','gap') or unresolved_count>0),true)
    into v_watermarks,v_source_gaps from public.timefit_user_food_source_watermarks where organization_id=p_org;
  with quantities as (
    select p.id,p.item_id,p.location_id,p.opening_operation_id,p.last_counted_at,p.last_count_quantity,p.revision,p.status,
      item.name,item.code,item.base_unit,location.name location_name,
      coalesce(sum(b.quantity),0) delta,
      coalesce(sum(case when b.condition='held' or lot.expires_at<=v_as_of then greatest(b.quantity,0) else 0 end),0) excluded,
      coalesce(sum(case when b.condition='held' then greatest(b.quantity,0) else 0 end),0) held,
      coalesce(sum(case when lot.expires_at<=v_as_of then greatest(b.quantity,0) else 0 end),0) expired,
      coalesce(max(b.last_ledger_seq),0) ledger_seq
    from public.timefit_user_food_stock_item_policies p
    join public.timefit_user_food_items item on item.id=p.item_id and item.organization_id=p.organization_id
    join public.timefit_user_food_stock_locations location on location.id=p.location_id and location.organization_id=p.organization_id
    left join public.timefit_user_food_stock_balances b
      on (b.organization_id,b.item_id,b.location_id)=(p.organization_id,p.item_id,p.location_id)
    left join public.timefit_user_food_stock_lots lot
      on (lot.id,lot.item_id,lot.organization_id)=(b.lot_id,b.item_id,b.organization_id)
    where p.organization_id=p_org and p.status in ('active','paused')
      and (p_location is null or p.location_id=p_location) and (p_item is null or p.item_id=p_item)
      and timefit_food_private.can_use_stock_location(p_org,p.location_id,'stock.view')
    group by p.id,item.id,location.id
  ) select coalesce(jsonb_agg(jsonb_build_object(
    'itemId',item_id,'name',name,'code',code,'baseUnit',base_unit,
    'locationId',location_id,'locationName',location_name,
    'quantityBasis',case when opening_operation_id is null then 'unknown_opening' else 'ledger_estimate' end,
    'bookQuantity',case when opening_operation_id is null then null else delta::text end,
    'usableQuantity',case when opening_operation_id is null then null else (delta-excluded)::text end,
    'knownRecordedDelta',delta::text,'excludedQuantity',excluded::text,
    'lastCountQuantity',last_count_quantity::text,'lastCountedAt',last_counted_at,
    'revision',revision::text,'ledgerSequence',ledger_seq::text,
    'qualityFlags',array_remove(array[
      case when opening_operation_id is null then 'OPENING_UNKNOWN' end,
      case when delta<0 then 'NEGATIVE_BALANCE' end,
      case when held>0 then 'HELD_QUANTITY' end,
      case when expired>0 then 'EXPIRED_QUANTITY' end,
      case when status='paused' then 'TRACKING_PAUSED' end,
      case when v_source_gaps then 'SOURCE_INCOMPLETE_OR_UNCONFIGURED' end
    ],null)
  ) order by name,location_name,item_id,location_id),'[]'::jsonb) into v_result from quantities;
  return jsonb_build_object('organizationId',p_org,'asOf',v_as_of,
    'scope','authorized_locations','aggregation','per_item_location',
    'items',v_result,'sourceWatermarks',v_watermarks,
    'missingLocations',coalesce((select jsonb_agg(jsonb_build_object('itemId',p.item_id,'locationId',p.location_id))
      from public.timefit_user_food_stock_item_policies p where p.organization_id=p_org
        and p.status in ('active','paused') and p.opening_operation_id is null
        and (p_location is null or p.location_id=p_location) and (p_item is null or p.item_id=p_item)
        and timefit_food_private.can_use_stock_location(p_org,p.location_id,'stock.view')),'[]'::jsonb));
end $$;

-- This exposed wrapper has no elevated authority of its own.
create function public.timefit_food_stock_quantities(
  p_organization_id uuid, p_location_id uuid default null, p_item_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select timefit_food_private.read_stock_quantities(p_organization_id,p_location_id,p_item_id);
$$;

revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role;
grant usage on schema timefit_food_private to authenticated;
grant execute on function timefit_food_private.read_stock_quantities(uuid,uuid,uuid) to authenticated;
revoke all on function public.timefit_food_stock_quantities(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.timefit_food_stock_quantities(uuid,uuid,uuid) to authenticated;

-- Read function ownership must be a non-client migration owner. Keep the private
-- schema OUT of PostgREST exposed schemas. Do not grant CREATE on that schema.

-- SOURCE: 008_foreign_key_indexes.sql
do $$
declare r record; v_columns text; v_name text;
begin
  for r in
    select c.conrelid,c.conkey,n.nspname,t.relname
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_class t on t.oid=c.conrelid
    join pg_catalog.pg_namespace n on n.oid=t.relnamespace
    where c.contype='f' and n.nspname='public' and left(t.relname,18)='timefit_user_food_'
    order by t.relname,c.conname
  loop
    if not exists (
      select 1 from pg_catalog.pg_index i where i.indrelid=r.conrelid and i.indisvalid and i.indpred is null
        and (select array_agg(k order by k) from unnest(i.indkey::smallint[]) with ordinality u(k,ord)
          where ord<=cardinality(r.conkey)) = (select array_agg(k order by k) from unnest(r.conkey) u(k))
    ) then
      select string_agg(format('%I',a.attname),',' order by u.ord) into v_columns
        from unnest(r.conkey) with ordinality u(k,ord)
        join pg_catalog.pg_attribute a on a.attrelid=r.conrelid and a.attnum=u.k;
      v_name := 'food_fk_'||left(md5(r.relname||':'||v_columns),16);
      execute format('create index %I on %I.%I (%s)',v_name,r.nspname,r.relname,v_columns);
    end if;
  end loop;
end $$;

-- SOURCE: 009_platform_foundations.sql
create table public.timefit_user_food_module_settings (
  organization_id uuid primary key references public.timefit_user_organizations(id) on delete restrict,
  pilot_approved boolean not null default false,
  stock_write_enabled boolean not null default false,
  pos_auto_enabled boolean not null default false,
  supplier_sync_enabled boolean not null default false,
  supplier_auto_confirm_enabled boolean not null default false,
  revision bigint not null default 0 check (revision >= 0),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (pilot_approved or not (stock_write_enabled or pos_auto_enabled or supplier_sync_enabled or supplier_auto_confirm_enabled)),
  check (not pos_auto_enabled or stock_write_enabled),
  check (not supplier_auto_confirm_enabled or supplier_sync_enabled)
);

create table public.timefit_user_food_command_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  command_kind text not null check (command_kind ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[a-f0-9]{64}$'),
  actor_kind text not null check (actor_kind in ('user','worker')),
  actor_user_id uuid,
  worker_job_id uuid,
  result_kind text not null check (result_kind in ('item','sku','purchase','price_event','recipe_version','stock_count','stock_operation')),
  result_id uuid not null,
  committed_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, command_kind, idempotency_key),
  check ((actor_kind='user' and actor_user_id is not null and worker_job_id is null)
    or (actor_kind='worker' and actor_user_id is null and worker_job_id is not null)),
  foreign key (worker_job_id, organization_id)
    references public.timefit_user_food_jobs(id, organization_id) on delete restrict
);
create index food_command_result_idx on public.timefit_user_food_command_receipts(organization_id,result_kind,result_id);
create index food_command_worker_idx on public.timefit_user_food_command_receipts(organization_id,worker_job_id);

create function timefit_food_private.guard_module_settings()
returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||new.organization_id::text,0));
  if tg_op='UPDATE' then new.revision := old.revision+1; end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

create function timefit_food_private.assert_pilot_enabled(p_org uuid, p_write boolean default false)
returns void language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.timefit_user_food_module_settings s where s.organization_id=p_org
    and s.pilot_approved and (not p_write or s.stock_write_enabled)) then
    raise exception using errcode='42501',message='FEATURE_NOT_ENABLED';
  end if;
end $$;

-- A result reference is internal replay metadata, never an authorization grant.
-- Its target is selected from a fixed allowlist and checked in the same tenant.
create function timefit_food_private.guard_command_receipt()
returns trigger language plpgsql set search_path='' as $$
declare v_table text; v_exists boolean;
begin
  if auth.uid() is not null and (new.actor_kind<>'user' or new.actor_user_id is distinct from auth.uid()) then
    raise exception 'COMMAND_ACTOR_MISMATCH';
  end if;
  if auth.uid() is null and new.actor_kind='user' then raise exception 'COMMAND_ACTOR_MISMATCH'; end if;
  if new.actor_kind='worker' and not exists(select 1 from public.timefit_user_food_jobs j
    where j.id=new.worker_job_id and j.organization_id=new.organization_id and j.status='running'
      and j.lease_token is not null and j.lease_until>statement_timestamp()) then raise exception 'COMMAND_WORKER_LEASE_INVALID'; end if;
  v_table := case new.result_kind
    when 'item' then 'timefit_user_food_items' when 'sku' then 'timefit_user_food_skus'
    when 'purchase' then 'timefit_user_food_purchase_documents' when 'price_event' then 'timefit_user_food_price_events'
    when 'recipe_version' then 'timefit_user_food_recipe_versions' when 'stock_count' then 'timefit_user_food_stock_counts'
    when 'stock_operation' then 'timefit_user_food_stock_operations' end;
  if v_table is null then raise exception 'COMMAND_RESULT_INVALID'; end if;
  execute format('select exists(select 1 from public.%I where id=$1 and organization_id=$2)',v_table)
    into v_exists using new.result_id,new.organization_id;
  if not v_exists then raise exception 'COMMAND_RESULT_TENANT_MISMATCH'; end if;
  return new;
end $$;

create function timefit_food_private.read_module_settings(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_row public.timefit_user_food_module_settings;
begin
  if auth.uid() is null then raise exception using errcode='28000',message='AUTH_REQUIRED'; end if;
  if not timefit_food_private.is_organization_admin(p_org) and not exists (
    select 1 from public.timefit_user_memberships m where m.organization_id=p_org and m.user_id=auth.uid()
      and not exists(select 1 from public.timefit_user_management_accounts a where a.organization_id=p_org
        and a.user_id=auth.uid() and a.status<>'active')
  ) then raise exception using errcode='42501',message='SCOPE_FORBIDDEN'; end if;
  select * into v_row from public.timefit_user_food_module_settings where organization_id=p_org;
  return jsonb_build_object('organizationId',p_org,'pilotApproved',coalesce(v_row.pilot_approved,false),
    'stockWriteEnabled',coalesce(v_row.stock_write_enabled,false),'posAutoEnabled',coalesce(v_row.pos_auto_enabled,false),
    'supplierSyncEnabled',coalesce(v_row.supplier_sync_enabled,false),
    'supplierAutoConfirmEnabled',coalesce(v_row.supplier_auto_confirm_enabled,false),'revision',coalesce(v_row.revision,0)::text);
end $$;

create function public.timefit_food_module_settings(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select timefit_food_private.read_module_settings(p_organization_id);
$$;

create trigger food_module_guard before insert or update on public.timefit_user_food_module_settings
  for each row execute function timefit_food_private.guard_module_settings();
create trigger food_command_guard before insert on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.guard_command_receipt();
create trigger food_command_immutable before update or delete on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.immutable_row();
create trigger food_module_tenant before update on public.timefit_user_food_module_settings
  for each row execute function timefit_food_private.tenant_identity_guard();
create trigger food_command_tenant before update on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.tenant_identity_guard();

select timefit_food_private.lock_down_food_tables();
revoke all on all functions in schema timefit_food_private from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.read_stock_quantities(uuid,uuid,uuid) to authenticated;
grant execute on function timefit_food_private.read_module_settings(uuid) to authenticated;
revoke all on function public.timefit_food_module_settings(uuid) from public,anon,authenticated,service_role;
grant execute on function public.timefit_food_module_settings(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
