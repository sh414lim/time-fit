-- Administrator-only projection of explicitly synthetic costing test runs.
-- Raw financial tables retain their existing grants and RLS restrictions.
begin;
create function timefit_food_private.read_test_menu_estimates(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_menus jsonb;
begin
  if auth.uid() is null then raise exception using errcode='28000',message='AUTH_REQUIRED'; end if;
  if not timefit_food_private.is_organization_admin(p_org) then
    raise exception using errcode='42501',message='SCOPE_FORBIDDEN';
  end if;
  perform timefit_food_private.assert_pilot_enabled(p_org,false);
  with latest as (
    select distinct on (s.recipe_version_id) s.*,r.created_at
    from public.timefit_user_food_cost_snapshots s
    join public.timefit_user_food_cost_runs r on (r.id,r.organization_id)=(s.run_id,s.organization_id)
    where s.organization_id=p_org and r.input_manifest @> '{"testOnly":true}'::jsonb
      and r.status='computed' and not r.is_current and s.calculation_status='complete'
    order by s.recipe_version_id,r.created_at desc,r.id desc
  ), limited as (select * from latest order by created_at desc,recipe_version_id limit 100)
  select coalesce(jsonb_agg(jsonb_build_object(
    'recipeVersionId',s.recipe_version_id,'name',i.name,'testOnly',true,
    'sellingPrice',mp.gross_price::text,'portions',rv.output_quantity::text,
    'taxBasis','unknown','channel',s.channel,'expectedCost',s.total_cost::text,
    'lines',(
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',c.id,'name',mi.name,'purchaseAmount',p.priced_cost_amount::text,
        'purchaseQuantity',p.priced_base_quantity::text,'purchaseUnit',mi.base_unit,
        'baseUnit',mi.base_unit,'quantity',c.quantity::text,'unit',c.quantity_unit,
        'quantityBasis',c.quantity_basis,'yieldPercent',(iv.edible_yield*100)::text,
        'densityGPerMl',iv.density_g_per_ml::text,'gramsPerEach',iv.grams_per_each::text
      ) order by c.line_number),'[]'::jsonb)
      from public.timefit_user_food_cost_snapshot_lines sl
      join public.timefit_user_food_recipe_components c
        on c.id=sl.component_path[1] and c.organization_id=sl.organization_id and c.recipe_version_id=s.recipe_version_id
      join public.timefit_user_food_items mi on (mi.id,mi.organization_id)=(sl.item_id,sl.organization_id)
      join public.timefit_user_food_item_versions iv on (iv.id,iv.organization_id)=(sl.item_version_id,sl.organization_id)
      join public.timefit_user_food_price_events p on (p.id,p.organization_id)=(sl.price_event_id,sl.organization_id)
      where sl.snapshot_id=s.id and sl.organization_id=p_org and c.child_recipe_version_id is null
    )
  ) order by i.name),'[]'::jsonb) into v_menus
  from limited s
  join public.timefit_user_food_items i on (i.id,i.organization_id)=(s.output_item_id,s.organization_id)
  join public.timefit_user_food_recipe_versions rv on (rv.id,rv.organization_id)=(s.recipe_version_id,s.organization_id)
  join public.timefit_user_food_menu_price_versions mp on (mp.id,mp.organization_id)=(s.menu_price_version_id,s.organization_id)
  where rv.status='published' and rv.output_unit='portion';
  return jsonb_build_object('organizationId',p_org,'testOnly',true,'menus',v_menus);
end $$;
revoke all on function timefit_food_private.read_test_menu_estimates(uuid) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.read_test_menu_estimates(uuid) to authenticated;
create function public.timefit_food_test_menu_estimates(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select timefit_food_private.read_test_menu_estimates(p_organization_id);
$$;
revoke all on function public.timefit_food_test_menu_estimates(uuid) from public,anon,authenticated,service_role;
grant execute on function public.timefit_food_test_menu_estimates(uuid) to authenticated;
commit;
