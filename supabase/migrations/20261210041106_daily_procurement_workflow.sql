-- Daily procurement: additive metadata, administrator-reviewed receipts and prices.
-- No supplier credentials, synthetic business records or automatic stock posting.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

create table public.timefit_user_food_supplier_connection_sites (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  connection_id uuid not null, external_site_key text not null check(length(btrim(external_site_key)) between 1 and 100),
  location_id uuid not null, status text not null default 'active' check(status in ('active','archived')),
  revision bigint not null default 0 check(revision>=0), created_at timestamptz not null default now(),
  unique(id,organization_id), unique(id,connection_id,organization_id),
  foreign key(connection_id,organization_id) references public.timefit_user_food_supplier_connections(id,organization_id) on delete restrict,
  foreign key(location_id,organization_id) references public.timefit_user_food_stock_locations(id,organization_id) on delete restrict
);
create unique index food_connection_site_active on public.timefit_user_food_supplier_connection_sites(organization_id,connection_id,external_site_key) where status='active';
create table public.timefit_user_food_supplier_sync_schedules (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, connection_id uuid not null,
  timezone text not null default 'Asia/Seoul' check(timezone='Asia/Seoul'),
  local_run_time time not null default '06:00', lookback_days smallint not null default 7 check(lookback_days in (3,7,14)),
  initial_history_days smallint not null default 30 check(initial_history_days=30), enabled boolean not null default false,
  next_due_at timestamptz not null default ((current_date+1+time '06:00') at time zone 'Asia/Seoul'),
  revision bigint not null default 0 check(revision>=0), updated_by uuid, updated_at timestamptz not null default now(),
  unique(id,organization_id), unique(organization_id,connection_id),
  foreign key(connection_id,organization_id) references public.timefit_user_food_supplier_connections(id,organization_id) on delete restrict
);
create index food_supplier_schedule_due on public.timefit_user_food_supplier_sync_schedules(next_due_at,id) where enabled;
create table public.timefit_user_food_supplier_sync_partitions (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, connection_id uuid not null, site_binding_id uuid not null,
  source_kind text not null check(source_kind in ('supplier_order','supplier_delivery','invoice')),
  cursor_ref text, last_success_at timestamptz, next_generation bigint not null default 0 check(next_generation>=0),
  active_job_id uuid, revision bigint not null default 0 check(revision>=0),
  unique(id,organization_id), unique(organization_id,connection_id,site_binding_id,source_kind),
  foreign key(connection_id,organization_id) references public.timefit_user_food_supplier_connections(id,organization_id) on delete restrict,
  foreign key(site_binding_id,connection_id,organization_id) references public.timefit_user_food_supplier_connection_sites(id,connection_id,organization_id) on delete restrict,
  foreign key(active_job_id,organization_id) references public.timefit_user_food_jobs(id,organization_id) on delete restrict
);
create table public.timefit_user_food_procurement_documents (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, connection_id uuid, supplier_id uuid not null,
  site_binding_id uuid, location_id uuid not null, source_kind text not null check(source_kind in ('supplier_order','supplier_delivery','invoice','manual')),
  account_scope text not null, external_document_key text not null, identity_level text not null check(identity_level in ('event','document','daily_snapshot')),
  document_date date not null, current_source_id uuid not null, source_revision bigint not null default 1 check(source_revision>0),
  review_state text not null default 'review_required' check(review_state in ('review_required','ready','cancelled')),
  created_at timestamptz not null default now(),
  unique(id,organization_id), unique(organization_id,supplier_id,account_scope,source_kind,external_document_key),
  foreign key(connection_id,organization_id) references public.timefit_user_food_supplier_connections(id,organization_id) on delete restrict,
  foreign key(supplier_id,organization_id) references public.timefit_user_food_suppliers(id,organization_id) on delete restrict,
  foreign key(site_binding_id,organization_id) references public.timefit_user_food_supplier_connection_sites(id,organization_id) on delete restrict,
  foreign key(location_id,organization_id) references public.timefit_user_food_stock_locations(id,organization_id) on delete restrict,
  foreign key(current_source_id,organization_id) references public.timefit_user_food_procurement_sources(id,organization_id) on delete restrict
);
create index food_procurement_day on public.timefit_user_food_procurement_documents(organization_id,location_id,document_date desc,id);
create index food_procurement_current_source on public.timefit_user_food_procurement_documents(current_source_id,organization_id);
create table public.timefit_user_food_procurement_document_links (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  from_document_id uuid not null, to_document_id uuid not null, from_source_id uuid not null, to_source_id uuid not null,
  relation text not null check(relation in ('order_to_delivery','delivery_to_invoice','corrects')),
  status text not null default 'active' check(status in ('active','superseded')), supersedes_link_id uuid, created_at timestamptz not null default now(),
  check(from_document_id<>to_document_id), unique(id,organization_id),
  foreign key(from_document_id,organization_id) references public.timefit_user_food_procurement_documents(id,organization_id) on delete restrict,
  foreign key(to_document_id,organization_id) references public.timefit_user_food_procurement_documents(id,organization_id) on delete restrict,
  foreign key(from_source_id,organization_id) references public.timefit_user_food_procurement_sources(id,organization_id) on delete restrict,
  foreign key(to_source_id,organization_id) references public.timefit_user_food_procurement_sources(id,organization_id) on delete restrict,
  foreign key(supersedes_link_id,organization_id) references public.timefit_user_food_procurement_document_links(id,organization_id) on delete restrict
);
create unique index food_procurement_document_link_active on public.timefit_user_food_procurement_document_links(organization_id,from_document_id,to_document_id,relation) where status='active';
create table public.timefit_user_food_procurement_line_links (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, document_link_id uuid not null,
  from_line_key text not null, to_line_key text not null, from_source_line_id uuid not null, to_source_line_id uuid not null,
  item_id uuid not null, item_version_id uuid not null, allocated_base_quantity timefit_food_private.quantity not null check(allocated_base_quantity>0),
  status text not null default 'active' check(status in ('active','superseded')), supersedes_link_id uuid,
  unique(id,organization_id),
  foreign key(document_link_id,organization_id) references public.timefit_user_food_procurement_document_links(id,organization_id) on delete restrict,
  foreign key(from_source_line_id,organization_id) references public.timefit_user_food_procurement_source_lines(id,organization_id) on delete restrict,
  foreign key(to_source_line_id,organization_id) references public.timefit_user_food_procurement_source_lines(id,organization_id) on delete restrict,
  foreign key(item_version_id,item_id,organization_id) references public.timefit_user_food_item_versions(id,item_id,organization_id) on delete restrict,
  foreign key(supersedes_link_id,organization_id) references public.timefit_user_food_procurement_line_links(id,organization_id) on delete restrict
);
create table public.timefit_user_food_receipt_inspections (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, document_id uuid not null,
  captured_source_id uuid not null, captured_source_revision bigint not null check(captured_source_revision>0),
  supplier_id uuid not null, location_id uuid not null, delivery_event_key text not null check(length(delivery_event_key) between 1 and 500),
  delivery_number text not null check(length(btrim(delivery_number)) between 1 and 120), received_at timestamptz not null,
  status text not null default 'draft' check(status in ('draft','partially_confirmed','confirmed','voided')),
  revision bigint not null default 0 check(revision>=0), created_by uuid not null, updated_at timestamptz not null default now(),
  unique(id,organization_id), unique(organization_id,supplier_id,location_id,delivery_event_key),
  foreign key(document_id,organization_id) references public.timefit_user_food_procurement_documents(id,organization_id) on delete restrict,
  foreign key(captured_source_id,organization_id) references public.timefit_user_food_procurement_sources(id,organization_id) on delete restrict,
  foreign key(supplier_id,organization_id) references public.timefit_user_food_suppliers(id,organization_id) on delete restrict,
  foreign key(location_id,organization_id) references public.timefit_user_food_stock_locations(id,organization_id) on delete restrict
);
create table public.timefit_user_food_receipt_inspection_lines (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, inspection_id uuid not null,
  source_line_id uuid not null, line_key text not null, item_id uuid, item_version_id uuid, supplier_id uuid, sku_id uuid, sku_revision bigint check(sku_revision>=0),
  purchase_unit_snapshot text, base_unit_snapshot text check(base_unit_snapshot in ('g','mL','ea')),
  base_quantity_per_pack timefit_food_private.quantity check(base_quantity_per_pack>0),
  source_declared_base_quantity timefit_food_private.quantity check(source_declared_base_quantity>=0),
  delivered_base_quantity timefit_food_private.quantity check(delivered_base_quantity>=0),
  accepted_target_base_quantity timefit_food_private.quantity not null default 0 check(accepted_target_base_quantity>=0),
  rejected_target_base_quantity timefit_food_private.quantity not null default 0 check(rejected_target_base_quantity>=0),
  resolution text not null default 'pending' check(resolution in ('pending','accept','reject_no_replacement','replacement_due','review_required')),
  review_codes text[] not null default '{}', revision bigint not null default 0 check(revision>=0),
  check(delivered_base_quantity is null or accepted_target_base_quantity+rejected_target_base_quantity<=delivered_base_quantity),
  check(delivered_base_quantity is not null or (accepted_target_base_quantity=0 and rejected_target_base_quantity=0)),
  unique(id,organization_id), unique(organization_id,inspection_id,line_key),
  foreign key(inspection_id,organization_id) references public.timefit_user_food_receipt_inspections(id,organization_id) on delete restrict,
  foreign key(source_line_id,organization_id) references public.timefit_user_food_procurement_source_lines(id,organization_id) on delete restrict,
  foreign key(item_id,organization_id) references public.timefit_user_food_items(id,organization_id) on delete restrict,
  foreign key(item_version_id,item_id,organization_id) references public.timefit_user_food_item_versions(id,item_id,organization_id) on delete restrict,
  check(sku_id is null or (item_id is not null and supplier_id is not null)),
  foreign key(sku_id,item_id,supplier_id,organization_id) references public.timefit_user_food_skus(id,item_id,supplier_id,organization_id) on delete restrict
);
alter table public.timefit_user_food_receipts add column inspection_id uuid, add column inspection_batch_key uuid,
  add foreign key(inspection_id,organization_id) references public.timefit_user_food_receipt_inspections(id,organization_id) on delete restrict;
create unique index food_receipt_inspection_batch on public.timefit_user_food_receipts(organization_id,inspection_id,inspection_batch_key) where inspection_id is not null;
create table public.timefit_user_food_price_event_contexts (
  event_id uuid primary key, organization_id uuid not null, location_id uuid not null, supplier_id uuid not null,
  document_id uuid, source_line_id uuid, effective_business_date date not null,
  time_precision text not null default 'day' check(time_precision in ('day','timestamp')), provider_sequence text,
  comparison_key text not null, comparison_version smallint not null default 1 check(comparison_version=1), confirmed_by uuid,
  unique(event_id,organization_id),
  foreign key(event_id,organization_id) references public.timefit_user_food_price_events(id,organization_id) on delete restrict,
  foreign key(location_id,organization_id) references public.timefit_user_food_stock_locations(id,organization_id) on delete restrict,
  foreign key(supplier_id,organization_id) references public.timefit_user_food_suppliers(id,organization_id) on delete restrict,
  foreign key(document_id,organization_id) references public.timefit_user_food_procurement_documents(id,organization_id) on delete restrict,
  foreign key(source_line_id,organization_id) references public.timefit_user_food_procurement_source_lines(id,organization_id) on delete restrict
);
create index food_price_context_scope on public.timefit_user_food_price_event_contexts(organization_id,location_id,supplier_id,comparison_key,effective_business_date desc,event_id);

select timefit_food_private.lock_down_food_tables();

create function timefit_food_private.proc_num(p_value numeric) returns text
language sql immutable set search_path='' as $$ select pg_catalog.trim_scale(p_value)::text $$;

create function timefit_food_private.proc_quantity(p_value jsonb,p_positive boolean default false) returns numeric
language plpgsql immutable set search_path='' as $$
declare n numeric;
begin
  if jsonb_typeof(p_value) is distinct from 'string' or length(p_value#>>'{}')>64 or (p_value#>>'{}')!~'^[0-9]+(\.[0-9]{1,8})?$' then raise exception 'INVALID_INPUT';end if;
  n:=(p_value#>>'{}')::numeric;
  if (n::timefit_food_private.quantity)::numeric<>n or n<0 or (p_positive and n<=0) then raise exception 'INVALID_INPUT';end if;
  return n;
end $$;
-- Keep the legacy receiving command from bypassing a started inspection.
create function timefit_food_private.proc_legacy_receipt_guard() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.purchase_line_id is not null and exists(
   select 1 from public.timefit_user_food_receipts r
   join public.timefit_user_food_purchase_lines pl on pl.id=new.purchase_line_id and pl.organization_id=new.organization_id
   join public.timefit_user_food_purchase_documents pd on (pd.id,pd.organization_id)=(pl.purchase_document_id,pl.organization_id)
   join public.timefit_user_food_procurement_sources s on (s.id,s.organization_id)=(pd.procurement_source_id,pd.organization_id)
   join public.timefit_user_food_procurement_documents d on d.organization_id=pd.organization_id and d.account_scope=s.account_scope and d.external_document_key=s.provider||':'||s.external_key
   join public.timefit_user_food_receipt_inspections h on h.document_id=d.id and h.organization_id=d.organization_id and h.status<>'voided'
   where r.id=new.receipt_id and r.organization_id=new.organization_id and r.inspection_id is null
 ) then raise exception 'RECEIPT_INSPECTION_REQUIRED';end if;
 return new;
end $$;
create trigger food_receipt_inspection_boundary before insert on public.timefit_user_food_receipt_lines for each row execute function timefit_food_private.proc_legacy_receipt_guard();

create function timefit_food_private.proc_source_meta(p_source uuid,p_org uuid) returns jsonb
language sql stable set search_path='' as $$
 select l.normalized_candidate from public.timefit_user_food_procurement_source_lines l
 where l.source_id=p_source and l.organization_id=p_org order by l.line_key limit 1
$$;

create function timefit_food_private.proc_register_source(p_source uuid) returns uuid
language plpgsql set search_path='' as $$
declare s public.timefit_user_food_procurement_sources;m jsonb;v_id uuid;v_supplier uuid;v_location uuid;d public.timefit_user_food_procurement_documents;
begin
 select * into s from public.timefit_user_food_procurement_sources where id=p_source;
 if not found or s.source_kind not in ('supplier_order','supplier_delivery','invoice','manual') then return null;end if;
 m:=timefit_food_private.proc_source_meta(s.id,s.organization_id);
 if s.provider='welstory_doremi_response' then
   v_supplier:=(m->>'supplierId')::uuid;v_location:=(m->>'locationId')::uuid;
 elsif m->>'schemaVersion'='procurement-v1' then
   v_supplier:=(m->>'supplierId')::uuid;v_location:=(m->>'locationId')::uuid;
 else return null;end if;
 if v_supplier is null or v_location is null then return null;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||s.organization_id::text,0));
 select * into d from public.timefit_user_food_procurement_documents where organization_id=s.organization_id and supplier_id=v_supplier
   and account_scope=s.account_scope and source_kind=s.source_kind and external_document_key=s.provider||':'||s.external_key for update;
 if found then
   if d.location_id<>v_location then raise exception 'WELSTORY_MAPPING_CONFLICT';end if;
   if d.current_source_id<>s.id and s.imported_at>=(select imported_at from public.timefit_user_food_procurement_sources where id=d.current_source_id) then
     update public.timefit_user_food_procurement_documents set current_source_id=s.id,source_revision=source_revision+1,review_state='review_required' where id=d.id;
   end if;return d.id;
 end if;
 insert into public.timefit_user_food_procurement_documents(organization_id,connection_id,supplier_id,location_id,source_kind,account_scope,external_document_key,identity_level,document_date,current_source_id)
 values(s.organization_id,s.connection_id,v_supplier,v_location,s.source_kind,s.account_scope,s.provider||':'||s.external_key,
   case when s.provider='welstory_doremi_response' then 'daily_snapshot' else coalesce(m->>'identityLevel','document') end,
   coalesce((m->>'date')::date,(s.occurred_at at time zone 'Asia/Seoul')::date),s.id) returning id into v_id;
 return v_id;
end $$;
create function timefit_food_private.proc_source_after_insert() returns trigger
language plpgsql set search_path='' as $$ begin perform timefit_food_private.proc_register_source(new.source_id);return null;end $$;
create constraint trigger food_procurement_source_register after insert on public.timefit_user_food_procurement_source_lines
  deferrable initially deferred for each row execute function timefit_food_private.proc_source_after_insert();

-- Only new metadata rows are created for existing reviewed source snapshots.
do $$ declare r record;begin for r in select id from public.timefit_user_food_procurement_sources where provider='welstory_doremi_response' order by imported_at,id loop
 perform timefit_food_private.proc_register_source(r.id);end loop;end $$;

create function timefit_food_private.proc_context_price() returns trigger
language plpgsql set search_path='' as $$
declare d public.timefit_user_food_purchase_documents;p public.timefit_user_food_purchase_lines;
begin
 if new.purchase_line_id is null or new.event_kind='reversal' then return new;end if;
 select * into p from public.timefit_user_food_purchase_lines where id=new.purchase_line_id and organization_id=new.organization_id;
 select * into d from public.timefit_user_food_purchase_documents where id=p.purchase_document_id and organization_id=new.organization_id;
 if d.location_id is null then return new;end if;
 insert into public.timefit_user_food_price_event_contexts(event_id,organization_id,location_id,supplier_id,source_line_id,effective_business_date,comparison_key,confirmed_by)
 values(new.id,new.organization_id,d.location_id,d.supplier_id,p.primary_source_line_id,d.document_date,
   concat_ws(':',new.item_id,p.base_unit_snapshot,new.currency,(select tax_basis||':'||freight_method from public.timefit_user_food_cost_policies where id=new.policy_id and organization_id=new.organization_id)),auth.uid());
 return new;
end $$;
create trigger food_procurement_price_scope after insert on public.timefit_user_food_price_events for each row execute function timefit_food_private.proc_context_price();

create function timefit_food_private.proc_posted_quantity(p_inspection uuid,p_line uuid,p_org uuid) returns numeric
language sql stable set search_path='' as $$
 select coalesce(sum(rl.received_base_quantity),0) from public.timefit_user_food_receipt_lines rl
 join public.timefit_user_food_receipts r on (r.id,r.organization_id)=(rl.receipt_id,rl.organization_id)
 join public.timefit_user_food_stock_operations o on (o.receipt_id,o.organization_id)=(r.id,r.organization_id) and o.status='posted' and o.operation_kind='receipt'
 where r.inspection_id=p_inspection and r.organization_id=p_org and rl.primary_source_line_id=p_line and r.status='confirmed'
$$;

create function timefit_food_private.proc_price_for(p_org uuid,p_item uuid,p_location uuid,p_supplier uuid default null) returns jsonb
language plpgsql stable set search_path='' as $$
declare e public.timefit_user_food_price_events;v_count integer;v_day date;v_basis text;
begin
 if p_location is null then
   select p.* into e from public.timefit_user_food_price_events p where p.organization_id=p_org and p.item_id=p_item and p.event_kind<>'reversal'
     and not exists(select 1 from public.timefit_user_food_price_events x where x.organization_id=p_org and x.reverses_event_id=p.id and x.event_kind='reversal')
     and not exists(select 1 from public.timefit_user_food_price_event_contexts c where c.event_id=p.id)
     order by p.effective_at desc,p.confirmed_at desc,p.id desc limit 1;
 else
   select max(c.effective_business_date) into v_day from public.timefit_user_food_price_events p
     join public.timefit_user_food_price_event_contexts c on (c.event_id,c.organization_id)=(p.id,p.organization_id)
     where p.organization_id=p_org and p.item_id=p_item and c.location_id=p_location and (p_supplier is null or c.supplier_id=p_supplier) and p.event_kind<>'reversal'
       and p.effective_at<=statement_timestamp()
       and not exists(select 1 from public.timefit_user_food_price_events x where x.organization_id=p_org and x.reverses_event_id=p.id and x.event_kind='reversal');
   select count(*) into v_count from public.timefit_user_food_price_events p
     join public.timefit_user_food_price_event_contexts c on (c.event_id,c.organization_id)=(p.id,p.organization_id)
     where p.organization_id=p_org and p.item_id=p_item and c.location_id=p_location and (p_supplier is null or c.supplier_id=p_supplier) and c.effective_business_date=v_day and p.event_kind<>'reversal'
       and not exists(select 1 from public.timefit_user_food_price_events x where x.organization_id=p_org and x.reverses_event_id=p.id and x.event_kind='reversal');
   -- Day-only documents cannot establish an arbitrary intra-day latest price.
   if v_count<>1 then return null;end if;
   select p.* into e from public.timefit_user_food_price_events p
     join public.timefit_user_food_price_event_contexts c on (c.event_id,c.organization_id)=(p.id,p.organization_id)
     where p.organization_id=p_org and p.item_id=p_item and c.location_id=p_location and (p_supplier is null or c.supplier_id=p_supplier) and c.effective_business_date=v_day and p.event_kind<>'reversal'
       and not exists(select 1 from public.timefit_user_food_price_events x where x.organization_id=p_org and x.reverses_event_id=p.id and x.event_kind='reversal') limit 1;
 end if;
 if e.id is null or e.currency<>'KRW' then return null;end if;
 select case when tax_basis='net_recoverable' then 'net' else 'gross' end into v_basis from public.timefit_user_food_cost_policies where id=e.policy_id and organization_id=p_org;
 return jsonb_build_object('id',e.id,'amount',timefit_food_private.proc_num(e.priced_cost_amount),'quantity',timefit_food_private.proc_num(e.priced_base_quantity),
   'taxBasis',v_basis,'confirmedAt',e.confirmed_at,'locationId',p_location);
end $$;

alter function timefit_food_private.admin_workspace(uuid) rename to admin_workspace_before_procurement;
create function timefit_food_private.proc_admin_workspace(p_org uuid,p_location uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j jsonb;v_items jsonb;
begin
 perform timefit_food_private.admin_assert(p_org);
 if p_location is not null and not exists(select 1 from public.timefit_user_food_stock_locations where id=p_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
 j:=timefit_food_private.admin_workspace_before_procurement(p_org);
 select coalesce(jsonb_agg(jsonb_set(i,'{price}',coalesce(timefit_food_private.proc_price_for(p_org,(i->>'id')::uuid,p_location),'null'::jsonb)) order by n),'[]') into v_items
   from jsonb_array_elements(j->'items') with ordinality a(i,n);
 return jsonb_set(j,'{items}',v_items)||jsonb_build_object('pricingScope',jsonb_build_object('mode',case when p_location is null then 'shared' else 'location' end,'locationId',p_location));
end $$;
create function timefit_food_private.admin_workspace(p_org uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select timefit_food_private.proc_admin_workspace(p_org,null)
$$;
create function public.timefit_food_admin_workspace_at_location(p_organization_id uuid,p_location_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select timefit_food_private.proc_admin_workspace(p_organization_id,p_location_id) $$;

-- RPCs, domain commands and least-privilege grants follow below.

create function timefit_food_private.proc_purchase_money(p_org uuid,p_line uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare l public.timefit_user_food_purchase_lines;d public.timefit_user_food_purchase_documents;r jsonb;v_count integer;v_net numeric;v_tax numeric;
begin
 select * into l from public.timefit_user_food_purchase_lines where id=p_line and organization_id=p_org;
 if not found then return null;end if;
 if l.net_goods_amount is not null and l.vat_amount is not null then v_net:=l.net_goods_amount;v_tax:=l.vat_amount;
 else
   select * into d from public.timefit_user_food_purchase_documents where id=l.purchase_document_id and organization_id=p_org;
   if l.primary_source_line_id is not null then
     select normalized_candidate->'line' into r from public.timefit_user_food_procurement_source_lines where id=l.primary_source_line_id and organization_id=p_org;
   elsif d.procurement_source_id is not null then
     select count(*) into v_count from public.timefit_user_food_procurement_source_lines s join public.timefit_user_food_items i on i.id=l.item_id and i.organization_id=p_org
       where s.source_id=d.procurement_source_id and s.organization_id=p_org and s.name_raw=i.name;
     if v_count=1 then select s.normalized_candidate->'line' into r from public.timefit_user_food_procurement_source_lines s join public.timefit_user_food_items i on i.id=l.item_id and i.organization_id=p_org
       where s.source_id=d.procurement_source_id and s.organization_id=p_org and s.name_raw=i.name;end if;
   end if;
   if r is not null and coalesce(r->>'amt',r->>'netAmount','')~'^[0-9]+(\.[0-9]{1,4})?$' and coalesce(r->>'tax',r->>'vatAmount','')~'^[0-9]+(\.[0-9]{1,4})?$' then
     v_net:=coalesce(r->>'amt',r->>'netAmount')::numeric;v_tax:=coalesce(r->>'tax',r->>'vatAmount')::numeric;
   end if;
 end if;
 if v_net is null or v_tax is null then return null;end if;
 return jsonb_build_object('netAmount',timefit_food_private.proc_num(v_net),'vatAmount',timefit_food_private.proc_num(v_tax));
end $$;

create function timefit_food_private.proc_inspection_detail(p_org uuid,p_document uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare d public.timefit_user_food_procurement_documents;h public.timefit_user_food_receipt_inspections;v_lines jsonb;v_purchase uuid;
begin
 select * into d from public.timefit_user_food_procurement_documents where id=p_document and organization_id=p_org;
 if not found then raise exception 'NOT_FOUND';end if;
 select * into h from public.timefit_user_food_receipt_inspections where document_id=d.id and organization_id=p_org order by updated_at desc,id limit 1;
 select p.id into v_purchase from public.timefit_user_food_purchase_documents p join public.timefit_user_food_procurement_sources s on (s.id,s.organization_id)=(p.procurement_source_id,p.organization_id)
   join public.timefit_user_food_procurement_sources current on current.id=d.current_source_id
   where p.organization_id=p_org and s.provider=current.provider and s.account_scope=current.account_scope and s.external_key=current.external_key order by p.confirmed_at desc nulls last,p.id limit 1;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',il.id,'sourceLineId',s.id,'lineKey',s.line_key,'rawName',coalesce(s.name_raw,''),'rawQuantity',s.quantity_raw,'rawUnit',s.unit_raw,
   'packText',coalesce(s.normalized_candidate->'line'->>'dimension',s.normalized_candidate->'line'->>'packText',''),
   'externalCode',coalesce(s.normalized_candidate->'line'->>'materialcode',s.normalized_candidate->'line'->>'productCode',''),
   'itemId',il.item_id,'itemName',i.name,'itemVersionId',il.item_version_id,'itemRevision',i.revision::text,
   'baseUnit',il.base_unit_snapshot,'baseQuantityPerPack',timefit_food_private.proc_num(il.base_quantity_per_pack),
   'deliveredBaseQuantity',timefit_food_private.proc_num(il.delivered_base_quantity),
   'acceptedTargetBaseQuantity',timefit_food_private.proc_num(coalesce(il.accepted_target_base_quantity,0)),
   'rejectedTargetBaseQuantity',timefit_food_private.proc_num(coalesce(il.rejected_target_base_quantity,0)),
   'postedAcceptedBaseQuantity',timefit_food_private.proc_num(timefit_food_private.proc_posted_quantity(h.id,s.id,p_org)),
   'resolution',coalesce(il.resolution,'pending'),'reviewCodes',coalesce(to_jsonb(il.review_codes),'[]'::jsonb),
   'suggestion',(select jsonb_build_object('itemId',m.id,'itemVersionId',iv.id,'itemRevision',m.revision::text,'baseUnit',m.base_unit,
      'baseQuantityPerPack',case when s.quantity_raw~'^[0-9]+(\.[0-9]+)?$' and s.quantity_raw::numeric>0 then timefit_food_private.proc_num(pl.pack_quantity*pl.base_quantity_per_pack/s.quantity_raw::numeric) else null end)
      from public.timefit_user_food_purchase_lines pl join public.timefit_user_food_items m on (m.id,m.organization_id)=(pl.item_id,pl.organization_id)
      cross join lateral (select id from public.timefit_user_food_item_versions where item_id=m.id and organization_id=p_org order by version desc limit 1) iv
      where pl.purchase_document_id=v_purchase and pl.organization_id=p_org and m.name=s.name_raw and m.status='active'
      and 1=(select count(*) from public.timefit_user_food_purchase_lines pp join public.timefit_user_food_items mm on mm.id=pp.item_id where pp.purchase_document_id=v_purchase and pp.organization_id=p_org and mm.name=s.name_raw) limit 1)
 ) order by s.line_key),'[]') into v_lines
 from public.timefit_user_food_procurement_source_lines s
 left join public.timefit_user_food_receipt_inspection_lines il on il.inspection_id=h.id and il.organization_id=p_org and il.source_line_id=s.id
 left join public.timefit_user_food_items i on (i.id,i.organization_id)=(il.item_id,p_org)
 where s.source_id=d.current_source_id and s.organization_id=p_org;
 return jsonb_build_object('organizationId',p_org,'documentId',d.id,'locationId',d.location_id,'supplierId',d.supplier_id,
   'sourceRevision',d.source_revision::text,'sourceId',d.current_source_id,'identityLevel',d.identity_level,'documentDate',d.document_date,
   'inspectionId',h.id,'inspectionRevision',h.revision::text,'inspectionStatus',h.status,'receivedAt',h.received_at,'deliveryNumber',h.delivery_number,
   'purchaseId',v_purchase,'lines',v_lines);
end $$;

create function timefit_food_private.proc_read(p_org uuid,p_view text,p_filters jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_location uuid:=nullif(p_filters->>'locationId','')::uuid;v_item uuid:=nullif(p_filters->>'itemId','')::uuid;
 v_from date:=coalesce((p_filters->>'dateFrom')::date,(statement_timestamp() at time zone 'Asia/Seoul')::date-6);
 v_to date:=coalesce((p_filters->>'dateTo')::date,(statement_timestamp() at time zone 'Asia/Seoul')::date);
 v_limit integer:=coalesce((p_filters->>'limit')::integer,50);v_offset integer:=coalesce((p_filters->>'offset')::integer,0);
 v_rows jsonb;v_total integer;v_result jsonb;v_id uuid;
begin
 perform timefit_food_private.admin_assert(p_org);
 if p_view not in ('daily','detail','stock','price_history','settings','sync') or jsonb_typeof(p_filters) is distinct from 'object' or octet_length(p_filters::text)>10000
   or p_filters-array['locationId','supplierId','itemId','dateFrom','dateTo','documentId','runId','limit','offset','status']<>'{}'::jsonb
   or v_limit not between 1 and 100 or v_offset not between 0 and 10000 or v_from>v_to or v_to-v_from>90 then raise exception 'INVALID_INPUT';end if;
 if v_location is not null and not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
 if v_item is not null and not exists(select 1 from public.timefit_user_food_items where id=v_item and organization_id=p_org and data_origin<>'sample') then raise exception 'ITEM_INVALID';end if;
 if p_view='detail' then return timefit_food_private.proc_inspection_detail(p_org,(p_filters->>'documentId')::uuid);end if;
 if p_view='daily' then
   select count(*) into v_total from public.timefit_user_food_procurement_documents d where d.organization_id=p_org and d.document_date between v_from and v_to and (v_location is null or d.location_id=v_location);
   select coalesce(jsonb_agg(entry order by document_date desc,id),'[]') into v_rows from (
     select d.id,d.document_date,jsonb_build_object('id',d.id,'locationId',d.location_id,'locationName',l.name,'supplierId',d.supplier_id,'supplierName',s.name,
       'documentDate',d.document_date,'displayNumber',d.external_document_key,'identityLevel',d.identity_level,'sourceKind',d.source_kind,
       'sourceId',d.current_source_id,'sourceRevision',d.source_revision::text,'reviewState',d.review_state,
       'importedAt',src.imported_at,'lineCount',(select count(*) from public.timefit_user_food_procurement_source_lines where source_id=d.current_source_id and organization_id=p_org),
       'quantityState',coalesce((select case when h.captured_source_id<>d.current_source_id then 'source_changed' else h.status end from public.timefit_user_food_receipt_inspections h where h.document_id=d.id and h.organization_id=p_org order by updated_at desc,id limit 1),'waiting'),
       'purchaseId',(select p.id from public.timefit_user_food_purchase_documents p where p.procurement_source_id=d.current_source_id and p.organization_id=p_org limit 1),
       'priceState',coalesce((select p.status from public.timefit_user_food_purchase_documents p where p.procurement_source_id=d.current_source_id and p.organization_id=p_org limit 1),'unknown')) entry
     from public.timefit_user_food_procurement_documents d join public.timefit_user_food_stock_locations l on (l.id,l.organization_id)=(d.location_id,d.organization_id)
     join public.timefit_user_food_suppliers s on (s.id,s.organization_id)=(d.supplier_id,d.organization_id)
     join public.timefit_user_food_procurement_sources src on (src.id,src.organization_id)=(d.current_source_id,d.organization_id)
     where d.organization_id=p_org and d.document_date between v_from and v_to and (v_location is null or d.location_id=v_location)
     order by d.document_date desc,d.id limit v_limit offset v_offset
   ) q;
   return jsonb_build_object('organizationId',p_org,'asOf',statement_timestamp(),'documents',v_rows,'totalCount',v_total,'hasMore',v_offset+v_limit<v_total);
 elsif p_view='stock' then
   v_result:=public.timefit_food_stock_quantities(p_org,v_location,v_item);
   -- Unknown order quantities stay unknown. Daily receiving snapshots are not orders.
   return v_result||jsonb_build_object('expectedQuantityKnown',false,'expectedReason','ORDER_SOURCE_REQUIRED');
 elsif p_view='price_history' then
   select coalesce(jsonb_agg(j order by document_date,id),'[]') into v_rows from (
     select d.document_date,p.id,jsonb_build_object('purchaseId',d.id,'purchaseRevision',d.revision::text,'purchaseLineId',p.id,'itemId',p.item_id,'itemName',i.name,
       'locationId',d.location_id,'locationName',l.name,'supplierId',d.supplier_id,'supplierName',s.name,'documentDate',d.document_date,'status',d.status,
       'baseUnit',p.base_unit_snapshot,'quantity',timefit_food_private.proc_num(p.pack_quantity*p.base_quantity_per_pack),'amount',timefit_food_private.proc_num(p.entered_amount),
       'sourceRevision',(select source_revision::text from public.timefit_user_food_procurement_documents where current_source_id=d.procurement_source_id and organization_id=p_org limit 1),'taxBasis',d.tax_basis,'moneyEvidence',timefit_food_private.proc_purchase_money(p_org,p.id),
       'event',(select jsonb_build_object('id',e.id,'effectiveAt',e.effective_at,'confirmedAt',e.confirmed_at,'businessDate',c.effective_business_date,
         'comparisonKey',c.comparison_key,'amount',timefit_food_private.proc_num(e.priced_cost_amount),'quantity',timefit_food_private.proc_num(e.priced_base_quantity),'eventKind',e.event_kind,'ambiguous',(select count(*)>1 from public.timefit_user_food_price_event_contexts ac join public.timefit_user_food_price_events ae on ae.id=ac.event_id and ae.organization_id=ac.organization_id where ac.organization_id=p_org and ac.location_id=c.location_id and ac.supplier_id=c.supplier_id and ac.comparison_key=c.comparison_key and ac.effective_business_date=c.effective_business_date and ae.event_kind<>'reversal' and not exists(select 1 from public.timefit_user_food_price_events ar where ar.reverses_event_id=ae.id and ar.organization_id=p_org and ar.event_kind='reversal')))
         from public.timefit_user_food_price_events e join public.timefit_user_food_price_event_contexts c on (c.event_id,c.organization_id)=(e.id,e.organization_id)
         where e.organization_id=p_org and e.purchase_line_id=p.id and e.event_kind<>'reversal'
           and not exists(select 1 from public.timefit_user_food_price_events rev where rev.organization_id=p_org and rev.reverses_event_id=e.id and rev.event_kind='reversal')
         order by e.confirmed_at desc,e.id desc limit 1)) j
     from public.timefit_user_food_purchase_lines p join public.timefit_user_food_purchase_documents d on (d.id,d.organization_id)=(p.purchase_document_id,p.organization_id)
     join public.timefit_user_food_items i on (i.id,i.organization_id)=(p.item_id,p.organization_id)
     join public.timefit_user_food_suppliers s on (s.id,s.organization_id)=(d.supplier_id,d.organization_id)
     left join public.timefit_user_food_stock_locations l on (l.id,l.organization_id)=(d.location_id,d.organization_id)
     where p.organization_id=p_org and d.status<>'cancelled' and i.data_origin<>'sample' and d.document_date between v_from and v_to
       and (v_location is null or d.location_id=v_location) and (v_item is null or p.item_id=v_item)
       and (nullif(p_filters->>'supplierId','') is null or d.supplier_id=(p_filters->>'supplierId')::uuid)
     order by d.document_date,p.id limit v_limit+1 offset v_offset
   ) q;
   return jsonb_build_object('organizationId',p_org,'asOf',statement_timestamp(),'rows',v_rows,'hasMore',jsonb_array_length(v_rows)>v_limit,'limit',v_limit);
 elsif p_view='sync' then
   v_id:=(p_filters->>'runId')::uuid;
   select jsonb_build_object('id',r.id,'status',r.status,'counts',r.counts,'startedAt',r.started_at,'completedAt',r.completed_at,'errorCode',r.error_code,
     'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'status',j.status,'attempts',j.attempts,'nextAttemptAt',j.available_at,'errorCode',j.error_code)) from public.timefit_user_food_jobs j where j.organization_id=p_org and j.payload->>'runId'=r.id::text),'[]'))
     into v_result from public.timefit_user_food_supplier_sync_runs r where r.id=v_id and r.organization_id=p_org;
   if v_result is null then raise exception 'NOT_FOUND';end if;return jsonb_build_object('organizationId',p_org,'run',v_result);
 elsif p_view='settings' then
   return jsonb_build_object('organizationId',p_org,'automaticReceiptEnabled',false,
     'connections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'supplierId',c.supplier_id,'provider',c.provider,'status',c.status,'accountAlias',c.provider_account_key,'revision',c.revision::text,
       'lastSuccessAt',c.last_success_at,'sourceKinds',c.allowed_scopes,
       'schedule',(select jsonb_build_object('id',sc.id,'enabled',sc.enabled,'localRunTime',to_char(sc.local_run_time,'HH24:MI'),'lookbackDays',sc.lookback_days,'revision',sc.revision::text,'nextDueAt',sc.next_due_at) from public.timefit_user_food_supplier_sync_schedules sc where sc.connection_id=c.id and sc.organization_id=p_org),
       'sites',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'externalSiteKey',b.external_site_key,'locationId',b.location_id,'revision',b.revision::text)) from public.timefit_user_food_supplier_connection_sites b where b.connection_id=c.id and b.organization_id=p_org and b.status='active'),'[]')))
       from public.timefit_user_food_supplier_connections c where c.organization_id=p_org),'[]'),
     'runs',coalesce((select jsonb_agg(j order by started_at desc nulls last,id) from (select r.id,r.started_at,jsonb_build_object('id',r.id,'status',r.status,'startedAt',r.started_at,'completedAt',r.completed_at,'counts',r.counts,'errorCode',r.error_code) j from public.timefit_user_food_supplier_sync_runs r where r.organization_id=p_org order by started_at desc nulls last,id limit 20) q),'[]'));
 end if;
 raise exception 'COMMAND_UNSUPPORTED';
end $$;
create function public.timefit_food_procurement_read(p_organization_id uuid,p_view text,p_filters jsonb default '{}') returns jsonb
language sql stable security invoker set search_path='' as $$ select timefit_food_private.proc_read(p_organization_id,p_view,p_filters) $$;

create function timefit_food_private.proc_inspection_save(p_org uuid,p_data jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare d public.timefit_user_food_procurement_documents;h public.timefit_user_food_receipt_inspections;sl public.timefit_user_food_procurement_source_lines;
 il public.timefit_user_food_receipt_inspection_lines;i public.timefit_user_food_items;sk public.timefit_user_food_skus;
 v_id uuid:=nullif(p_data->>'inspectionId','')::uuid;v_item uuid;v_iv uuid;v_sku uuid;v_at timestamptz;v_number text;v_key text;line jsonb;
 v_factor numeric;v_declared numeric;v_delivered numeric;v_accept numeric;v_reject numeric;v_posted numeric;v_code text;v_unit text;v_resolution text;
begin
 if p_data-array['inspectionId','documentId','expectedRevision','expectedSourceRevision','deliveryNumber','receivedAt','lines']<>'{}'::jsonb
   or jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 100
   or (select count(distinct x->>'sourceLineId') from jsonb_array_elements(p_data->'lines') x)<>jsonb_array_length(p_data->'lines') then raise exception 'INVALID_INPUT';end if;
 select * into d from public.timefit_user_food_procurement_documents where id=(p_data->>'documentId')::uuid and organization_id=p_org for update;
 if not found then raise exception 'NOT_FOUND';end if;
 if d.source_kind='supplier_order' then raise exception 'DELIVERY_IDENTITY_REVIEW';end if;
 if not exists(select 1 from public.timefit_user_food_suppliers where id=d.supplier_id and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'SUPPLIER_INVALID';end if;
 if not exists(select 1 from public.timefit_user_food_stock_locations where id=d.location_id and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
 if exists(select 1 from public.timefit_user_food_receipt_lines rl join public.timefit_user_food_receipts r on (r.id,r.organization_id)=(rl.receipt_id,rl.organization_id)
   join public.timefit_user_food_purchase_lines pl on (pl.id,pl.organization_id)=(rl.purchase_line_id,rl.organization_id)
   join public.timefit_user_food_purchase_documents pd on (pd.id,pd.organization_id)=(pl.purchase_document_id,pl.organization_id)
   join public.timefit_user_food_procurement_sources ps on (ps.id,ps.organization_id)=(pd.procurement_source_id,p_org)
   join public.timefit_user_food_procurement_sources cs on (cs.id,cs.organization_id)=(d.current_source_id,p_org)
   where rl.organization_id=p_org and ps.provider=cs.provider and ps.account_scope=cs.account_scope and ps.external_key=cs.external_key and r.status='confirmed' and r.inspection_id is null) then raise exception 'LEGACY_RECEIPT_REVIEW_REQUIRED';end if;
 perform timefit_food_private.admin_revision(p_data->'expectedSourceRevision',d.source_revision);
 v_number:=timefit_food_private.admin_text(p_data->>'deliveryNumber',120);v_at:=(p_data->>'receivedAt')::timestamptz;
 if v_at is null or v_at>clock_timestamp()+interval '1 minute' or v_at<clock_timestamp()-interval '90 days' then raise exception 'COUNT_TIME_INVALID';end if;
 -- A physical delivery keeps the same key even if evidence came through a
 -- different import channel. Supplier/location are part of the unique index.
 v_key:='delivery:'||d.document_date::text||':'||lower(v_number);
 if v_id is null then
   select * into h from public.timefit_user_food_receipt_inspections where organization_id=p_org and supplier_id=d.supplier_id and location_id=d.location_id and delivery_event_key=v_key for update;
   if found then raise exception 'INSPECTION_ALREADY_EXISTS';end if;
   insert into public.timefit_user_food_receipt_inspections(organization_id,document_id,captured_source_id,captured_source_revision,supplier_id,location_id,delivery_event_key,delivery_number,received_at,created_by)
     values(p_org,d.id,d.current_source_id,d.source_revision,d.supplier_id,d.location_id,v_key,v_number,v_at,auth.uid()) returning * into h;
   insert into public.timefit_user_food_receipt_inspection_lines(organization_id,inspection_id,source_line_id,line_key)
     select p_org,h.id,id,line_key from public.timefit_user_food_procurement_source_lines where source_id=d.current_source_id and organization_id=p_org;
 else
   select * into h from public.timefit_user_food_receipt_inspections where id=v_id and document_id=d.id and organization_id=p_org for update;
   if not found then raise exception 'NOT_FOUND';end if;
   perform timefit_food_private.admin_revision(p_data->'expectedRevision',h.revision);
   if h.status='voided' then raise exception 'CONFIRMED_IMMUTABLE';end if;
   if h.captured_source_id<>d.current_source_id or h.captured_source_revision<>d.source_revision then raise exception 'SOURCE_REVISION_CONFLICT';end if;
   if h.delivery_number<>v_number or h.delivery_event_key<>v_key then raise exception 'CONFIRMED_IMMUTABLE';end if;
   if h.received_at<>v_at and exists(select 1 from public.timefit_user_food_receipts where inspection_id=h.id and organization_id=p_org and status='confirmed') then raise exception 'CONFIRMED_IMMUTABLE';end if;
 end if;
 for line in select value from jsonb_array_elements(p_data->'lines') loop
   if line-array['sourceLineId','lineKey','itemId','itemVersionId','itemRevision','skuId','skuRevision','baseUnit','baseQuantityPerPack','deliveredBaseQuantity','acceptedTargetBaseQuantity','rejectedTargetBaseQuantity','resolution']<>'{}'::jsonb then raise exception 'INVALID_INPUT';end if;
   select * into sl from public.timefit_user_food_procurement_source_lines where id=(line->>'sourceLineId')::uuid and source_id=d.current_source_id and organization_id=p_org;
   if not found or sl.line_key is distinct from line->>'lineKey' then raise exception 'NOT_FOUND';end if;
   if coalesce(sl.normalized_candidate->'line'->>'stockincode','N')<>'N'
     or coalesce(sl.normalized_candidate->'line'->>'rejectcode','00')<>'00'
     or coalesce(sl.normalized_candidate->'line'->>'rejectqty','0') !~ '^0+(\.0+)?$' then raise exception 'RETURN_REVIEW_REQUIRED';end if;
   select * into il from public.timefit_user_food_receipt_inspection_lines where inspection_id=h.id and source_line_id=sl.id and organization_id=p_org for update;
   v_item:=nullif(line->>'itemId','')::uuid;v_iv:=null;v_factor:=null;v_declared:=null;v_sku:=null;v_unit:=null;
   v_accept:=timefit_food_private.proc_quantity(line->'acceptedTargetBaseQuantity');v_reject:=timefit_food_private.proc_quantity(line->'rejectedTargetBaseQuantity');
   v_delivered:=case when line->>'deliveredBaseQuantity' is null then null else timefit_food_private.proc_quantity(line->'deliveredBaseQuantity') end;
   v_resolution:=coalesce(line->>'resolution','pending');
   if v_resolution not in ('pending','accept','reject_no_replacement','replacement_due','review_required')
     or (v_delivered is null and v_accept+v_reject<>0) or (v_delivered is not null and v_accept+v_reject>v_delivered) then raise exception 'INVALID_INPUT';end if;
   v_posted:=timefit_food_private.proc_posted_quantity(h.id,sl.id,p_org);
   if v_accept<v_posted then raise exception 'RECEIPT_TARGET_BELOW_POSTED';end if;
   if v_item is not null then
     select * into i from public.timefit_user_food_items where id=v_item and organization_id=p_org and status='active' and kind in ('raw','packaging') and data_origin<>'sample';
     if not found or i.base_unit is distinct from line->>'baseUnit' then raise exception 'ITEM_INVALID';end if;
     perform timefit_food_private.admin_revision(line->'itemRevision',i.revision);
     select id into v_iv from public.timefit_user_food_item_versions where item_id=i.id and organization_id=p_org order by version desc limit 1;
     if v_iv is null or v_iv is distinct from nullif(line->>'itemVersionId','')::uuid then raise exception 'REVISION_CONFLICT';end if;
     v_factor:=timefit_food_private.proc_quantity(line->'baseQuantityPerPack',true);v_unit:=i.base_unit;
     if sl.quantity_raw is null or sl.quantity_raw!~'^[0-9]+(\.[0-9]{1,8})?$' then raise exception 'UNIT_REVIEW_REQUIRED';end if;
     v_declared:=sl.quantity_raw::numeric*v_factor;
     if (v_declared::timefit_food_private.quantity)::numeric<>v_declared or v_declared<0 then raise exception 'UNIT_REVIEW_REQUIRED';end if;
     if v_delivered>v_declared then raise exception 'RECEIPT_QUANTITY_EXCEEDED';end if;
     v_code:=coalesce(sl.normalized_candidate->'line'->>'materialcode',sl.normalized_candidate->'line'->>'productCode');
     if v_code is not null and length(v_code) between 1 and 100 then
       select * into sk from public.timefit_user_food_skus where organization_id=p_org and supplier_id=d.supplier_id and external_code=v_code for update;
       if found then
         if sk.item_id<>v_item or sk.base_quantity_per_pack<>v_factor or sk.status<>'active' then raise exception 'UNIT_REVIEW_REQUIRED';end if;
         v_sku:=sk.id;
       else
         insert into public.timefit_user_food_skus(organization_id,supplier_id,item_id,external_code,display_name,purchase_unit,base_quantity_per_pack)
           values(p_org,d.supplier_id,v_item,v_code,coalesce(sl.name_raw,i.name),coalesce(sl.unit_raw,'pack'),v_factor) returning id into v_sku;
       end if;
     end if;
   elsif v_accept+v_reject>0 then raise exception 'UNIT_REVIEW_REQUIRED';end if;
   if v_posted>0 and (il.item_id is distinct from v_item or il.item_version_id is distinct from v_iv or il.base_quantity_per_pack is distinct from v_factor or il.base_unit_snapshot is distinct from v_unit) then raise exception 'CONFIRMED_IMMUTABLE';end if;
   update public.timefit_user_food_receipt_inspection_lines set item_id=v_item,item_version_id=v_iv,supplier_id=d.supplier_id,sku_id=v_sku,
     sku_revision=(select revision from public.timefit_user_food_skus where id=v_sku),purchase_unit_snapshot=sl.unit_raw,base_unit_snapshot=v_unit,
     base_quantity_per_pack=v_factor,source_declared_base_quantity=v_declared,delivered_base_quantity=v_delivered,
     accepted_target_base_quantity=v_accept,rejected_target_base_quantity=v_reject,resolution=v_resolution,revision=revision+1,
     review_codes=case when v_item is null then array['ITEM_MAPPING_REQUIRED'] else '{}'::text[] end
     where id=il.id and organization_id=p_org;
 end loop;
 update public.timefit_user_food_receipt_inspections set received_at=v_at,revision=revision+1,updated_at=clock_timestamp(),
   status=case when exists(select 1 from public.timefit_user_food_receipts where inspection_id=h.id and organization_id=p_org and status='confirmed') then 'partially_confirmed' else 'draft' end
   where id=h.id returning * into h;
 return jsonb_build_object('id',h.id,'revision',h.revision::text,'status',h.status,'documentId',d.id,'lines',(select jsonb_agg(jsonb_build_object('sourceLineId',source_line_id,'id',id)) from public.timefit_user_food_receipt_inspection_lines where inspection_id=h.id and organization_id=p_org));
end $$;

create function timefit_food_private.proc_inspection_confirm(p_org uuid,p_data jsonb,p_request uuid,p_hash text) returns jsonb
language plpgsql set search_path='' as $$
declare h public.timefit_user_food_receipt_inspections;d public.timefit_user_food_procurement_documents;
 l public.timefit_user_food_receipt_inspection_lines;v_posted numeric;v_delta numeric;v_receipt uuid;v_op uuid;v_rl uuid;v_lot uuid;v_n integer:=0;v_lines jsonb:='[]';v_status text;
begin
 perform timefit_food_private.assert_pilot_enabled(p_org,true);
 if p_data-array['inspectionId','expectedRevision','expectedSourceRevision','lineIds','acknowledged']<>'{}'::jsonb or p_data->'acknowledged' is distinct from 'true'::jsonb
   or jsonb_typeof(p_data->'lineIds') is distinct from 'array' or jsonb_array_length(p_data->'lineIds') not between 1 and 100
   or (select count(distinct value) from jsonb_array_elements_text(p_data->'lineIds'))<>jsonb_array_length(p_data->'lineIds') then raise exception 'INVALID_INPUT';end if;
 select * into h from public.timefit_user_food_receipt_inspections where id=(p_data->>'inspectionId')::uuid and organization_id=p_org for update;
 if not found or h.status='voided' then raise exception 'NOT_FOUND';end if;
 select * into d from public.timefit_user_food_procurement_documents where id=h.document_id and organization_id=p_org;
 perform timefit_food_private.admin_revision(p_data->'expectedRevision',h.revision);
 if h.captured_source_id<>d.current_source_id or h.captured_source_revision<>d.source_revision then raise exception 'SOURCE_REVISION_CONFLICT';end if;
 perform timefit_food_private.admin_revision(p_data->'expectedSourceRevision',d.source_revision);
 if (select count(*) from public.timefit_user_food_receipt_inspection_lines where inspection_id=h.id and organization_id=p_org and id in (select value::uuid from jsonb_array_elements_text(p_data->'lineIds')))<>jsonb_array_length(p_data->'lineIds') then raise exception 'NOT_FOUND';end if;
 for l in select * from public.timefit_user_food_receipt_inspection_lines where inspection_id=h.id and organization_id=p_org and id in (select value::uuid from jsonb_array_elements_text(p_data->'lineIds')) order by id for update loop
   if l.item_id is null or l.base_quantity_per_pack is null or l.delivered_base_quantity is null or l.resolution='review_required' then raise exception 'UNIT_REVIEW_REQUIRED';end if;
   if not exists(select 1 from public.timefit_user_food_items where id=l.item_id and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'ITEM_INVALID';end if;
   if l.accepted_target_base_quantity+l.rejected_target_base_quantity>l.delivered_base_quantity or l.delivered_base_quantity>l.source_declared_base_quantity then raise exception 'RECEIPT_QUANTITY_EXCEEDED';end if;
   v_posted:=timefit_food_private.proc_posted_quantity(h.id,l.source_line_id,p_org);v_delta:=l.accepted_target_base_quantity-v_posted;
   if v_delta<0 then raise exception 'RECEIPT_TARGET_BELOW_POSTED';end if;
   if v_delta=0 then continue;end if;
   -- A second delivery number cannot receive the same snapshot quantity again.
   if v_delta+(select coalesce(sum(rl.received_base_quantity),0)
     from public.timefit_user_food_receipt_lines rl
     join public.timefit_user_food_receipts r on (r.id,r.organization_id)=(rl.receipt_id,rl.organization_id) and r.status='confirmed'
     join public.timefit_user_food_receipt_inspections ih on (ih.id,ih.organization_id)=(r.inspection_id,r.organization_id)
     join public.timefit_user_food_procurement_source_lines sl on (sl.id,sl.organization_id)=(rl.primary_source_line_id,rl.organization_id)
     where rl.organization_id=p_org and ih.document_id=d.id and sl.line_key=l.line_key)>l.source_declared_base_quantity then raise exception 'RECEIPT_QUANTITY_EXCEEDED';end if;
   if not exists(select 1 from public.timefit_user_food_stock_item_policies where organization_id=p_org and item_id=l.item_id and location_id=h.location_id and status='active' and opening_operation_id is not null) then raise exception 'STOCK_OPENING_REQUIRED';end if;
   if v_receipt is null then
     insert into public.timefit_user_food_receipts(organization_id,supplier_id,location_id,delivery_key,received_at,inspection_id,inspection_batch_key)
       values(p_org,h.supplier_id,h.location_id,'PRC:'||h.id::text||':'||p_request::text,h.received_at,h.id,p_request) returning id into v_receipt;
     insert into public.timefit_user_food_stock_operations(organization_id,operation_kind,effective_at,idempotency_key,request_sha256,receipt_id,reason,actor_kind,actor_user_id)
       values(p_org,'receipt',h.received_at,p_request::text,p_hash,v_receipt,'관리자 누적 검수 수량 확인','user',auth.uid()) returning id into v_op;
   end if;
   v_n:=v_n+1;
   insert into public.timefit_user_food_receipt_lines(organization_id,receipt_id,primary_source_line_id,item_id,line_number,received_base_quantity,quantity_evidence)
     values(p_org,v_receipt,l.source_line_id,l.item_id,v_n,v_delta,'누적 합격 수량 - 원입고 누계') returning id into v_rl;
   insert into public.timefit_user_food_stock_lots(organization_id,item_id,lot_key,receipt_line_id,received_at)
     values(p_org,l.item_id,'PRC_'||v_rl::text,v_rl,h.received_at) returning id into v_lot;
   insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta,receipt_line_id)
     values(p_org,v_op,l.item_id,h.location_id,v_lot,'available',v_delta,v_rl);
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object('lineId',l.id,'itemId',l.item_id,'deltaBaseQuantity',timefit_food_private.proc_num(v_delta)));
 end loop;
 if v_op is not null then
   update public.timefit_user_food_receipts set status='confirmed',confirmed_at=clock_timestamp() where id=v_receipt and organization_id=p_org;
   insert into public.timefit_user_food_stock_source_bindings(organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
     values(p_org,'receipt',v_receipt::text,'1','receive',v_op,p_hash);
   perform timefit_food_private.post_stock_operation(v_op,p_hash);
 end if;
 v_status:=case when not exists(select 1 from public.timefit_user_food_receipt_inspection_lines il where il.inspection_id=h.id and il.organization_id=p_org
   and (il.delivered_base_quantity is null or il.item_id is null or il.resolution in ('pending','review_required')
     or il.accepted_target_base_quantity+il.rejected_target_base_quantity<>il.delivered_base_quantity
     or il.accepted_target_base_quantity<>timefit_food_private.proc_posted_quantity(h.id,il.source_line_id,p_org))) then 'confirmed' else 'partially_confirmed' end;
 update public.timefit_user_food_receipt_inspections set status=v_status,revision=revision+1,updated_at=clock_timestamp() where id=h.id returning * into h;
 return jsonb_build_object('id',h.id,'revision',h.revision::text,'status',h.status,'receiptId',v_receipt,'stockOperationId',v_op,'alreadyApplied',v_op is null,'affectedLines',v_lines);
end $$;

create function timefit_food_private.proc_price_confirm(p_org uuid,p_data jsonb,p_request uuid) returns jsonb
language plpgsql set search_path='' as $$
declare d public.timefit_user_food_purchase_documents;l public.timefit_user_food_purchase_lines;head public.timefit_user_food_procurement_documents;
 v_policy uuid;v_at timestamptz;v_date date;v_money jsonb;v_expected numeric;v_id uuid;v_ids jsonb:='[]';
begin
 if p_data-array['purchaseId','expectedRevision','expectedSourceRevision','locationId','taxBasis','effectiveBusinessDate','acknowledged']<>'{}'::jsonb or p_data->'acknowledged' is distinct from 'true'::jsonb then raise exception 'INVALID_INPUT';end if;
 select * into d from public.timefit_user_food_purchase_documents where id=(p_data->>'purchaseId')::uuid and organization_id=p_org for update;
 if not found then raise exception 'NOT_FOUND';end if;
 perform timefit_food_private.admin_revision(p_data->'expectedRevision',d.revision);
 if d.status<>'draft' or d.document_kind='order' then raise exception 'CONFIRMED_IMMUTABLE';end if;
 if d.location_id is null or d.location_id is distinct from (p_data->>'locationId')::uuid then raise exception 'PRICE_SCOPE_REQUIRED';end if;
 if d.tax_basis not in ('net','gross') or d.tax_basis is distinct from p_data->>'taxBasis' then raise exception 'PRICE_BASIS_REQUIRED';end if;
 v_date:=(p_data->>'effectiveBusinessDate')::date;
 if v_date is null or v_date<>d.document_date or v_date>(statement_timestamp() at time zone 'Asia/Seoul')::date then raise exception 'INVALID_INPUT';end if;
 v_at:=v_date::timestamp at time zone 'Asia/Seoul';
 if d.procurement_source_id is not null then
   select * into head from public.timefit_user_food_procurement_documents where current_source_id=d.procurement_source_id and organization_id=p_org;
   if not found then raise exception 'SOURCE_REVISION_CONFLICT';end if;
   perform timefit_food_private.admin_revision(p_data->'expectedSourceRevision',head.source_revision);
 end if;
 if not exists(select 1 from public.timefit_user_food_purchase_lines where purchase_document_id=d.id and organization_id=p_org)
   or exists(select 1 from public.timefit_user_food_purchase_lines where purchase_document_id=d.id and organization_id=p_org and entered_amount is null) then raise exception 'PRICE_BASIS_REQUIRED';end if;
 select id into v_policy from public.timefit_user_food_cost_policies where organization_id=p_org and tax_basis=case when d.tax_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end order by version desc limit 1;
 if v_policy is null then
   insert into public.timefit_user_food_cost_policies(organization_id,version,effective_at,tax_basis,freight_method)
     select p_org,coalesce(max(version),0)+1,clock_timestamp(),case when d.tax_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end,'manual'
     from public.timefit_user_food_cost_policies where organization_id=p_org returning id into v_policy;
 end if;
 for l in select * from public.timefit_user_food_purchase_lines where purchase_document_id=d.id and organization_id=p_org order by line_number loop
   if not exists(select 1 from public.timefit_user_food_items where id=l.item_id and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'ITEM_INVALID';end if;
   v_money:=timefit_food_private.proc_purchase_money(p_org,l.id);
   if v_money is not null then
     v_expected:=(v_money->>'netAmount')::numeric+case when d.tax_basis='gross' then (v_money->>'vatAmount')::numeric else 0 end;
     if coalesce(l.freight_amount,0)=0 and coalesce(l.discount_amount,0)=0 and l.entered_amount<>v_expected then raise exception 'PRICE_EVIDENCE_MISMATCH';end if;
   end if;
   insert into public.timefit_user_food_price_events(organization_id,item_id,purchase_line_id,policy_id,event_kind,effective_at,unit_cost_ap,priced_cost_amount,priced_base_quantity,cost_basis,reason,idempotency_key)
     values(p_org,l.item_id,l.id,v_policy,'price',v_at,round(l.entered_amount/(l.pack_quantity*l.base_quantity_per_pack),10),l.entered_amount,l.pack_quantity*l.base_quantity_per_pack,
       jsonb_build_object('taxBasis',d.tax_basis,'source','purchase','documentId',d.id,'moneyEvidence',v_money),'관리자 매입 문서 단가 확인',p_request::text||':'||l.id::text)
     returning id into v_id;
   v_ids:=v_ids||to_jsonb(v_id::text);
 end loop;
 update public.timefit_user_food_purchase_documents set status='confirmed',confirmed_at=clock_timestamp(),revision=revision+1 where id=d.id returning * into d;
 return jsonb_build_object('id',d.id,'revision',d.revision::text,'status','confirmed','priceEventIds',v_ids);
end $$;

create function timefit_food_private.proc_enqueue(p_org uuid,p_connection uuid,p_key text,p_days integer default 7) returns jsonb
language plpgsql set search_path='' as $$
declare c public.timefit_user_food_supplier_connections;r uuid;j uuid;b record;v_count integer:=0;
begin
 select * into c from public.timefit_user_food_supplier_connections where id=p_connection and organization_id=p_org for update;
 if not found then raise exception 'NOT_FOUND';end if;
 if c.status<>'active' or c.credential_ref='' then raise exception 'SUPPLIER_SETUP_REQUIRED';end if;
 if p_days not between 1 and 30 then raise exception 'INVALID_INPUT';end if;
 if not exists(select 1 from public.timefit_user_food_supplier_connection_sites where connection_id=c.id and organization_id=p_org and status='active') then raise exception 'SUPPLIER_SETUP_REQUIRED';end if;
 select id into r from public.timefit_user_food_supplier_sync_runs where organization_id=p_org and idempotency_key=p_key;
 if r is not null then return jsonb_build_object('id',r,'status','queued','replayed',true);end if;
 insert into public.timefit_user_food_supplier_sync_runs(organization_id,connection_id,idempotency_key,status) values(p_org,c.id,p_key,'queued') returning id into r;
 for b in select s.id from public.timefit_user_food_supplier_connection_sites s where s.connection_id=c.id and s.organization_id=p_org and s.status='active' order by s.id loop
   insert into public.timefit_user_food_jobs(organization_id,job_kind,dedupe_key,payload)
     values(p_org,'sync_supplier',r::text||':'||b.id::text,jsonb_build_object('runId',r,'connectionId',c.id,'siteBindingId',b.id,'lookbackDays',p_days)) returning id into j;
   v_count:=v_count+1;
 end loop;
 return jsonb_build_object('id',r,'status','queued','jobCount',v_count);
end $$;

create function timefit_food_private.proc_command(p_org uuid,p_action text,p_data jsonb,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_hash text;prior public.timefit_user_food_admin_commands;v_result jsonb;h public.timefit_user_food_receipt_inspections;c public.timefit_user_food_supplier_connections;sc public.timefit_user_food_supplier_sync_schedules;v_time time;v_due timestamptz;
begin
 perform timefit_food_private.admin_assert(p_org);
 if p_request is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>150000 then raise exception 'INVALID_INPUT';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||p_org::text,0));
 v_hash:=encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object('action',p_action,'payload',p_data)::text,'UTF8')),'hex');
 select * into prior from public.timefit_user_food_admin_commands where id=p_request;
 if found then
   if prior.organization_id<>p_org or prior.actor_user_id<>auth.uid() or prior.action<>p_action or prior.request_sha256<>v_hash then raise exception 'IDEMPOTENCY_INPUT_CONFLICT';end if;
   return prior.result||jsonb_build_object('replayed',true);
 end if;
 if p_action='inspection.save' then v_result:=timefit_food_private.proc_inspection_save(p_org,p_data);
 elsif p_action='inspection.confirm' then v_result:=timefit_food_private.proc_inspection_confirm(p_org,p_data,p_request,v_hash);
 elsif p_action='inspection.void' then
   if p_data-array['inspectionId','expectedRevision']<>'{}' then raise exception 'INVALID_INPUT';end if;
   select * into h from public.timefit_user_food_receipt_inspections where id=(p_data->>'inspectionId')::uuid and organization_id=p_org for update;
   if not found then raise exception 'NOT_FOUND';end if;
   perform timefit_food_private.admin_revision(p_data->'expectedRevision',h.revision);
   if exists(select 1 from public.timefit_user_food_receipts where inspection_id=h.id and organization_id=p_org) then raise exception 'CONFIRMED_IMMUTABLE';end if;
   update public.timefit_user_food_receipt_inspections set status='voided',revision=revision+1,updated_at=clock_timestamp() where id=h.id returning * into h;
   v_result:=jsonb_build_object('id',h.id,'revision',h.revision::text,'status',h.status);
 elsif p_action='price.confirm' then v_result:=timefit_food_private.proc_price_confirm(p_org,p_data,p_request);
 elsif p_action='sync.enqueue' then
   if p_data-array['connectionId','lookbackDays']<>'{}' then raise exception 'INVALID_INPUT';end if;
   v_result:=timefit_food_private.proc_enqueue(p_org,(p_data->>'connectionId')::uuid,p_request::text,coalesce((p_data->>'lookbackDays')::integer,7));
 elsif p_action='schedule.save' then
   if p_data-array['connectionId','expectedRevision','enabled','localRunTime','lookbackDays']<>'{}' or jsonb_typeof(p_data->'enabled') is distinct from 'boolean'
     or (p_data->>'localRunTime')!~'^[0-2][0-9]:[0-5][0-9]$' or (p_data->>'lookbackDays')::integer not in (3,7,14) then raise exception 'INVALID_INPUT';end if;
   select * into c from public.timefit_user_food_supplier_connections where id=(p_data->>'connectionId')::uuid and organization_id=p_org for update;
   if not found then raise exception 'NOT_FOUND';end if;
   if (p_data->>'enabled')::boolean and (c.status<>'active' or not exists(select 1 from public.timefit_user_food_supplier_connection_sites where connection_id=c.id and organization_id=p_org and status='active')) then raise exception 'SUPPLIER_SETUP_REQUIRED';end if;
   select * into sc from public.timefit_user_food_supplier_sync_schedules where connection_id=c.id and organization_id=p_org for update;
   perform timefit_food_private.admin_revision(p_data->'expectedRevision',coalesce(sc.revision,0));
   v_time:=(p_data->>'localRunTime')::time;
   v_due:=(((clock_timestamp() at time zone 'Asia/Seoul')::date+v_time) at time zone 'Asia/Seoul');
   if v_due<=clock_timestamp() then v_due:=v_due+interval '1 day';end if;
   insert into public.timefit_user_food_supplier_sync_schedules(organization_id,connection_id,enabled,local_run_time,lookback_days,next_due_at,updated_by,revision)
     values(p_org,c.id,(p_data->>'enabled')::boolean,v_time,(p_data->>'lookbackDays')::integer,v_due,auth.uid(),1)
     on conflict(organization_id,connection_id) do update set enabled=excluded.enabled,local_run_time=excluded.local_run_time,lookback_days=excluded.lookback_days,next_due_at=excluded.next_due_at,revision=timefit_user_food_supplier_sync_schedules.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() returning * into sc;
   v_result:=jsonb_build_object('id',sc.id,'revision',sc.revision::text,'enabled',sc.enabled,'nextDueAt',sc.next_due_at);
 else raise exception 'COMMAND_UNSUPPORTED';end if;
 v_result:=v_result||jsonb_build_object('organizationId',p_org,'action',p_action,'replayed',false);
 insert into public.timefit_user_food_admin_commands(id,organization_id,actor_user_id,action,request_sha256,result) values(p_request,p_org,auth.uid(),p_action,v_hash,v_result);
 insert into public.timefit_user_food_audit_events(organization_id,actor_kind,actor_user_id,action,subject_type,subject_id,request_id,safe_details)
 values(p_org,'user',auth.uid(),p_action,'procurement',nullif(v_result->>'id','')::uuid,p_request::text,jsonb_build_object('requestHash',v_hash));
 return v_result;
end $$;
create function public.timefit_food_procurement_command(p_organization_id uuid,p_action text,p_payload jsonb,p_request_id uuid) returns jsonb
language sql security invoker set search_path='' as $$ select timefit_food_private.proc_command(p_organization_id,p_action,p_payload,p_request_id) $$;

-- Worker boundary: no impersonation of an administrator and no receipt/price posting.
-- A successful source adapter must stage a bounded, normalized document batch.
create function timefit_food_private.proc_worker(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j public.timefit_user_food_jobs;c public.timefit_user_food_supplier_connections;b public.timefit_user_food_supplier_connection_sites;
 sc record;doc jsonb;ln jsonb;v_source uuid;v_hash text;v_status text;v_code text;v_n integer:=0;v_run uuid;v_org uuid;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'SCOPE_FORBIDDEN';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>500000 then raise exception 'INVALID_INPUT';end if;
 if p_action='tick' then
   update public.timefit_user_food_jobs set status='dead',error_code='SUPPLIER_UNAVAILABLE',lease_owner=null,lease_token=null,lease_until=null where job_kind='sync_supplier' and status='running' and lease_until<clock_timestamp() and attempts>=5;
   update public.timefit_user_food_supplier_sync_runs r set status=case when exists(select 1 from public.timefit_user_food_jobs j where j.organization_id=r.organization_id and j.payload->>'runId'=r.id::text and j.status='succeeded') then 'partial' else 'failed' end,completed_at=clock_timestamp(),error_code='SUPPLIER_UNAVAILABLE' where r.status in ('queued','running') and exists(select 1 from public.timefit_user_food_jobs j where j.organization_id=r.organization_id and j.payload->>'runId'=r.id::text and j.status='dead') and not exists(select 1 from public.timefit_user_food_jobs j where j.organization_id=r.organization_id and j.payload->>'runId'=r.id::text and j.status in ('queued','running','retry'));
   for sc in select s.* from public.timefit_user_food_supplier_sync_schedules s join public.timefit_user_food_supplier_connections x on (x.id,x.organization_id)=(s.connection_id,s.organization_id)
     where s.enabled and s.next_due_at<=clock_timestamp() and x.status='active' order by s.next_due_at limit 20 for update of s skip locked loop
     perform timefit_food_private.proc_enqueue(sc.organization_id,sc.connection_id,'daily:'||sc.id::text||':'||(sc.next_due_at at time zone 'Asia/Seoul')::date::text,sc.lookback_days);
     update public.timefit_user_food_supplier_sync_schedules set next_due_at=(((clock_timestamp() at time zone 'Asia/Seoul')::date+1+sc.local_run_time) at time zone 'Asia/Seoul') where id=sc.id;v_n:=v_n+1;
   end loop;return jsonb_build_object('queuedSchedules',v_n);
 elsif p_action='claim' then
   select * into j from public.timefit_user_food_jobs where job_kind='sync_supplier' and attempts<5 and
     ((status in ('queued','retry') and available_at<=clock_timestamp()) or (status='running' and lease_until<clock_timestamp())) order by available_at,id limit 1 for update skip locked;
   if not found then return jsonb_build_object('job',null);end if;
   select * into c from public.timefit_user_food_supplier_connections where id=(j.payload->>'connectionId')::uuid and organization_id=j.organization_id;
   select * into b from public.timefit_user_food_supplier_connection_sites where id=(j.payload->>'siteBindingId')::uuid and organization_id=j.organization_id;
   update public.timefit_user_food_jobs set status='running',attempts=attempts+1,lease_owner='costing-supplier-worker',lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '4 minutes' where id=j.id returning * into j;
   update public.timefit_user_food_supplier_sync_runs set status='running',started_at=coalesce(started_at,clock_timestamp()) where id=(j.payload->>'runId')::uuid and organization_id=j.organization_id;
   return jsonb_build_object('job',jsonb_build_object('id',j.id,'organizationId',j.organization_id,'leaseToken',j.lease_token,'provider',c.provider,'credentialRef',c.credential_ref,
      'accountKey',c.provider_account_key,'externalSiteKey',b.external_site_key,'supplierId',c.supplier_id,'locationId',b.location_id,'lookbackDays',j.payload->'lookbackDays','connectionActive',c.status='active' and b.status='active'));
 elsif p_action in ('complete','fail') then
   select * into j from public.timefit_user_food_jobs where id=(p_data->>'jobId')::uuid for update;
   if not found or j.job_kind<>'sync_supplier' or j.status<>'running' or j.lease_token is distinct from (p_data->>'leaseToken')::uuid or j.lease_until<clock_timestamp() then raise exception 'LEASE_CONFLICT';end if;
   v_org:=j.organization_id;v_run:=(j.payload->>'runId')::uuid;
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
   select * into c from public.timefit_user_food_supplier_connections where id=(j.payload->>'connectionId')::uuid and organization_id=v_org;
   select * into b from public.timefit_user_food_supplier_connection_sites where id=(j.payload->>'siteBindingId')::uuid and organization_id=v_org;
   if p_action='complete' then
     if c.status<>'active' or b.status<>'active' then raise exception 'SUPPLIER_SETUP_REQUIRED';end if;
     if jsonb_typeof(p_data->'documents') is distinct from 'array' or jsonb_array_length(p_data->'documents')>31 then raise exception 'INVALID_INPUT';end if;
     for doc in select value from jsonb_array_elements(p_data->'documents') loop
       if doc-array['externalKey','documentDate','sourceKind','lines']<>'{}' or doc->>'sourceKind' not in ('supplier_order','supplier_delivery','invoice') or not doc->>'sourceKind'=any(c.allowed_scopes)
         or length(doc->>'externalKey') not between 1 and 200 or (doc->>'documentDate')::date>(clock_timestamp() at time zone 'Asia/Seoul')::date
         or (doc->>'documentDate')::date<(clock_timestamp() at time zone 'Asia/Seoul')::date-(j.payload->>'lookbackDays')::integer
         or jsonb_typeof(doc->'lines') is distinct from 'array' or jsonb_array_length(doc->'lines') not between 1 and 100
         or (select count(distinct x->>'lineKey') from jsonb_array_elements(doc->'lines') x)<>jsonb_array_length(doc->'lines') then raise exception 'INVALID_INPUT';end if;
       v_hash:=encode(pg_catalog.sha256(pg_catalog.convert_to(doc::text,'UTF8')),'hex');
       select id into v_source from public.timefit_user_food_procurement_sources where organization_id=v_org and provider=c.provider and account_scope=c.provider_account_key||':'||b.external_site_key and external_key=doc->>'externalKey' and external_revision=v_hash;
       if v_source is null then
         insert into public.timefit_user_food_procurement_sources(organization_id,connection_id,sync_run_id,source_kind,provider,account_scope,external_key,external_revision,content_sha256,occurred_at,status)
         values(v_org,c.id,v_run,doc->>'sourceKind',c.provider,c.provider_account_key||':'||b.external_site_key,doc->>'externalKey',v_hash,v_hash,((doc->>'documentDate')::date+time '00:00') at time zone 'Asia/Seoul','review_required') returning id into v_source;
         for ln in select value from jsonb_array_elements(doc->'lines') loop
           if ln-array['lineKey','productCode','name','quantity','unit','packText','netAmount','vatAmount']<>'{}' or length(ln->>'lineKey') not between 1 and 200 or length(ln->>'name') not between 1 and 200 then raise exception 'INVALID_INPUT';end if;
           perform timefit_food_private.proc_quantity(ln->'quantity');
           if jsonb_typeof(ln->'netAmount') is distinct from 'string' or (ln->>'netAmount')!~'^[0-9]+(\.[0-9]{1,4})?$' or jsonb_typeof(ln->'vatAmount') is distinct from 'string' or (ln->>'vatAmount')!~'^[0-9]+(\.[0-9]{1,4})?$' then raise exception 'INVALID_INPUT';end if;
           insert into public.timefit_user_food_procurement_source_lines(organization_id,source_id,line_key,name_raw,quantity_raw,unit_raw,normalized_candidate)
           values(v_org,v_source,ln->>'lineKey',ln->>'name',ln->>'quantity',ln->>'unit',jsonb_build_object('schemaVersion','procurement-v1','supplierId',c.supplier_id,'locationId',b.location_id,'date',doc->>'documentDate','identityLevel','document','line',ln));
         end loop;
         perform timefit_food_private.proc_register_source(v_source);v_n:=v_n+1;
       end if;
     end loop;
     v_status:='succeeded';v_code:=null;
   else
     v_code:=p_data->>'errorCode';if v_code not in ('SUPPLIER_SETUP_REQUIRED','SUPPLIER_UNAVAILABLE','SUPPLIER_RESPONSE_INVALID','RATE_LIMITED') then raise exception 'INVALID_INPUT';end if;
     v_status:=case when v_code='SUPPLIER_SETUP_REQUIRED' or j.attempts>=5 then 'dead' else 'retry' end;
   end if;
   update public.timefit_user_food_jobs set status=v_status,error_code=v_code,available_at=clock_timestamp()+make_interval(secs=>least(3600,60*(2^least(j.attempts,5))::integer)),lease_until=null,lease_token=null,lease_owner=null where id=j.id;
   if not exists(select 1 from public.timefit_user_food_jobs where organization_id=v_org and payload->>'runId'=v_run::text and status in ('queued','retry','running')) then
     update public.timefit_user_food_supplier_sync_runs set status=case when not exists(select 1 from public.timefit_user_food_jobs where organization_id=v_org and payload->>'runId'=v_run::text and status<>'succeeded') then 'succeeded' when exists(select 1 from public.timefit_user_food_jobs where organization_id=v_org and payload->>'runId'=v_run::text and status='succeeded') then 'partial' else 'failed' end,
       completed_at=clock_timestamp(),error_code=v_code,counts=jsonb_build_object('jobs',(select count(*) from public.timefit_user_food_jobs where organization_id=v_org and payload->>'runId'=v_run::text)) where id=v_run and organization_id=v_org;
     if (select status from public.timefit_user_food_supplier_sync_runs where id=v_run)='succeeded' then update public.timefit_user_food_supplier_connections set last_success_at=clock_timestamp() where id=c.id;end if;
   end if;
   return jsonb_build_object('id',j.id,'status',v_status,'insertedDocuments',v_n);
 end if;raise exception 'COMMAND_UNSUPPORTED';
end $$;
create function public.timefit_food_supplier_worker(p_action text,p_payload jsonb) returns jsonb language sql security invoker set search_path='' as $$ select timefit_food_private.proc_worker(p_action,p_payload) $$;


insert into public.timefit_user_food_price_event_contexts(event_id,organization_id,location_id,supplier_id,document_id,source_line_id,effective_business_date,comparison_key)
 select e.id,e.organization_id,d.location_id,d.supplier_id,h.id,l.primary_source_line_id,d.document_date,
 l.item_id::text||':'||l.base_unit_snapshot||':'||e.currency||':'||p.tax_basis||':'||p.freight_method
 from public.timefit_user_food_price_events e join public.timefit_user_food_purchase_lines l on (l.id,l.organization_id)=(e.purchase_line_id,e.organization_id)
 join public.timefit_user_food_purchase_documents d on (d.id,d.organization_id)=(l.purchase_document_id,l.organization_id)
 join public.timefit_user_food_cost_policies p on (p.id,p.organization_id)=(e.policy_id,e.organization_id)
 left join public.timefit_user_food_procurement_documents h on (h.current_source_id,h.organization_id)=(d.procurement_source_id,d.organization_id)
 where d.location_id is not null and e.event_kind<>'reversal' on conflict(event_id) do nothing;


-- Manual item prices only inspect shared observations, never reverse a location price.
do $$ declare body text;begin
 body:=pg_get_functiondef('timefit_food_private.admin_item(uuid,jsonb)'::regprocedure);
 if position('where item_id=v_id and organization_id=p_org order by effective_at desc,confirmed_at desc,id desc limit 1' in body)=0 then raise exception 'ADMIN_PRICE_GUARD_BASELINE_CHANGED';end if;
 body:=replace(body,'where item_id=v_id and organization_id=p_org order by effective_at desc,confirmed_at desc,id desc limit 1',
 'where item_id=v_id and organization_id=p_org and not exists(select 1 from public.timefit_user_food_price_event_contexts ctx where ctx.event_id=timefit_user_food_price_events.id) order by effective_at desc,confirmed_at desc,id desc limit 1');
 execute body;
end $$;

-- Composite identity and immutable price provenance are enforced independently of APIs.
do $$ declare t text;begin
 foreach t in array array['supplier_connection_sites','supplier_sync_schedules','supplier_sync_partitions','procurement_documents','procurement_document_links','procurement_line_links','receipt_inspections','receipt_inspection_lines','price_event_contexts'] loop
   execute format('create trigger food_proc_tenant before update on public.timefit_user_food_%I for each row execute function timefit_food_private.tenant_identity_guard()',t);
 end loop;end $$;
create trigger food_price_context_immutable before update or delete on public.timefit_user_food_price_event_contexts for each row execute function timefit_food_private.immutable_row();
create index food_inspection_document on public.timefit_user_food_receipt_inspections(organization_id,document_id,updated_at desc);
create index food_inspection_source_line on public.timefit_user_food_receipt_inspection_lines(organization_id,source_line_id);
create index food_receipt_inspection_fk on public.timefit_user_food_receipts(organization_id,inspection_id);

-- Revoke every new helper, including the renamed legacy implementation.
do $$ declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='timefit_food_private' and (p.proname like 'proc_%' or p.proname='admin_workspace_before_procurement') loop
   execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
 end loop;end $$;
revoke all on function timefit_food_private.admin_workspace(uuid) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.admin_workspace(uuid) to authenticated;
revoke all on function public.timefit_food_admin_workspace_at_location(uuid,uuid), public.timefit_food_procurement_read(uuid,text,jsonb), public.timefit_food_procurement_command(uuid,text,jsonb,uuid), public.timefit_food_supplier_worker(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.proc_admin_workspace(uuid,uuid),timefit_food_private.proc_read(uuid,text,jsonb),timefit_food_private.proc_command(uuid,text,jsonb,uuid) to authenticated;
grant execute on function public.timefit_food_admin_workspace_at_location(uuid,uuid),public.timefit_food_procurement_read(uuid,text,jsonb),public.timefit_food_procurement_command(uuid,text,jsonb,uuid) to authenticated;
grant execute on function timefit_food_private.proc_worker(text,jsonb),public.timefit_food_supplier_worker(text,jsonb) to service_role;
commit;
