-- Private raster images and an explicit, read-only sales usage snapshot.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('timefit-food-images','timefit-food-images',false,524288,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
-- No direct browser grants/policies: the authenticated administrator API owns signing/upload.
create or replace function timefit_food_private.admin_item(p_org uuid,p_data jsonb)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid:=nullif(p_data->>'id','')::uuid;i public.timefit_user_food_items;
  v_kind text:=p_data->>'kind';v_unit text:=p_data->>'baseUnit';v_name text;v_status text:=coalesce(p_data->>'status','active');
  v_category uuid:=nullif(p_data->>'categoryId','')::uuid;v_iv uuid;v_price public.timefit_user_food_price_events;
  v_policy uuid;v_recipe uuid;v_rv uuid;v_child uuid;v_row jsonb;v_n integer:=0;v_version integer;
  v_amount numeric;v_quantity numeric;v_yield numeric;v_density numeric;v_grams numeric;v_sale numeric;v_basis text;
  v_previous_sale public.timefit_user_food_menu_price_versions;v_same_sale boolean:=false;v_image jsonb;v_image_path text;v_image_url text;
begin
  v_name:=timefit_food_private.admin_text(p_data->>'name',200);
  if v_kind not in ('raw','packaging','prep','menu','set') or v_unit not in ('g','mL','ea','portion','set') or v_status not in ('active','archived') then raise exception 'INVALID_INPUT';end if;
  if v_kind in ('raw','packaging') and v_unit not in ('g','mL','ea') then raise exception 'INVALID_INPUT';end if;
  if v_category is not null and (v_kind not in ('menu','set') or not exists(select 1 from public.timefit_user_food_menu_categories where id=v_category and organization_id=p_org and status='active')) then raise exception 'CATEGORY_INVALID';end if;
  if p_data ? 'image' and p_data->'image'<>'null'::jsonb then
    v_image:=p_data->'image';
    if jsonb_typeof(v_image)<>'object' then raise exception 'INVALID_INPUT';end if;
    if v_image->>'source'='upload' then
      v_image_path:=v_image->>'path';
      if (select count(*) from jsonb_object_keys(v_image))<>2 or v_image_path is null
        or v_image_path!~('^'||p_org::text||'/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(jpg|png|webp)$')
        or not exists(select 1 from storage.objects where bucket_id='timefit-food-images' and name=v_image_path) then raise exception 'INVALID_INPUT';end if;
    elsif v_image->>'source'='url' then
      v_image_url:=v_image->>'url';
      if (select count(*) from jsonb_object_keys(v_image))<>2 or v_image_url is null or length(v_image_url)>2048
        or v_image_url!~'^https://([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,63}(:443)?([/?][^[:space:]#]*)?$'
        or v_image_url~*'^https://[^/?]*\.(local|localhost|internal|invalid|test)(:443)?([/?]|$)' then raise exception 'INVALID_INPUT';end if;
    else raise exception 'INVALID_INPUT';end if;
  end if;
  if v_id is null then
    v_id:=gen_random_uuid();
    insert into public.timefit_user_food_items(id,organization_id,code,name,kind,base_unit,menu_category_id,sort_order,details)
    values(v_id,p_org,'ITEM_'||replace(v_id::text,'-',''),v_name,v_kind,v_unit,v_category,
      coalesce((select max(sort_order)+1 from public.timefit_user_food_items where organization_id=p_org and kind=v_kind),0),
      jsonb_build_object('notes',timefit_food_private.admin_text(p_data->>'notes',2000,false),'priceKnown',p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb,'priceSource','administrator','image',v_image));
  else
    select * into i from public.timefit_user_food_items where id=v_id and organization_id=p_org and data_origin<>'sample' for update;
    if not found then raise exception 'NOT_FOUND';end if;
    perform timefit_food_private.admin_revision(p_data->'revision',i.revision);
    if v_kind in ('menu','set') and p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb then
      select * into v_previous_sale from public.timefit_user_food_menu_price_versions
        where organization_id=p_org and item_id=v_id and channel='dine_in' order by effective_at desc,version desc limit 1;
      v_same_sale:=coalesce((i.details->>'priceKnown')::boolean,false) and v_previous_sale.id is not null
        and v_previous_sale.gross_price=timefit_food_private.admin_number(p_data->'sellingPrice',false,4)
        and v_previous_sale.tax_type=coalesce(p_data->>'taxType','unknown');
    end if;
    if v_status='archived' and exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and item_id=v_id and quantity<>0) then raise exception 'ITEM_STOCK_REMAINS';end if;
    update public.timefit_user_food_items set name=v_name,kind=v_kind,base_unit=v_unit,status=v_status,menu_category_id=v_category,
      details=details||case when p_data ? 'image' then jsonb_build_object('image',v_image) else '{}'::jsonb end||jsonb_build_object('notes',timefit_food_private.admin_text(p_data->>'notes',2000,false),'priceKnown',p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb,'priceSource',case when v_same_sale then coalesce(i.details->>'priceSource','administrator') else 'administrator' end),revision=revision+1,updated_at=clock_timestamp()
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
    if p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb and v_kind in ('menu','set') and not v_same_sale then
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
        perform timefit_food_private.admin_revision(v_row->'expectedItemRevision',i.revision);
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

create or replace function timefit_food_private.admin_workspace(p_org uuid)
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
        'sourceKind',i.data_origin,'sourceKey',i.source_key,'image',i.details->'image','notes',coalesce(i.details->>'notes',''),'priceSource',coalesce(i.details->>'priceSource','administrator'),'sourceObservedAt',i.details->>'sourceObservedAt',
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

create function timefit_food_private.read_sales_usage(p_org uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_from timestamptz;v_to timestamptz;v_result jsonb;
begin
  perform timefit_food_private.admin_assert(p_org);
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>30 or p_from<date '2020-01-01' or p_to>(statement_timestamp() at time zone 'Asia/Seoul')::date then raise exception 'INVALID_INPUT';end if;
  v_from:=p_from::timestamp at time zone 'Asia/Seoul';v_to:=(p_to+1)::timestamp at time zone 'Asia/Seoul';
  with orders as materialized (
    select order_id,raw_order,synced_at from public.tossplace_orders
    where organization_id=p_org and state='COMPLETED' and completed_at>=v_from and completed_at<v_to
  ), lines as (
    select coalesce(nullif(btrim(li->'item'->'category'->>'title'),''),'미분류') category,btrim(li->'item'->>'title') name,
      case when li->>'quantity'~'^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$' then (li->>'quantity')::numeric end quantity,
      case when li->'itemPrice'->>'priceValue'~'^(0|[1-9][0-9]{0,15})(\.[0-9]{1,4})?$' then (li->'itemPrice'->>'priceValue')::numeric end unit_price
    from orders o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.raw_order->'lineItems')='array' then o.raw_order->'lineItems' else '[]'::jsonb end) li
  ), grouped as (
    select md5(jsonb_build_array(category,name)::text) key,category,name,sum(quantity) quantity,
      case when count(*)=count(unit_price) then sum(quantity*unit_price) end gross_before_discounts
    from lines where quantity>0 and length(name) between 1 and 200 and length(category)<=100 group by category,name
  ) select jsonb_build_object('organizationId',p_org,'from',p_from,'to',p_to,'asOf',statement_timestamp(),
    'sourceLastSyncedAt',(select max(synced_at) from orders),'orderCount',(select count(*) from orders),'matching','category_name',
    'invalidLineCount',(select count(*) from lines where quantity is null or quantity<=0 or name is null or length(name) not between 1 and 200 or length(category)>100),
    'truncated',(select count(*)>2000 from grouped),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('key',key,'name',name,'category',category,'quantity',quantity::text,'grossBeforeDiscounts',gross_before_discounts::text) order by quantity desc,name)
      from (select * from grouped order by quantity desc,name limit 2000) limited),'[]')) into v_result;
  return v_result;
end $$;
create function public.timefit_food_sales_usage(p_organization_id uuid,p_from date,p_to date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select timefit_food_private.read_sales_usage(p_organization_id,p_from,p_to);
$$;
revoke all on function timefit_food_private.read_sales_usage(uuid,date,date) from public,anon,authenticated,service_role;
revoke all on function public.timefit_food_sales_usage(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.read_sales_usage(uuid,date,date) to authenticated;
grant execute on function public.timefit_food_sales_usage(uuid,date,date) to authenticated;
commit;
