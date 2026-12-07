-- R5 DESIGN ONLY. Invariants shared by every future server command.
begin;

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
commit;
