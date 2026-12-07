-- R5 DESIGN ONLY. Public invoker wrapper + unexposed definer implementation.
-- Raw tables have NO authenticated/anon grants. This projection contains no
-- purchase amounts, unit costs, recipe costs, evidence refs or credentials.
begin;

create function timefit_food_private.is_organization_admin(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=auth.uid())
    or exists(select 1 from public.timefit_user_memberships m where m.organization_id=p_org and m.user_id=auth.uid() and m.role='manager'
      and not exists(select 1 from public.timefit_user_management_accounts a where a.organization_id=p_org and a.user_id=auth.uid()))
  );
$$;

create function timefit_food_private.can_use_stock_location(p_org uuid, p_location uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.timefit_user_food_stock_locations l
    where l.id=p_location and l.organization_id=p_org and l.status='active' and (
      timefit_food_private.is_organization_admin(p_org)
      or not exists(select 1 from public.timefit_user_management_accounts a
        where a.organization_id=p_org and a.user_id=auth.uid() and a.status<>'active')
    ) and (
      timefit_food_private.is_organization_admin(p_org)
      or exists (
        select 1 from public.timefit_user_management_accounts a
        join public.timefit_user_memberships m on m.organization_id=a.organization_id and m.user_id=a.user_id
        join public.timefit_user_management_permissions p on p.management_account_id=a.id
        where a.organization_id=p_org and a.user_id=auth.uid() and a.status='active'
          and p.permission_code=p_permission and p.allowed
          and (not exists(select 1 from public.timefit_user_food_stock_scopes s where s.management_account_id=a.id)
            or exists(select 1 from public.timefit_user_food_stock_scopes s where s.management_account_id=a.id and s.location_id=l.id))
          and (not exists(select 1 from public.timefit_user_management_cost_center_scopes s where s.management_account_id=a.id)
            or exists (
              select 1 from public.timefit_user_management_cost_center_scopes s
              join public.timefit_user_cost_centers target on target.id=l.cost_center_id and target.organization_id=p_org
              join public.timefit_user_cost_centers granted on granted.id=s.cost_center_id and granted.organization_id=p_org
              where s.management_account_id=a.id and (granted.id=target.id or granted.id=target.parent_id)
            ))
      ) or exists (
        select 1 from public.timefit_user_food_stock_assignments a
        join public.timefit_user_memberships m on m.organization_id=a.organization_id and m.user_id=a.user_id
        where a.organization_id=p_org and a.user_id=auth.uid() and a.location_id=l.id
          and a.permission_code=p_permission and (a.expires_at is null or a.expires_at>now())
      )
    )
  );
$$;

create function timefit_food_private.read_stock_quantities(p_org uuid, p_location uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    select p.id,p.item_id,p.location_id,p.opening_operation_id,p.last_counted_at,p.last_count_quantity,p.revision,p.status,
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
    'itemId',item_id,'name',name,'code',code,'baseUnit',base_unit,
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
end $$;

-- This exposed wrapper has no elevated authority of its own.
create function public.timefit_food_stock_quantities(
  p_organization_id uuid, p_location_id uuid default null, p_item_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select timefit_food_private.read_stock_quantities(p_organization_id,p_location_id,p_item_id);
$$;

revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role;
grant usage on schema timefit_food_private to authenticated;
grant execute on function timefit_food_private.read_stock_quantities(uuid,uuid,uuid) to authenticated;
revoke all on function public.timefit_food_stock_quantities(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.timefit_food_stock_quantities(uuid,uuid,uuid) to authenticated;

-- Read function ownership must be a non-client migration owner. Keep the private
-- schema OUT of PostgREST exposed schemas. Do not grant CREATE on that schema.
commit;
