-- Preserve confirmed price provenance when only menu metadata or its recipe changes.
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
  v_previous_sale public.timefit_user_food_menu_price_versions;v_same_sale boolean:=false;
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
    if v_kind in ('menu','set') and p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb then
      select * into v_previous_sale from public.timefit_user_food_menu_price_versions
        where organization_id=p_org and item_id=v_id and channel='dine_in' order by effective_at desc,version desc limit 1;
      v_same_sale:=coalesce((i.details->>'priceKnown')::boolean,false) and v_previous_sale.id is not null
        and v_previous_sale.gross_price=timefit_food_private.admin_number(p_data->'sellingPrice',false,4)
        and v_previous_sale.tax_type=coalesce(p_data->>'taxType','unknown');
    end if;
    if v_status='archived' and exists(select 1 from public.timefit_user_food_stock_balances where organization_id=p_org and item_id=v_id and quantity<>0) then raise exception 'ITEM_STOCK_REMAINS';end if;
    update public.timefit_user_food_items set name=v_name,kind=v_kind,base_unit=v_unit,status=v_status,menu_category_id=v_category,
      details=details||jsonb_build_object('notes',timefit_food_private.admin_text(p_data->>'notes',2000,false),'priceKnown',p_data->'sellingPrice' is not null and p_data->'sellingPrice'<>'null'::jsonb,'priceSource',case when v_same_sale then coalesce(i.details->>'priceSource','administrator') else 'administrator' end),revision=revision+1,updated_at=clock_timestamp()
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

commit;
