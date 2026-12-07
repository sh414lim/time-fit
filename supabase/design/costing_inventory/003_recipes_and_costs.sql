-- R5 DESIGN ONLY. Published recipes and cost facts are immutable.
begin;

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
commit;
