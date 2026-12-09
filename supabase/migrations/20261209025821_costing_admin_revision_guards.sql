-- Reject recipe saves if an ingredient price/specification changed after preview.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create or replace function timefit_food_private.admin_item(p_org uuid,p_data jsonb)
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

create or replace function timefit_food_private.admin_purchase(p_org uuid,p_action text,p_data jsonb,p_hash text,p_request uuid)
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
          update public.timefit_user_food_items set revision=revision+1,updated_at=clock_timestamp() where id=v_line.item_id and organization_id=p_org;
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
notify pgrst,'reload schema';
commit;
