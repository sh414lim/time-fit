-- Add only a non-monetary quantity to the existing authorized projection.
-- Preserve authentication, pilot/location checks, ownership and all grants.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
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
    where p.organization_id=p_org and p.status in ('active','paused')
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
        and p.status in ('active','paused') and p.opening_operation_id is null
        and (p_location is null or p.location_id=p_location) and (p_item is null or p.item_id=p_item)
        and timefit_food_private.can_use_stock_location(p_org,p.location_id,'stock.view')),'[]'::jsonb));
end $function$;
notify pgrst, 'reload schema';
commit;
