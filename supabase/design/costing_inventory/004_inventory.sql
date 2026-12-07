-- R5 DESIGN ONLY. Quantities only; monetary values never enter stock balances.
begin;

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
commit;
