-- R5 DESIGN ONLY. Candidate evidence, confirmed prices, and physical receipts
-- are independent facts. Inserting OCR/API rows never changes stock.
begin;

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
commit;
