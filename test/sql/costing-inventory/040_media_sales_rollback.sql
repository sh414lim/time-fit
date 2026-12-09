-- Run with the same existing administrator claim and outer BEGIN/ROLLBACK as 030.
do $$
declare org uuid:=current_setting('timefit_food.uat_org')::uuid;actor uuid:=auth.uid();passed jsonb:='[]';
  today date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;result jsonb;snap jsonb;item jsonb;again jsonb;payload jsonb;item_id uuid;last_sale text;sales_order_count text;
begin
  result:=public.timefit_food_sales_usage(org,today-7,today-1);
  sales_order_count:=result->>'orderCount';
  assert result->>'organizationId'=org::text and result->>'matching'='category_name' and not(result->>'truncated')::boolean;
  assert jsonb_typeof(result->'rows')='array' and (result->>'orderCount')::integer>0;
  assert not(result::text~'customer|payment|phone|raw_order|lineItems');
  snap:=public.timefit_food_admin_workspace(org);
  for item in select value from jsonb_array_elements(result->'rows') loop
    assert exists(select 1 from jsonb_array_elements(snap->'items') i where i->>'sourceKey'=item->>'key');
    assert (item->>'quantity')::numeric>0;
  end loop;
  passed:=passed||jsonb_build_array('sales aggregate has matching imported menu identities and no customer/order payload');
  begin perform public.timefit_food_sales_usage(org,today-31,today);raise exception 'EXPECTED_RANGE_DENIAL';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin perform public.timefit_food_sales_usage(org,today+1,today+1);raise exception 'EXPECTED_FUTURE_DENIAL';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin perform public.timefit_food_sales_usage(gen_random_uuid(),today-7,today);raise exception 'EXPECTED_SCOPE_DENIAL';exception when others then if sqlerrm<>'SCOPE_FORBIDDEN' then raise;end if;end;
  passed:=passed||jsonb_build_array('sales range, future date, and cross-organization access rejected');
  perform set_config('request.jwt.claim.sub','',true);
  begin perform public.timefit_food_sales_usage(org,today-7,today);raise exception 'EXPECTED_ANONYMOUS_DENIAL';exception when others then if sqlerrm<>'AUTH_REQUIRED' then raise;end if;end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  passed:=passed||jsonb_build_array('sales read requires an authenticated administrator');
  payload:=jsonb_build_object('name','Custom menu '||gen_random_uuid(),'kind','menu','baseUnit','portion','sellingPrice','23000','taxType','unknown','image',jsonb_build_object('source','url','url','https://example.com/menu.jpg'));
  result:=public.timefit_food_admin_command(org,'item.save',payload,gen_random_uuid());item_id:=(result->>'id')::uuid;
  snap:=public.timefit_food_admin_workspace(org);select value into item from jsonb_array_elements(snap->'items') where value->>'id'=item_id::text;
  assert item->'image'->>'url'='https://example.com/menu.jpg' and item->>'sourceKind'='manual';last_sale:=item->'sale'->>'id';
  payload:=payload-'image'||jsonb_build_object('id',item_id,'revision',item->>'revision','notes','metadata changed');
  perform public.timefit_food_admin_command(org,'item.save',payload,gen_random_uuid());
  snap:=public.timefit_food_admin_workspace(org);select value into again from jsonb_array_elements(snap->'items') where value->>'id'=item_id::text;
  assert again->'image'=item->'image' and again->'sale'->>'id'=last_sale;
  passed:=passed||jsonb_build_array('custom menu creation and metadata edit preserve attached image and unchanged price event');
  payload:=payload||jsonb_build_object('revision',again->>'revision','image',null);
  perform public.timefit_food_admin_command(org,'item.save',payload,gen_random_uuid());
  snap:=public.timefit_food_admin_workspace(org);select value into item from jsonb_array_elements(snap->'items') where value->>'id'=item_id::text;
  assert item->'image'='null'::jsonb;
  passed:=passed||jsonb_build_array('image detachment preserves menu and its historical price');
  payload:=payload||jsonb_build_object('revision',item->>'revision');
  begin perform public.timefit_food_admin_command(org,'item.save',payload||jsonb_build_object('image',jsonb_build_object('source','url','url','javascript:alert(1)')),gen_random_uuid());raise exception 'EXPECTED_URL_DENIAL';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin perform public.timefit_food_admin_command(org,'item.save',payload||jsonb_build_object('image',jsonb_build_object('source','upload','path',gen_random_uuid()::text||'/'||actor::text||'/'||gen_random_uuid()::text||'.png')),gen_random_uuid());raise exception 'EXPECTED_IMAGE_SCOPE';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  begin perform public.timefit_food_admin_command(org,'item.save',payload||jsonb_build_object('image',jsonb_build_object('source','upload','path',org::text||'/'||actor::text||'/'||gen_random_uuid()::text||'.png')),gen_random_uuid());raise exception 'EXPECTED_MISSING_IMAGE';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
  passed:=passed||jsonb_build_array('database independently rejects unsafe URL, foreign image, and missing upload');
  perform set_config('timefit_food.media_result',jsonb_build_object('passed',jsonb_array_length(passed),'cases',passed,'claimFixtureOnly',true,'rolledBackByRunner',true,'salesOrderCount',sales_order_count)::text,true);
end $$;
