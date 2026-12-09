-- Administrator-owned catalog and stock commands. Facts remain append-only.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

create table public.timefit_user_food_menu_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  name text not null check(length(btrim(name)) between 1 and 100),
  sort_order integer not null default 0 check(sort_order between 0 and 100000),
  status text not null default 'active' check(status in ('active','archived')),
  source_key text,
  revision bigint not null default 0 check(revision>=0),
  unique(id,organization_id),unique(organization_id,source_key)
);
create unique index food_category_active_name on public.timefit_user_food_menu_categories(organization_id,lower(btrim(name))) where status='active';
alter table public.timefit_user_food_items
  add column menu_category_id uuid,
  add column sort_order integer not null default 0 check(sort_order between 0 and 100000),
  add column data_origin text not null default 'manual' check(data_origin in ('manual','toss','sample')),
  add column source_key text,
  add column details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
  add foreign key(menu_category_id,organization_id) references public.timefit_user_food_menu_categories(id,organization_id) on delete restrict;
create index food_item_category_idx on public.timefit_user_food_items(organization_id,menu_category_id,sort_order);
create unique index food_item_source_key on public.timefit_user_food_items(organization_id,data_origin,source_key) where source_key is not null;
alter table public.timefit_user_food_suppliers add column revision bigint not null default 0,
  add column contact text not null default '',add column notes text not null default '',
  add column data_origin text not null default 'manual' check(data_origin in ('manual','sample'));
alter table public.timefit_user_food_stock_locations add column revision bigint not null default 0,
  add column data_origin text not null default 'manual' check(data_origin in ('manual','sample'));
alter table public.timefit_user_food_purchase_documents
  add column location_id uuid,
  add column source_document_id uuid,
  add column tax_basis text not null default 'unknown' check(tax_basis in ('unknown','net','gross')),
  add column notes text not null default '',
  add foreign key(location_id,organization_id) references public.timefit_user_food_stock_locations(id,organization_id) on delete restrict,
  add foreign key(source_document_id,organization_id) references public.timefit_user_finance_documents(id,organization_id) on delete restrict;
create index food_purchase_location_idx on public.timefit_user_food_purchase_documents(organization_id,location_id);
create index food_purchase_evidence_idx on public.timefit_user_food_purchase_documents(organization_id,source_document_id);
create unique index food_purchase_one_evidence on public.timefit_user_food_purchase_documents(organization_id,source_document_id) where source_document_id is not null and status<>'cancelled';
alter table public.timefit_user_food_purchase_lines add column entered_amount timefit_food_private.amount;
alter table public.timefit_user_food_stock_counts add column cancelled_at timestamptz;
create table public.timefit_user_food_admin_commands (
  id uuid primary key,
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  actor_user_id uuid not null,
  action text not null,
  request_sha256 text not null,
  result jsonb not null,
  committed_at timestamptz not null default now(),
  unique(id,organization_id)
);
create index food_admin_command_org_idx on public.timefit_user_food_admin_commands(organization_id,committed_at desc);
create trigger food_category_tenant before update on public.timefit_user_food_menu_categories for each row execute function timefit_food_private.tenant_identity_guard();
create trigger food_admin_command_immutable before update or delete on public.timefit_user_food_admin_commands for each row execute function timefit_food_private.immutable_row();
select timefit_food_private.lock_down_food_tables();

-- Exclude only the previously approved synthetic fixture. Preserve all facts,
-- quantities, labels and identifiers for audit; never turn assumptions into data.
update public.timefit_user_food_items set data_origin='sample'
where organization_id='7df7b797-2e2a-4e99-b3e4-ef88c443ff31'
  and code like 'UAT\_20261208\_%' escape '\' and name like '[TEST 20261208]%';
update public.timefit_user_food_stock_locations set data_origin='sample'
where organization_id='7df7b797-2e2a-4e99-b3e4-ef88c443ff31' and code='UAT_20261208_TOSS';
update public.timefit_user_food_suppliers set data_origin='sample'
where organization_id='7df7b797-2e2a-4e99-b3e4-ef88c443ff31' and name like '[TEST 20261208]%';

create function timefit_food_private.admin_assert(p_org uuid)
returns void language plpgsql stable set search_path='' as $$
begin
  if auth.uid() is null then raise exception using errcode='28000',message='AUTH_REQUIRED'; end if;
  if not timefit_food_private.is_organization_admin(p_org) then raise exception using errcode='42501',message='SCOPE_FORBIDDEN'; end if;
end $$;
create function timefit_food_private.admin_number(p_value jsonb,p_positive boolean default false,p_scale integer default 8)
returns numeric language plpgsql immutable set search_path='' as $$
declare s text:=p_value#>>'{}';v numeric;
begin
  if jsonb_typeof(p_value) is distinct from 'string' or s !~ ('^(0|[1-9][0-9]{0,'||(case when p_scale=4 then 15 else 11 end)||'})(\.[0-9]{1,'||p_scale||'})?$') then raise exception 'INVALID_INPUT';end if;
  v:=s::numeric;if v<0 or (p_positive and v=0) then raise exception 'INVALID_INPUT';end if;return v;
end $$;
create function timefit_food_private.admin_revision(p_expected jsonb,p_actual bigint)
returns void language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(p_expected) is distinct from 'string' or (p_expected#>>'{}')!~'^(0|[1-9][0-9]{0,18})$'
     or (p_expected#>>'{}')::numeric is distinct from p_actual::numeric then raise exception 'REVISION_CONFLICT';end if;
end $$;
create function timefit_food_private.admin_text(p_value text,p_max integer,p_required boolean default true)
returns text language plpgsql immutable set search_path='' as $$
declare s text:=btrim(coalesce(p_value,''));begin
  if length(s)>p_max or (case when p_max>=500 then regexp_replace(s,E'[\n\r\t]','','g') else s end)~'[[:cntrl:]]' or (p_required and s='') then raise exception 'INVALID_INPUT';end if;return s;
end $$;
create function timefit_food_private.admin_item(p_org uuid,p_data jsonb)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid:=nullif(p_data->>'id','')::uuid;i public.timefit_user_food_items;
  v_kind text:=p_data->>'kind';v_unit text:=p_data->>'baseUnit';v_name text;v_status text:=coalesce(p_data->>'status','active');
  v_category uuid:=nullif(p_data->>'categoryId','')::uuid;v_iv uuid;v_price public.timefit_user_food_price_events;
  v_policy uuid;v_recipe uuid;v_rv uuid;v_child uuid;v_row jsonb;v_n integer:=0;v_version integer;
  v_amount numeric;v_quantity numeric;v_yield numeric;v_density numeric;v_grams numeric;v_sale numeric;v_basis text;
begin
  v_name:=timefit_food_private.admin_text(p_data->>'name',200);
  if v_kind not in ('raw','packaging','prep','menu','set') or v_unit not in ('g','mL','ea','portion','set') or v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
  if v_kind in ('raw','packaging') and v_unit not in ('g','mL','ea') then raise exception 'INVALID_INPUT';end if;
  if v_category is not null and (v_kind not in ('menu','set') or not exists(select 1 from public.timefit_user_food_menu_categories where id=v_category and organization_id=p_org and status='active')) then raise exception 'CATEGORY_INVALID';end if;
  if v_id is null then
    v_id:=gen_random_uuid();
    insert into public.timefit_user_food_items(id,organization_id,code,name,kind,base_unit,menu_category_id,sort_order,details)
    values(v_id,p_org,'ITEM_'||replace(v_id::text,'-',''),v_name,v_kind,v_unit,v_category,
      coalesce((select max(sort_order)+1 from public.timefit_user_food_items where organization_id=p_org and kind=v_kind),0),
      jsonb_build_object('notes',timefit_food_private.admin_text(p_data->>'notes',2000,false),'priceKnown',p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb,'priceSource','administrator'));
  else
    select * into i from public.timefit_user_food_items where id=v_id and organization_id=p_org and data_origin<>'sample' for update;
    if not found then raise exception 'NOT_FOUND';end if;
    perform timefit_food_private.admin_revision(p_data->'revision',i.revision);
    if v_status='archived' and exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and item_id=v_id and quantity<>0) then raise exception 'ITEM_STOCK_REMAINS';end if;
    update public.timefit_user_food_items set name=v_name,kind=v_kind,base_unit=v_unit,status=v_status,menu_category_id=v_category,
      details=details||jsonb_build_object('notes',timefit_food_private.admin_text(p_data->>'notes',2000,false),'priceKnown',p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb,'priceSource','administrator'),revision=revision+1,updated_at=clock_timestamp()
      where id=v_id and organization_id=p_org;
  end if;
  if v_status='archived' then return v_id;end if;
  if v_kind in ('raw','packaging') then
    v_yield:=trim_scale(timefit_food_private.admin_number(coalesce(p_data->'yieldPercent','"100"'),true,8)/100);
    if v_yield<=0 or v_yield>1 or scale(v_yield)>8 then raise exception 'YIELD_INVALID';end if;
    if nullif(p_data->>'densityGPerMl','') is not null then v_density:=timefit_food_private.admin_number(p_data->'densityGPerMl',true);end if;
    if nullif(p_data->>'gramsPerEach','') is not null then v_grams:=timefit_food_private.admin_number(p_data->'gramsPerEach',true);end if;
    select coalesce(max(version),0)+1 into v_version from public.timefit_user_food_item_versions where item_id=v_id and organization_id=p_org;
    insert into public.timefit_user_food_item_versions(organization_id,item_id,version,valid_from,edible_yield,density_g_per_ml,grams_per_each)
      values(p_org,v_id,v_version,clock_timestamp(),v_yield,v_density,v_grams);
    select * into v_price from public.timefit_user_food_price_events where item_id=v_id and organization_id=p_org order by effective_at desc,confirmed_at desc,id desc limit 1;
    if p_data->'price' is not null and p_data->'price'<>'null'::jsonb then
      v_amount:=timefit_food_private.admin_number(p_data->'price'->'amount',false,4);
      v_quantity:=timefit_food_private.admin_number(p_data->'price'->'quantity',true);
      v_basis:=p_data->'price'->>'taxBasis';if v_basis not in ('net','gross') then raise exception 'PRICE_BASIS_REQUIRED';end if;
      select id into v_policy from public.timefit_user_food_cost_policies where organization_id=p_org and tax_basis=case when v_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end order by version desc limit 1;
      if v_policy is null then
        insert into public.timefit_user_food_cost_policies(organization_id,version,effective_at,tax_basis,freight_method)
        select p_org,coalesce(max(version),0)+1,clock_timestamp(),case when v_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end,'manual'
        from public.timefit_user_food_cost_policies where organization_id=p_org returning id into v_policy;
      end if;
      if v_price.id is null or (v_price.priced_cost_amount,v_price.priced_base_quantity,v_price.cost_basis->>'taxBasis') is distinct from (v_amount,v_quantity,v_basis) then
        insert into public.timefit_user_food_price_events(organization_id,item_id,policy_id,event_kind,effective_at,unit_cost_ap,priced_cost_amount,priced_base_quantity,cost_basis,reason,idempotency_key)
        values(p_org,v_id,v_policy,'price',clock_timestamp(),round(v_amount/v_quantity,10),v_amount,v_quantity,jsonb_build_object('taxBasis',v_basis,'source','administrator'),'관리자 확인 매입가',gen_random_uuid()::text);
      end if;
    elsif v_price.id is not null and v_price.event_kind<>'reversal' then
      insert into public.timefit_user_food_price_events(organization_id,item_id,policy_id,event_kind,reverses_event_id,effective_at,cost_basis,reason,idempotency_key)
      values(p_org,v_id,v_price.policy_id,'reversal',v_price.id,clock_timestamp(),'{}','관리자 매입가 미확인 전환',gen_random_uuid()::text);
    end if;
  else
    if p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb and v_kind in ('menu','set') then
      v_sale:=timefit_food_private.admin_number(p_data->'sellingPrice',false,4);
      if coalesce(p_data->>'taxType','unknown') not in ('unknown','taxable','tax_free') then raise exception 'INVALID_INPUT';end if;
      insert into public.timefit_user_food_menu_price_versions(organization_id,item_id,version,channel,effective_at,gross_price,tax_type,vat_rate)
      select p_org,v_id,coalesce(max(version),0)+1,'dine_in',clock_timestamp(),v_sale,coalesce(p_data->>'taxType','unknown'),
        case when p_data->>'taxType'='tax_free' then 0 when p_data->>'taxType'='taxable' then 0.1 else null end
      from public.timefit_user_food_menu_price_versions where organization_id=p_org and item_id=v_id and channel='dine_in';
    end if;
    if p_data ? 'recipe' then
      if jsonb_typeof(p_data->'recipe'->'lines') is distinct from 'array' or jsonb_array_length(p_data->'recipe'->'lines')>100 then raise exception 'INVALID_INPUT';end if;
      v_quantity:=timefit_food_private.admin_number(p_data->'recipe'->'outputQuantity',true);
      insert into public.timefit_user_food_recipes as r(organization_id,output_item_id) values(p_org,v_id)
        on conflict(output_item_id,organization_id) do update set revision=r.revision+1 returning id into v_recipe;
      select coalesce(max(version),0)+1 into v_version from public.timefit_user_food_recipe_versions where organization_id=p_org and recipe_id=v_recipe;
      insert into public.timefit_user_food_recipe_versions(organization_id,recipe_id,output_item_id,version,output_quantity,output_unit,stock_mode)
        values(p_org,v_recipe,v_id,v_version,v_quantity,v_unit,case when v_kind='prep' then 'tracked' else 'virtual' end) returning id into v_rv;
      for v_row in select value from jsonb_array_elements(p_data->'recipe'->'lines') loop
        v_n:=v_n+1;v_iv:=null;v_child:=null;
        select * into i from public.timefit_user_food_items where id=(v_row->>'itemId')::uuid and organization_id=p_org and status='active' and data_origin<>'sample';
        if not found or i.id=v_id then raise exception 'RECIPE_COMPONENT_INVALID';end if;
        if i.kind in ('raw','packaging') then
          select id into v_iv from public.timefit_user_food_item_versions where organization_id=p_org and item_id=i.id order by version desc limit 1;
          if v_iv is null or v_row->>'quantityBasis' not in ('AP','EP') then raise exception 'RECIPE_COMPONENT_INVALID';end if;
        elsif i.kind='prep' then
          select id into v_child from public.timefit_user_food_recipe_versions where organization_id=p_org and output_item_id=i.id and status='published' order by version desc limit 1;
          if v_child is null or v_row->>'unit'<>i.base_unit then raise exception 'RECIPE_COMPONENT_INVALID';end if;
        else raise exception 'RECIPE_COMPONENT_INVALID';end if;
        insert into public.timefit_user_food_recipe_components(organization_id,recipe_version_id,line_number,item_id,item_version_id,child_recipe_version_id,quantity,quantity_unit,quantity_basis)
        values(p_org,v_rv,v_n,i.id,v_iv,v_child,timefit_food_private.admin_number(v_row->'quantity',true),v_row->>'unit',case when v_child is null then v_row->>'quantityBasis' else 'output' end);
      end loop;
      if v_n>0 then update public.timefit_user_food_recipe_versions set status='published' where id=v_rv and organization_id=p_org;end if;
    end if;
  end if;
  return v_id;
end $$;

create function timefit_food_private.admin_take_stock(p_org uuid,p_op uuid,p_item uuid,p_location uuid,p_quantity numeric,p_condition text,p_kind text,p_at timestamptz,p_destination uuid default null)
returns void language plpgsql set search_path='' as $$
declare b record;v_remaining numeric:=p_quantity;v_take numeric;
begin
  if not exists(select 1 from public.timefit_user_food_stock_item_policies where organization_id=p_org and item_id=p_item and location_id=p_location and status='active' and opening_operation_id is not null) then raise exception 'STOCK_OPENING_REQUIRED';end if;
  for b in select balance.lot_id,greatest(balance.quantity+coalesce((select l.quantity_delta from public.timefit_user_food_stock_operation_lines l where l.operation_id=p_op and l.organization_id=p_org and l.item_id=p_item and l.location_id=p_location and l.lot_id=balance.lot_id and l.condition=p_condition),0),0) as quantity,lot.expires_at from public.timefit_user_food_stock_balances balance
    join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(balance.lot_id,balance.item_id,balance.organization_id)
    where balance.organization_id=p_org and balance.item_id=p_item and balance.location_id=p_location and balance.condition=p_condition and balance.quantity>0
      and (p_kind in ('waste','transfer') or (p_condition='available' and (lot.expires_at is null or lot.expires_at>p_at)))
    order by lot.expires_at asc nulls last,lot.received_at asc nulls last,lot.id
  loop
    v_take:=least(v_remaining,b.quantity);
    insert into public.timefit_user_food_stock_operation_lines as l(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
      values(p_org,p_op,p_item,p_location,b.lot_id,p_condition,-v_take)
      on conflict(operation_id,organization_id,item_id,location_id,lot_id,condition) do update set quantity_delta=l.quantity_delta+excluded.quantity_delta;
    if p_destination is not null then
      insert into public.timefit_user_food_stock_operation_lines as l(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
        values(p_org,p_op,p_item,p_destination,b.lot_id,p_condition,v_take)
        on conflict(operation_id,organization_id,item_id,location_id,lot_id,condition) do update set quantity_delta=l.quantity_delta+excluded.quantity_delta;
    end if;
    v_remaining:=v_remaining-v_take;exit when v_remaining=0;
  end loop;
  if v_remaining>0 then raise exception 'STOCK_INSUFFICIENT';end if;
end $$;
create function timefit_food_private.admin_stock(p_org uuid,p_action text,p_data jsonb,p_hash text,p_request uuid)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid;v_location uuid:=(p_data->>'locationId')::uuid;v_destination uuid:=nullif(p_data->>'destinationId','')::uuid;
  v_item uuid:=(p_data->>'itemId')::uuid;v_qty numeric;v_need numeric;v_lot uuid;v_batch uuid;v_at timestamptz:=clock_timestamp();
  v_kind text;v_condition text:=coalesce(p_data->>'condition','available');v_recipe public.timefit_user_food_recipe_versions;c record;v_scale numeric;
begin
  perform timefit_food_private.assert_pilot_enabled(p_org,true);
  if not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample')
    or not exists(select 1 from public.timefit_user_food_items where id=v_item and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_OR_ITEM_INVALID';end if;
  v_qty:=timefit_food_private.admin_number(p_data->'quantity',true);
  if v_condition not in ('available','held') then raise exception 'INVALID_INPUT';end if;
  if p_action='stock.produce' then
    select r.* into v_recipe from public.timefit_user_food_recipe_versions r join public.timefit_user_food_items i on (i.id,i.organization_id)=(r.output_item_id,r.organization_id)
      where r.id=(p_data->>'recipeVersionId')::uuid and r.output_item_id=v_item and r.organization_id=p_org and r.status='published' and r.stock_mode='tracked' and i.kind='prep';
    if not found then raise exception 'RECIPE_COMPONENT_INVALID';end if;
    if not exists(select 1 from public.timefit_user_food_stock_item_policies where organization_id=p_org and item_id=v_item and location_id=v_location and status='active' and opening_operation_id is not null) then raise exception 'STOCK_OPENING_REQUIRED';end if;
    if nullif(p_data->>'expiresAt','') is not null and (p_data->>'expiresAt')::timestamptz<=v_at then raise exception 'EXPIRY_INVALID';end if;
    insert into public.timefit_user_food_stock_lots(organization_id,item_id,lot_key,received_at,expires_at)
      values(p_org,v_item,'PREP_'||p_request::text,v_at,nullif(p_data->>'expiresAt','')::timestamptz) returning id into v_lot;
    insert into public.timefit_user_food_prep_batches(organization_id,recipe_version_id,output_item_id,output_lot_id,actual_output_quantity,made_at,batch_key)
      values(p_org,v_recipe.id,v_item,v_lot,v_qty,v_at,p_request::text) returning id into v_batch;
    insert into public.timefit_user_food_stock_operations(organization_id,operation_kind,effective_at,idempotency_key,request_sha256,prep_batch_id,reason,actor_kind,actor_user_id)
      values(p_org,'production',v_at,p_request::text,p_hash,v_batch,timefit_food_private.admin_text(p_data->>'reason',500),'user',auth.uid()) returning id into v_id;
    v_scale:=v_qty/v_recipe.output_quantity;
    for c in select comp.*,i.base_unit,i.status,iv.edible_yield,iv.density_g_per_ml,iv.grams_per_each
      from public.timefit_user_food_recipe_components comp join public.timefit_user_food_items i on (i.id,i.organization_id)=(comp.item_id,comp.organization_id)
      left join public.timefit_user_food_item_versions iv on (iv.id,iv.item_id,iv.organization_id)=(comp.item_version_id,comp.item_id,comp.organization_id)
      where comp.recipe_version_id=v_recipe.id and comp.organization_id=p_org order by comp.line_number
    loop
      if c.status<>'active' then raise exception 'ITEM_INVALID';end if;
      v_need:=c.quantity*v_scale;
      if c.quantity_unit<>c.base_unit then
        if c.quantity_unit='g' and c.base_unit='mL' and c.density_g_per_ml>0 then v_need:=v_need/c.density_g_per_ml;
        elsif c.quantity_unit='mL' and c.base_unit='g' and c.density_g_per_ml>0 then v_need:=v_need*c.density_g_per_ml;
        elsif c.quantity_unit='g' and c.base_unit='ea' and c.grams_per_each>0 then v_need:=v_need/c.grams_per_each;
        elsif c.quantity_unit='ea' and c.base_unit='g' and c.grams_per_each>0 then v_need:=v_need*c.grams_per_each;
        else raise exception 'UNIT_CONVERSION_MISSING';end if;
      end if;
      if c.quantity_basis='EP' then v_need:=v_need/c.edible_yield;end if;
      -- Conservative ledger precision; costing retains rational quantities.
      v_need:=ceil(v_need*100000000)/100000000;
      perform timefit_food_private.admin_take_stock(p_org,v_id,c.item_id,v_location,v_need,'available','production',v_at);
    end loop;
    insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
      values(p_org,v_id,v_item,v_location,v_lot,'available',v_qty);
    insert into public.timefit_user_food_stock_source_bindings(organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
      values(p_org,'prep_batch',v_batch::text,'1','produce',v_id,p_hash);
  else
    v_kind:=case p_action when 'stock.waste' then 'waste' when 'stock.consume' then 'consume' when 'stock.transfer' then 'transfer' end;
    if v_kind is null then raise exception 'INVALID_INPUT';end if;
    if v_kind='consume' and v_condition<>'available' then raise exception 'STOCK_UNUSABLE_LOT';end if;
    if v_kind='transfer' then
      if v_destination is null or v_destination=v_location or not exists(select 1 from public.timefit_user_food_stock_locations where id=v_destination and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
      if not exists(select 1 from public.timefit_user_food_stock_item_policies where organization_id=p_org and item_id=v_item and location_id=v_destination and status='active' and opening_operation_id is not null) then raise exception 'STOCK_OPENING_REQUIRED';end if;
    else v_destination:=null;end if;
    insert into public.timefit_user_food_stock_operations(organization_id,operation_kind,effective_at,idempotency_key,request_sha256,reason,actor_kind,actor_user_id)
      values(p_org,v_kind,v_at,p_request::text,p_hash,timefit_food_private.admin_text(p_data->>'reason',500),'user',auth.uid()) returning id into v_id;
    perform timefit_food_private.admin_take_stock(p_org,v_id,v_item,v_location,v_qty,v_condition,v_kind,v_at,v_destination);
  end if;
  perform timefit_food_private.post_stock_operation(v_id,p_hash);return v_id;
end $$;

create function timefit_food_private.admin_import_toss(p_org uuid)
returns jsonb language plpgsql set search_path='' as $$
declare x record;v_category uuid;v_id uuid;v_added integer:=0;v_skipped integer:=0;v_key text;v_price numeric;
begin
  -- Product fields only. No customer/orderer/payment/contact JSON is copied.
  for x in with source as (
    select btrim(li.value->'item'->>'title') as name,coalesce(nullif(btrim(li.value->'item'->'category'->>'title'),''),'미분류') as category,
      li.value->'itemPrice'->>'priceValue' as price,li.value->'item'->>'code' as source_code,
      o.completed_at,o.ordered_at,o.order_id,li.ordinality
    from public.tossplace_orders o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.raw_order->'lineItems')='array' then o.raw_order->'lineItems' else '[]'::jsonb end) with ordinality li(value,ordinality)
    where o.organization_id=p_org and o.state='COMPLETED'
  ) select distinct on (category,name) * from source where length(name) between 1 and 200 and length(category)<=100 order by category,name,completed_at desc nulls last,ordered_at desc,order_id desc,ordinality
  loop
    v_key:=md5(jsonb_build_array(x.category,x.name)::text);
    if exists(select 1 from public.timefit_user_food_items where organization_id=p_org and data_origin='toss' and source_key=v_key) then v_skipped:=v_skipped+1;continue;end if;
    if x.category='미분류' then v_category:=null;else
      select id into v_category from public.timefit_user_food_menu_categories where organization_id=p_org and source_key='TOSS_'||md5(x.category);
      if v_category is null then select id into v_category from public.timefit_user_food_menu_categories where organization_id=p_org and lower(btrim(name))=lower(x.category) and status='active';end if;
      if v_category is null then
        insert into public.timefit_user_food_menu_categories(organization_id,name,sort_order,source_key)
          select p_org,x.category,coalesce(max(sort_order),-1)+1,'TOSS_'||md5(x.category) from public.timefit_user_food_menu_categories where organization_id=p_org returning id into v_category;
      end if;
    end if;
    v_price:=null;
    if x.price~'^(0|[1-9][0-9]{0,15})(\.[0-9]{1,4})?$' then v_price:=x.price::numeric;end if;
    insert into public.timefit_user_food_items(organization_id,code,name,kind,base_unit,menu_category_id,data_origin,source_key,details,sort_order)
      select p_org,'TOSS_'||v_key,x.name,'menu','portion',v_category,'toss',v_key,
        jsonb_build_object('priceKnown',v_price is not null,'priceSource','last_imported_order','sourceCategory',x.category,'sourceMenuCode',x.source_code,'sourceObservedAt',coalesce(x.completed_at,x.ordered_at),'notes',''),
        coalesce(max(sort_order),-1)+1 from public.timefit_user_food_items where organization_id=p_org returning id into v_id;
    if v_price is not null then
      insert into public.timefit_user_food_menu_price_versions(organization_id,item_id,version,channel,effective_at,gross_price,tax_type)
        values(p_org,v_id,1,'dine_in',coalesce(x.completed_at,x.ordered_at,clock_timestamp()),v_price,'unknown');
    end if;
    v_added:=v_added+1;
  end loop;
  return jsonb_build_object('added',v_added,'skipped',v_skipped);
end $$;

create function timefit_food_private.admin_command(p_org uuid,p_action text,p_data jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_hash text;v_prior public.timefit_user_food_admin_commands;v_result jsonb;v_id uuid:=nullif(p_data->>'id','')::uuid;
  v_status text;v_name text;v_revision bigint;v_row jsonb;v_n integer:=0;v_category uuid;v_item uuid;v_qty numeric;v_subject text:='catalog';
begin
  perform timefit_food_private.admin_assert(p_org);
  if p_request is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>150000 then raise exception 'INVALID_INPUT';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||p_org::text,0));
  v_hash:=encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object('action',p_action,'payload',p_data)::text,'UTF8')),'hex');
  select * into v_prior from public.timefit_user_food_admin_commands where id=p_request;
  if found then
    if v_prior.organization_id<>p_org or v_prior.actor_user_id<>auth.uid() or v_prior.action<>p_action or v_prior.request_sha256<>v_hash then raise exception 'IDEMPOTENCY_INPUT_CONFLICT';end if;
    return v_prior.result||jsonb_build_object('replayed',true);
  end if;
  if p_action='settings.activate' then
    insert into public.timefit_user_food_module_settings(organization_id,pilot_approved,stock_write_enabled,updated_by)
      values(p_org,true,true,auth.uid()) on conflict(organization_id) do update set pilot_approved=true,stock_write_enabled=true,updated_by=auth.uid();
    v_id:=p_org;v_subject:='settings';
  elsif p_action='toss.import' then
    v_result:=timefit_food_private.admin_import_toss(p_org);v_subject:='menu_import';
  elsif p_action='item.save' then
    v_id:=timefit_food_private.admin_item(p_org,p_data);v_subject:='item';
  elsif p_action='item.archive' then
    select revision into v_revision from public.timefit_user_food_items where id=v_id and organization_id=p_org and data_origin<>'sample' for update;
    if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
    v_status:=p_data->>'status';if v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
    if v_status='archived' and exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and item_id=v_id and quantity<>0) then raise exception 'ITEM_STOCK_REMAINS';end if;
    update public.timefit_user_food_items set status=v_status,revision=revision+1,updated_at=clock_timestamp() where id=v_id and organization_id=p_org;v_subject:='item';
  elsif p_action='item.move' then
    v_category:=nullif(p_data->>'categoryId','')::uuid;
    if v_category is not null and not exists(select 1 from public.timefit_user_food_menu_categories where id=v_category and organization_id=p_org and status='active') then raise exception 'CATEGORY_INVALID';end if;
    select revision into v_revision from public.timefit_user_food_items where id=v_id and organization_id=p_org and kind in ('menu','set') and data_origin<>'sample' for update;
    if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
    update public.timefit_user_food_items set menu_category_id=v_category,revision=revision+1,updated_at=clock_timestamp() where id=v_id and organization_id=p_org;v_subject:='item';
  elsif p_action='category.save' then
    v_name:=timefit_food_private.admin_text(p_data->>'name',100);v_status:=coalesce(p_data->>'status','active');
    if v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
    if v_id is null then
      insert into public.timefit_user_food_menu_categories(organization_id,name,sort_order)
        select p_org,v_name,coalesce(max(sort_order),-1)+1 from public.timefit_user_food_menu_categories where organization_id=p_org returning id into v_id;
    else
      select revision into v_revision from public.timefit_user_food_menu_categories where id=v_id and organization_id=p_org for update;
      if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
      update public.timefit_user_food_menu_categories set name=v_name,status=v_status,revision=revision+1 where id=v_id and organization_id=p_org;
      if v_status='archived' then update public.timefit_user_food_items set menu_category_id=null,revision=revision+1,updated_at=clock_timestamp() where organization_id=p_org and menu_category_id=v_id;end if;
    end if;v_subject:='category';
  elsif p_action in ('category.reorder','item.reorder') then
    if jsonb_typeof(p_data->'rows') is distinct from 'array' or jsonb_array_length(p_data->'rows') not between 1 and 500 then raise exception 'INVALID_INPUT';end if;
    if (select count(distinct e->>'id') from jsonb_array_elements(p_data->'rows') e)<>jsonb_array_length(p_data->'rows') then raise exception 'INVALID_INPUT';end if;
    for v_row in select value from jsonb_array_elements(p_data->'rows') loop
      v_item:=(v_row->>'id')::uuid;
      if p_action='category.reorder' then
        select revision into v_revision from public.timefit_user_food_menu_categories where id=v_item and organization_id=p_org and status='active' for update;
      else select revision into v_revision from public.timefit_user_food_items where id=v_item and organization_id=p_org and kind in ('menu','set') and status='active' and data_origin<>'sample' for update;end if;
      if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(v_row->'revision',v_revision);
      if p_action='category.reorder' then update public.timefit_user_food_menu_categories set sort_order=v_n,revision=revision+1 where id=v_item and organization_id=p_org;
      else update public.timefit_user_food_items set sort_order=v_n,revision=revision+1,updated_at=clock_timestamp() where id=v_item and organization_id=p_org;end if;
      v_n:=v_n+1;
    end loop;v_subject:='order';
  elsif p_action='supplier.save' then
    v_name:=timefit_food_private.admin_text(p_data->>'name',200);v_status:=coalesce(p_data->>'status','active');if v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
    if v_id is null then
      insert into public.timefit_user_food_suppliers(organization_id,name,business_number,contact,notes) values(p_org,v_name,nullif(timefit_food_private.admin_text(p_data->>'businessNumber',20,false),''),timefit_food_private.admin_text(p_data->>'contact',200,false),timefit_food_private.admin_text(p_data->>'notes',1000,false)) returning id into v_id;
    else
      select revision into v_revision from public.timefit_user_food_suppliers where id=v_id and organization_id=p_org and data_origin<>'sample' for update;
      if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
      update public.timefit_user_food_suppliers set name=v_name,business_number=nullif(timefit_food_private.admin_text(p_data->>'businessNumber',20,false),''),contact=timefit_food_private.admin_text(p_data->>'contact',200,false),notes=timefit_food_private.admin_text(p_data->>'notes',1000,false),status=v_status,revision=revision+1 where id=v_id and organization_id=p_org;
    end if;v_subject:='supplier';
  elsif p_action='location.save' then
    v_name:=timefit_food_private.admin_text(p_data->>'name',200);v_status:=coalesce(p_data->>'status','active');if v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
    if v_id is null then
      v_id:=gen_random_uuid();insert into public.timefit_user_food_stock_locations(id,organization_id,code,name) values(v_id,p_org,'LOC_'||replace(v_id::text,'-',''),v_name);
    else
      select revision into v_revision from public.timefit_user_food_stock_locations where id=v_id and organization_id=p_org and data_origin<>'sample' for update;
      if not found then raise exception 'NOT_FOUND';end if;perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
      if v_status='archived' and exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and location_id=v_id and quantity<>0) then raise exception 'LOCATION_STOCK_REMAINS';end if;
      update public.timefit_user_food_stock_locations set name=v_name,status=v_status,revision=revision+1 where id=v_id and organization_id=p_org;
    end if;v_subject:='location';
  elsif p_action='policy.save' then
    v_item:=(p_data->>'itemId')::uuid;v_category:=(p_data->>'locationId')::uuid;
    if not exists(select 1 from public.timefit_user_food_items where id=v_item and organization_id=p_org and kind in ('raw','packaging','prep') and status='active' and data_origin<>'sample')
      or not exists(select 1 from public.timefit_user_food_stock_locations where id=v_category and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_OR_ITEM_INVALID';end if;
    select id,revision into v_id,v_revision from public.timefit_user_food_stock_item_policies where item_id=v_item and location_id=v_category and organization_id=p_org for update;
    v_qty:=timefit_food_private.admin_number(p_data->'safetyQuantity',false);
    v_status:=coalesce(p_data->>'status','active');if v_status not in ('active','paused') then raise exception 'INVALID_INPUT';end if;
    if v_id is null then
      if p_data->>'revision' is not null then raise exception 'REVISION_CONFLICT';end if;
      insert into public.timefit_user_food_stock_item_policies(organization_id,item_id,location_id,tracked_from,safety_quantity,status) values(p_org,v_item,v_category,clock_timestamp(),v_qty,v_status) returning id into v_id;
    else
      perform timefit_food_private.admin_revision(p_data->'revision',v_revision);
      update public.timefit_user_food_stock_item_policies set safety_quantity=v_qty,status=v_status,revision=revision+1 where id=v_id and organization_id=p_org;
    end if;v_subject:='stock_policy';
  elsif p_action in ('purchase.save','purchase.confirm','purchase.cancel','purchase.receive') then
    v_id:=timefit_food_private.admin_purchase(p_org,p_action,p_data,v_hash,p_request);v_subject:='purchase';
  elsif p_action in ('count.save','count.apply','count.cancel') then
    v_id:=timefit_food_private.admin_count(p_org,p_action,p_data,v_hash,p_request);v_subject:='stock_count';
  elsif p_action in ('stock.waste','stock.consume','stock.transfer','stock.produce') then
    v_id:=timefit_food_private.admin_stock(p_org,p_action,p_data,v_hash,p_request);v_subject:='stock_operation';
  else raise exception 'COMMAND_UNSUPPORTED';end if;
  v_result:=coalesce(v_result,'{}'::jsonb)||jsonb_build_object('organizationId',p_org,'id',v_id,'action',p_action,'replayed',false);
  insert into public.timefit_user_food_audit_events(organization_id,actor_kind,actor_user_id,action,subject_type,subject_id,request_id,safe_details)
    values(p_org,'user',auth.uid(),p_action,v_subject,v_id,p_request::text,jsonb_build_object('requestId',p_request));
  insert into public.timefit_user_food_admin_commands(id,organization_id,actor_user_id,action,request_sha256,result) values(p_request,p_org,auth.uid(),p_action,v_hash,v_result);
  return v_result;
end $$;

create function public.timefit_food_admin_command(p_organization_id uuid,p_action text,p_payload jsonb,p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select timefit_food_private.admin_command(p_organization_id,p_action,p_payload,p_request_id);
$$;

create function timefit_food_private.admin_workspace(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform timefit_food_private.admin_assert(p_org);
  return jsonb_build_object('organizationId',p_org,'asOf',statement_timestamp(),
    'ledgerSequence',coalesce((select max(ledger_seq) from public.timefit_user_food_stock_operations where organization_id=p_org and status='posted'),0)::text,
    'settings',timefit_food_private.read_module_settings(p_org),
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'sortOrder',sort_order,'status',status,'revision',revision::text) order by sort_order,name,id)
      from public.timefit_user_food_menu_categories where organization_id=p_org),'[]'),
    'items',coalesce((select jsonb_agg(entry.data order by entry.sort_order,entry.name,entry.id) from (
      select i.id,i.sort_order,i.name,jsonb_build_object('id',i.id,'name',i.name,'kind',i.kind,'baseUnit',i.base_unit,'categoryId',i.menu_category_id,'sortOrder',i.sort_order,'status',i.status,'revision',i.revision::text,
        'sourceKind',i.data_origin,'notes',coalesce(i.details->>'notes',''),'priceSource',coalesce(i.details->>'priceSource','administrator'),'sourceObservedAt',i.details->>'sourceObservedAt',
        'version',(select jsonb_build_object('id',v.id,'version',v.version,'edibleYield',v.edible_yield::text,'densityGPerMl',v.density_g_per_ml::text,'gramsPerEach',v.grams_per_each::text)
          from public.timefit_user_food_item_versions v where v.organization_id=p_org and v.item_id=i.id order by version desc limit 1),
        'price',(select case when e.event_kind='reversal' or e.currency<>'KRW' then null else jsonb_build_object('id',e.id,'amount',e.priced_cost_amount::text,'quantity',e.priced_base_quantity::text,'taxBasis',case when p.tax_basis='net_recoverable' then 'net' else 'gross' end,'confirmedAt',e.confirmed_at) end
          from public.timefit_user_food_price_events e join public.timefit_user_food_cost_policies p on (p.id,p.organization_id)=(e.policy_id,e.organization_id)
          where e.organization_id=p_org and e.item_id=i.id order by e.effective_at desc,e.confirmed_at desc,e.id desc limit 1),
        'sale',(select case when coalesce((i.details->>'priceKnown')::boolean,false) and s.currency='KRW' then jsonb_build_object('id',s.id,'grossPrice',s.gross_price::text,'taxType',s.tax_type,'vatRate',s.vat_rate::text) else null end
          from public.timefit_user_food_menu_price_versions s where s.organization_id=p_org and s.item_id=i.id and s.channel='dine_in' order by version desc limit 1),
        'recipeVersionId',(select r.id from public.timefit_user_food_recipe_versions r where r.organization_id=p_org and r.output_item_id=i.id order by version desc limit 1)
      ) as data from public.timefit_user_food_items i where i.organization_id=p_org and i.data_origin<>'sample' order by i.sort_order,i.name,i.id limit 2000
    ) entry),'[]'),
    'recipeVersions',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',r.id,'itemId',r.output_item_id,'version',r.version,'status',r.status,'outputQuantity',r.output_quantity::text,'outputUnit',r.output_unit,'stockMode',r.stock_mode,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('itemId',c.item_id,'quantity',c.quantity::text,'unit',c.quantity_unit,'quantityBasis',c.quantity_basis,'childRecipeVersionId',c.child_recipe_version_id,
          'itemVersion',case when iv.id is null then null else jsonb_build_object('id',iv.id,'edibleYield',iv.edible_yield::text,'densityGPerMl',iv.density_g_per_ml::text,'gramsPerEach',iv.grams_per_each::text) end) order by c.line_number)
          from public.timefit_user_food_recipe_components c left join public.timefit_user_food_item_versions iv on (iv.id,iv.item_id,iv.organization_id)=(c.item_version_id,c.item_id,c.organization_id)
          where c.organization_id=p_org and c.recipe_version_id=r.id),'[]')) as data
      from public.timefit_user_food_recipe_versions r join public.timefit_user_food_items i on (i.id,i.organization_id)=(r.output_item_id,r.organization_id)
      where r.organization_id=p_org and i.data_origin<>'sample' order by r.output_item_id,r.version desc limit 4000
    ) entry),'[]'),
    'suppliers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'businessNumber',coalesce(business_number,''),'contact',contact,'notes',notes,'status',status,'revision',revision::text) order by name,id)
      from public.timefit_user_food_suppliers where organization_id=p_org and data_origin<>'sample'),'[]'),
    'locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'revision',revision::text) order by name,id)
      from public.timefit_user_food_stock_locations where organization_id=p_org and data_origin<>'sample'),'[]'),
    'policies',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'itemId',p.item_id,'locationId',p.location_id,'status',p.status,'safetyQuantity',p.safety_quantity::text,'revision',p.revision::text,'openingKnown',p.opening_operation_id is not null))
      from public.timefit_user_food_stock_item_policies p join public.timefit_user_food_items i on (i.id,i.organization_id)=(p.item_id,p.organization_id) join public.timefit_user_food_stock_locations l on (l.id,l.organization_id)=(p.location_id,p.organization_id)
      where p.organization_id=p_org and i.data_origin<>'sample' and l.data_origin<>'sample'),'[]'),
    'lots',coalesce((select jsonb_agg(jsonb_build_object('itemId',b.item_id,'locationId',b.location_id,'lotId',b.lot_id,'lotKey',lot.lot_key,'condition',b.condition,'quantity',b.quantity::text,'expiresAt',lot.expires_at,'receivedAt',lot.received_at))
      from public.timefit_user_food_stock_balances b join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(b.lot_id,b.item_id,b.organization_id)
      join public.timefit_user_food_items i on (i.id,i.organization_id)=(b.item_id,b.organization_id) join public.timefit_user_food_stock_locations l on (l.id,l.organization_id)=(b.location_id,b.organization_id)
      where b.organization_id=p_org and i.data_origin<>'sample' and l.data_origin<>'sample'),'[]'),
    'purchases',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',d.id,'supplierId',d.supplier_id,'locationId',d.location_id,'sourceDocumentId',d.source_document_id,'documentNumber',d.business_key,'documentDate',d.document_date,'taxBasis',d.tax_basis,'notes',d.notes,'status',d.status,'revision',d.revision::text,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'itemId',l.item_id,'quantity',(l.pack_quantity*l.base_quantity_per_pack)::text,'amount',l.entered_amount::text,
          'receivedQuantity',(select coalesce(sum(rl.received_base_quantity),0)::text from public.timefit_user_food_receipt_lines rl join public.timefit_user_food_receipts r on (r.id,r.organization_id)=(rl.receipt_id,rl.organization_id) where rl.organization_id=p_org and rl.purchase_line_id=l.id and r.status='confirmed')) order by l.line_number)
          from public.timefit_user_food_purchase_lines l where l.organization_id=p_org and l.purchase_document_id=d.id),'[]')) as data
      from public.timefit_user_food_purchase_documents d join public.timefit_user_food_suppliers s on (s.id,s.organization_id)=(d.supplier_id,d.organization_id)
      where d.organization_id=p_org and s.data_origin<>'sample' order by d.document_date desc,d.id desc limit 100
    ) entry),'[]'),
    'counts',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',c.id,'locationId',c.location_id,'countKind',c.count_kind,'countedAt',c.counted_at,'capturedLedgerSequence',c.captured_ledger_seq::text,'status',c.status,'revision',c.revision::text,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('itemId',l.item_id,'lotId',l.lot_id,'condition',l.condition,'quantity',l.observed_quantity::text,'baselineQuantity',l.baseline_quantity::text) order by l.item_id,l.lot_id,l.condition)
          from public.timefit_user_food_stock_count_lines l where l.count_id=c.id and l.organization_id=p_org),'[]')) as data
      from public.timefit_user_food_stock_counts c join public.timefit_user_food_stock_locations l on (l.id,l.organization_id)=(c.location_id,c.organization_id)
      where c.organization_id=p_org and c.cancelled_at is null and l.data_origin<>'sample' order by c.created_at desc,c.id limit 100
    ) entry),'[]'),
    'operations',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',o.id,'kind',o.operation_kind,'effectiveAt',o.effective_at,'reason',o.reason,'ledgerSequence',o.ledger_seq::text,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('itemId',l.item_id,'locationId',l.location_id,'lotId',l.lot_id,'condition',l.condition,'quantity',l.quantity_delta::text)) from public.timefit_user_food_stock_operation_lines l where l.operation_id=o.id and l.organization_id=p_org),'[]')) as data
      from public.timefit_user_food_stock_operations o where o.organization_id=p_org and o.status='posted' and exists(select 1 from public.timefit_user_food_stock_operation_lines l join public.timefit_user_food_items i on (i.id,i.organization_id)=(l.item_id,l.organization_id) where l.operation_id=o.id and l.organization_id=p_org and i.data_origin<>'sample')
      order by o.ledger_seq desc limit 200
    ) entry),'[]'),
    'evidence',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',d.id,'title',coalesce(nullif(d.title,''),d.file_name),'storagePath',d.storage_path,'date',d.document_date,'status',d.processing_status,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',coalesce(l.item_name_normalized,l.item_name_raw,''),'quantity',l.quantity::text,'unit',l.unit,'amount',l.line_amount::text) order by l.line_number)
        from public.timefit_user_receipt_line_items l where l.document_id=d.id and l.organization_id=p_org),'[]')) as data
      from public.timefit_user_finance_documents d where d.organization_id=p_org and d.duplicate_of_document_id is null order by d.created_at desc limit 100
    ) entry),'[]'),
    'connections',coalesce((select jsonb_agg(jsonb_build_object('id',id,'supplierId',supplier_id,'provider',provider,'status',status,'lastSuccessAt',last_success_at)) from public.timefit_user_food_supplier_connections where organization_id=p_org),'[]'),
    'history',coalesce((select jsonb_agg(entry.data) from (
      select jsonb_build_object('id',id,'action',action,'subjectType',subject_type,'subjectId',subject_id,'createdAt',created_at,'actorId',actor_user_id) as data
      from public.timefit_user_food_audit_events where organization_id=p_org and action in ('settings.activate','toss.import','item.save','item.archive','item.move','category.save','category.reorder','item.reorder','supplier.save','location.save','policy.save','purchase.save','purchase.confirm','purchase.cancel','purchase.receive','count.save','count.apply','count.cancel','stock.waste','stock.consume','stock.transfer','stock.produce')
      order by created_at desc,id desc limit 200
    ) entry),'[]'),
    'limits',jsonb_build_object('items',2000,'recipeVersions',4000,'purchases',100,'counts',100,'history',200,'evidence',100)
  );
end $$;
create function public.timefit_food_admin_workspace(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select timefit_food_private.admin_workspace(p_organization_id);
$$;



create function timefit_food_private.admin_purchase(p_org uuid,p_action text,p_data jsonb,p_hash text,p_request uuid)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid:=nullif(p_data->>'id','')::uuid;v_doc public.timefit_user_food_purchase_documents;
  v_row jsonb;v_line public.timefit_user_food_purchase_lines;v_item public.timefit_user_food_items;v_iv uuid;
  v_supplier uuid:=nullif(p_data->>'supplierId','')::uuid;v_location uuid:=nullif(p_data->>'locationId','')::uuid;
  v_source uuid:=nullif(p_data->>'sourceDocumentId','')::uuid;v_basis text:=coalesce(p_data->>'taxBasis','unknown');
  v_n integer:=0;v_qty numeric;v_amount numeric;v_policy uuid;v_receipt uuid;v_rl uuid;v_lot uuid;v_op uuid;v_received numeric;v_at timestamptz;
begin
  if v_id is not null then
    select * into v_doc from public.timefit_user_food_purchase_documents where id=v_id and organization_id=p_org for update;
    if not found then raise exception 'NOT_FOUND';end if;
    perform timefit_food_private.admin_revision(p_data->'revision',v_doc.revision);
  end if;
  if p_action='purchase.save' then
    if v_id is not null and v_doc.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
    if not exists(select 1 from public.timefit_user_food_suppliers where id=v_supplier and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'SUPPLIER_INVALID';end if;
    if v_location is not null and not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
    if v_source is not null and not exists(select 1 from public.timefit_user_finance_documents where id=v_source and organization_id=p_org and duplicate_of_document_id is null) then raise exception 'EVIDENCE_INVALID';end if;
    if v_basis not in ('net','gross','unknown') or jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 100 then raise exception 'INVALID_INPUT';end if;
    if (p_data->>'documentDate')!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID_INPUT';end if;
    if v_id is null then
      v_id:=gen_random_uuid();
      insert into public.timefit_user_food_purchase_documents(id,organization_id,supplier_id,business_key,document_kind,document_date,location_id,source_document_id,tax_basis,notes)
      values(v_id,p_org,v_supplier,timefit_food_private.admin_text(p_data->>'documentNumber',120),'manual',(p_data->>'documentDate')::date,v_location,v_source,v_basis,timefit_food_private.admin_text(p_data->>'notes',2000,false));
    else
      delete from public.timefit_user_food_purchase_lines where purchase_document_id=v_id and organization_id=p_org;
      update public.timefit_user_food_purchase_documents set supplier_id=v_supplier,business_key=timefit_food_private.admin_text(p_data->>'documentNumber',120),document_date=(p_data->>'documentDate')::date,
        location_id=v_location,source_document_id=v_source,tax_basis=v_basis,notes=timefit_food_private.admin_text(p_data->>'notes',2000,false),revision=revision+1 where id=v_id and organization_id=p_org;
    end if;
    for v_row in select value from jsonb_array_elements(p_data->'lines') loop
      v_n:=v_n+1;v_amount:=null;
      select * into v_item from public.timefit_user_food_items where id=(v_row->>'itemId')::uuid and organization_id=p_org and kind in ('raw','packaging') and status='active' and data_origin<>'sample';
      if not found then raise exception 'ITEM_INVALID';end if;
      select id into v_iv from public.timefit_user_food_item_versions where item_id=v_item.id and organization_id=p_org order by version desc limit 1;
      if v_iv is null then raise exception 'ITEM_INVALID';end if;
      v_qty:=timefit_food_private.admin_number(v_row->'quantity',true);
      if v_row->'amount' is not null and v_row->'amount'<>'null'::jsonb then v_amount:=timefit_food_private.admin_number(v_row->'amount',false,4);end if;
      insert into public.timefit_user_food_purchase_lines(organization_id,purchase_document_id,supplier_id,item_id,item_version_id,line_number,pack_quantity,base_quantity_per_pack,purchase_unit_snapshot,base_unit_snapshot,net_goods_amount,tax_type,entered_amount)
      values(p_org,v_id,v_supplier,v_item.id,v_iv,v_n,'1',v_qty,v_item.base_unit,v_item.base_unit,case when v_basis='net' then v_amount else null end,'unknown',v_amount);
    end loop;
    update public.timefit_user_food_purchase_documents set gross_amount=case when v_basis='gross' and not exists(select 1 from public.timefit_user_food_purchase_lines where purchase_document_id=v_id and entered_amount is null) then (select sum(entered_amount) from public.timefit_user_food_purchase_lines where purchase_document_id=v_id) else null end where id=v_id and organization_id=p_org;
  elsif p_action='purchase.cancel' then
    if v_id is null or v_doc.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
    update public.timefit_user_food_purchase_documents set status='cancelled',revision=revision+1 where id=v_id and organization_id=p_org;
  elsif p_action='purchase.confirm' then
    if v_id is null or v_doc.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
    if not exists(select 1 from public.timefit_user_food_suppliers where id=v_doc.supplier_id and organization_id=p_org and status='active') then raise exception 'SUPPLIER_INVALID';end if;
    if v_doc.tax_basis in ('net','gross') then
      select id into v_policy from public.timefit_user_food_cost_policies where organization_id=p_org and tax_basis=case when v_doc.tax_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end order by version desc limit 1;
      if v_policy is null then
        insert into public.timefit_user_food_cost_policies(organization_id,version,effective_at,tax_basis,freight_method)
        select p_org,coalesce(max(version),0)+1,clock_timestamp(),case when v_doc.tax_basis='net' then 'net_recoverable' else 'gross_nonrecoverable' end,'manual' from public.timefit_user_food_cost_policies where organization_id=p_org returning id into v_policy;
      end if;
      for v_line in select * from public.timefit_user_food_purchase_lines where purchase_document_id=v_id and organization_id=p_org order by line_number loop
        if v_line.entered_amount is not null then
          insert into public.timefit_user_food_price_events(organization_id,item_id,purchase_line_id,policy_id,event_kind,effective_at,unit_cost_ap,priced_cost_amount,priced_base_quantity,cost_basis,reason,idempotency_key)
          values(p_org,v_line.item_id,v_line.id,v_policy,'price',clock_timestamp(),round(v_line.entered_amount/(v_line.pack_quantity*v_line.base_quantity_per_pack),10),v_line.entered_amount,v_line.pack_quantity*v_line.base_quantity_per_pack,
            jsonb_build_object('taxBasis',v_doc.tax_basis,'source','purchase','documentId',v_id,'evidenceId',v_doc.source_document_id),'관리자 매입 확정',p_request::text||':'||v_line.id::text);
        end if;
      end loop;
    end if;
    update public.timefit_user_food_purchase_documents set status='confirmed',confirmed_at=clock_timestamp(),revision=revision+1 where id=v_id and organization_id=p_org;
  elsif p_action='purchase.receive' then
    perform timefit_food_private.assert_pilot_enabled(p_org,true);
    if v_id is null or v_doc.status<>'confirmed' then raise exception 'PURCHASE_CONFIRM_REQUIRED';end if;
    if not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
    if jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 100 then raise exception 'INVALID_INPUT';end if;
    v_at:=clock_timestamp();
    insert into public.timefit_user_food_receipts(organization_id,supplier_id,location_id,delivery_key,received_at)
      values(p_org,v_doc.supplier_id,v_location,timefit_food_private.admin_text(p_data->>'deliveryNumber',120),v_at) returning id into v_receipt;
    insert into public.timefit_user_food_stock_operations(organization_id,operation_kind,effective_at,idempotency_key,request_sha256,receipt_id,reason,actor_kind,actor_user_id)
      values(p_org,'receipt',v_at,p_request::text,p_hash,v_receipt,'관리자 실제 입고 확인','user',auth.uid()) returning id into v_op;
    for v_row in select value from jsonb_array_elements(p_data->'lines') loop
      v_n:=v_n+1;
      select * into v_line from public.timefit_user_food_purchase_lines where id=(v_row->>'purchaseLineId')::uuid and purchase_document_id=v_id and organization_id=p_org;
      if not found then raise exception 'ITEM_INVALID';end if;
      v_qty:=timefit_food_private.admin_number(v_row->'quantity',true);
      select coalesce(sum(l.received_base_quantity),0) into v_received from public.timefit_user_food_receipt_lines l join public.timefit_user_food_receipts r on (r.id,r.organization_id)=(l.receipt_id,l.organization_id)
        where l.purchase_line_id=v_line.id and l.organization_id=p_org and r.status='confirmed';
      if v_received+v_qty>v_line.pack_quantity*v_line.base_quantity_per_pack then raise exception 'RECEIPT_QUANTITY_EXCEEDED';end if;
      insert into public.timefit_user_food_stock_item_policies(organization_id,item_id,location_id,tracked_from) values(p_org,v_line.item_id,v_location,v_at)
        on conflict(item_id,location_id,organization_id) do nothing;
      insert into public.timefit_user_food_receipt_lines(organization_id,receipt_id,purchase_line_id,item_id,line_number,received_base_quantity,quantity_evidence)
        values(p_org,v_receipt,v_line.id,v_line.item_id,v_n,v_qty,'관리자 납품 수량 확인') returning id into v_rl;
      if nullif(v_row->>'expiresAt','') is not null and (v_row->>'expiresAt')::timestamptz<=v_at then raise exception 'EXPIRY_INVALID';end if;
      insert into public.timefit_user_food_stock_lots(organization_id,item_id,lot_key,receipt_line_id,received_at,expires_at)
        values(p_org,v_line.item_id,'RECEIPT_'||v_rl::text,v_rl,v_at,nullif(v_row->>'expiresAt','')::timestamptz) returning id into v_lot;
      insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta,receipt_line_id)
        values(p_org,v_op,v_line.item_id,v_location,v_lot,'available',v_qty,v_rl);
    end loop;
    update public.timefit_user_food_receipts set status='confirmed',confirmed_at=clock_timestamp() where id=v_receipt and organization_id=p_org;
    insert into public.timefit_user_food_stock_source_bindings(organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
      values(p_org,'receipt',v_receipt::text,'1','receive',v_op,p_hash);
    perform timefit_food_private.post_stock_operation(v_op,p_hash);
    return v_receipt;
  else raise exception 'INVALID_INPUT';end if;
  return v_id;
end $$;

create function timefit_food_private.admin_count(p_org uuid,p_action text,p_data jsonb,p_hash text,p_request uuid)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid:=nullif(p_data->>'id','')::uuid;v_count public.timefit_user_food_stock_counts;v_row jsonb;v_item uuid;v_lot uuid;v_cond text;
  v_location uuid:=nullif(p_data->>'locationId','')::uuid;v_qty numeric;v_baseline numeric;v_at timestamptz;v_seq bigint;v_kind text;
begin
  perform timefit_food_private.assert_pilot_enabled(p_org,true);
  if v_id is not null then
    select * into v_count from public.timefit_user_food_stock_counts where id=v_id and organization_id=p_org and cancelled_at is null for update;
    if not found then raise exception 'NOT_FOUND';end if;
    perform timefit_food_private.admin_revision(p_data->'revision',v_count.revision);
  end if;
  if p_action='count.apply' then
    if v_id is null or v_count.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
    update public.timefit_user_food_stock_counts set status='submitted',submitted_by=auth.uid(),submitted_at=clock_timestamp() where id=v_id and organization_id=p_org;
    perform timefit_food_private.apply_stock_count(v_id,v_count.revision,p_request::text,p_hash);
    return v_id;
  elsif p_action='count.cancel' then
    if v_id is null or v_count.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
    update public.timefit_user_food_stock_counts set cancelled_at=clock_timestamp(),revision=revision+1 where id=v_id and organization_id=p_org;return v_id;
  elsif p_action<>'count.save' then raise exception 'INVALID_INPUT';end if;
  if v_id is not null and v_count.status<>'draft' then raise exception 'CONFIRMED_IMMUTABLE';end if;
  if not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
  if jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 300 then raise exception 'INVALID_INPUT';end if;
  v_at:=(p_data->>'countedAt')::timestamptz;
  if v_at is null or v_at>clock_timestamp() or v_at<clock_timestamp()-interval '30 days' then raise exception 'COUNT_TIME_INVALID';end if;
  if (p_data->>'capturedLedgerSequence')!~'^(0|[1-9][0-9]{0,18})$' then raise exception 'INVALID_INPUT';end if;
  v_seq:=(p_data->>'capturedLedgerSequence')::bigint;
  if v_seq>coalesce((select max(ledger_seq) from public.timefit_user_food_stock_operations where organization_id=p_org and status='posted'),0) then raise exception 'STOCK_COUNT_WATERMARK_INVALID';end if;
  v_kind:=p_data->>'countKind';if v_kind not in ('opening','cycle') then raise exception 'INVALID_INPUT';end if;
  if v_id is null then
    insert into public.timefit_user_food_stock_counts(organization_id,location_id,count_kind,counted_at,captured_ledger_seq,complete_lot_coverage,counted_by)
      values(p_org,v_location,v_kind,v_at,v_seq,true,auth.uid()) returning id into v_id;
  else
    delete from public.timefit_user_food_stock_count_lines where count_id=v_id and organization_id=p_org;
    update public.timefit_user_food_stock_counts set location_id=v_location,count_kind=v_kind,counted_at=v_at,captured_ledger_seq=v_seq,revision=revision+1 where id=v_id and organization_id=p_org;
  end if;
  for v_row in select value from jsonb_array_elements(p_data->'lines') loop
    v_item:=(v_row->>'itemId')::uuid;v_lot:=nullif(v_row->>'lotId','')::uuid;v_cond:=coalesce(v_row->>'condition','available');
    if not exists(select 1 from public.timefit_user_food_items where id=v_item and organization_id=p_org and kind in ('raw','packaging','prep') and status='active' and data_origin<>'sample') or v_cond not in ('available','held') then raise exception 'ITEM_INVALID';end if;
    insert into public.timefit_user_food_stock_item_policies(organization_id,item_id,location_id,tracked_from) values(p_org,v_item,v_location,v_at) on conflict(item_id,location_id,organization_id) do nothing;
    if v_lot is null then
      if exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and item_id=v_item and location_id=v_location and quantity<>0) then raise exception 'STOCK_COUNT_COVERAGE_REQUIRED';end if;
      insert into public.timefit_user_food_stock_lots as l(organization_id,item_id,lot_key,received_at) values(p_org,v_item,'COUNT_'||v_location::text,v_at)
        on conflict(organization_id,item_id,lot_key) do update set lot_key=l.lot_key returning id into v_lot;
    end if;
    if not exists(select 1 from public.timefit_user_food_stock_lots where id=v_lot and item_id=v_item and organization_id=p_org and lot_kind='physical') then raise exception 'LOT_INVALID';end if;
    v_qty:=timefit_food_private.admin_number(v_row->'quantity',false);
    select coalesce(sum(l.quantity_delta),0) into v_baseline from public.timefit_user_food_stock_operation_lines l join public.timefit_user_food_stock_operations o on (o.id,o.organization_id)=(l.operation_id,l.organization_id)
      where l.organization_id=p_org and l.item_id=v_item and l.location_id=v_location and l.lot_id=v_lot and l.condition=v_cond and o.status='posted' and o.ledger_seq<=v_seq and o.effective_at<=v_at;
    insert into public.timefit_user_food_stock_count_lines(organization_id,count_id,location_id,item_id,lot_id,condition,observed_quantity,baseline_quantity)
      values(p_org,v_id,v_location,v_item,v_lot,v_cond,v_qty,v_baseline);
  end loop;
  return v_id;
end $$;

-- Only the two entry points and their non-exposed guards are executable.
revoke all on function timefit_food_private.admin_assert(uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_number(jsonb,boolean,integer) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_revision(jsonb,bigint) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_text(text,integer,boolean) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_item(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_purchase(uuid,text,jsonb,text,uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_count(uuid,text,jsonb,text,uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_take_stock(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_stock(uuid,text,jsonb,text,uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_import_toss(uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_command(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.admin_workspace(uuid) from public,anon,authenticated,service_role;
revoke all on function public.timefit_food_admin_command(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
revoke all on function public.timefit_food_admin_workspace(uuid) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.admin_command(uuid,text,jsonb,uuid) to authenticated;
grant execute on function timefit_food_private.admin_workspace(uuid) to authenticated;
grant execute on function public.timefit_food_admin_command(uuid,text,jsonb,uuid) to authenticated;
grant execute on function public.timefit_food_admin_workspace(uuid) to authenticated;
CREATE OR REPLACE FUNCTION timefit_food_private.read_stock_quantities(p_org uuid, p_location uuid, p_item uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select p.id,p.item_id,p.location_id,p.opening_operation_id,p.last_counted_at,p.last_count_quantity,p.revision,p.status,p.safety_quantity,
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
    where p.organization_id=p_org and item.data_origin<>'sample' and item.status='active' and location.data_origin<>'sample' and location.status='active' and p.status in ('active','paused')
      and (p_location is null or p.location_id=p_location) and (p_item is null or p.item_id=p_item)
      and timefit_food_private.can_use_stock_location(p_org,p.location_id,'stock.view')
    group by p.id,item.id,location.id
  ) select coalesce(jsonb_agg(jsonb_build_object(
    'itemId',item_id,'name',name,'code',code,'baseUnit',base_unit,'safetyQuantity',safety_quantity::text,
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
        and exists(select 1 from public.timefit_user_food_items i where i.id=p.item_id and i.organization_id=p_org and i.status='active' and i.data_origin<>'sample')
        and exists(select 1 from public.timefit_user_food_stock_locations l where l.id=p.location_id and l.organization_id=p_org and l.status='active' and l.data_origin<>'sample')
        and p.status in ('active','paused') and p.opening_operation_id is null
        and (p_location is null or p.location_id=p_location) and (p_item is null or p.item_id=p_item)
        and timefit_food_private.can_use_stock_location(p_org,p.location_id,'stock.view')),'[]'::jsonb));
end $function$;

notify pgrst,'reload schema';
commit;
