-- Rollback-only regression: exercise the real authenticated PostgreSQL role,
-- then flush deferred constraints after the privileged RPC has returned.
begin;
do $$
declare org uuid:=current_setting('timefit_food.uat_org')::uuid;actor uuid:=auth.uid();
  supplier uuid;loc uuid;r jsonb;doc jsonb;line jsonb;baseline jsonb;
begin
  assert actor is not null;
  baseline:=jsonb_build_object(
    'stock',(select count(*) from public.timefit_user_food_stock_operations where organization_id=org),
    'prices',(select count(*) from public.timefit_user_food_price_events where organization_id=org),
    'purchases',(select count(*) from public.timefit_user_food_purchase_documents where organization_id=org));
  r:=public.timefit_food_admin_command(org,'supplier.save',jsonb_build_object('name','Rollback source supplier '||gen_random_uuid()),gen_random_uuid());supplier:=(r->>'id')::uuid;
  r:=public.timefit_food_admin_command(org,'location.save',jsonb_build_object('name','Rollback source location '||gen_random_uuid()),gen_random_uuid());loc:=(r->>'id')::uuid;
  line:=jsonb_build_object('stockincode','N','sellercode','123456','cateringcode','654321','amt','100','messroomcode','123456',
    'rejectcode','00','rejectqty','0','price','100','unitname','PAC','cust_no','ROLLBACK-ONLY','store_typename','식재료',
    'dimension','1KG/PAC','seq_no','1','materialname_s','Rollback-only source item','stockinqty','1','tax','0','store_type','L10',
    'isduty','0','qualityyn','N','cust_seq_no','1','materialcode','1000000001','orderqty','1','sellername',null,
    'stockinday','20991211','sellermaterialcode','1000000001');
  doc:=jsonb_build_object('companyCode','654321','siteCode','123456','date','2099-12-11',
    'rows',jsonb_build_array(line,line||jsonb_build_object('seq_no','2','cust_seq_no','2')),
    'summaries',jsonb_build_array(jsonb_build_object('totalprice','200','purcamt','200','store_typename','식재료','purczerotaxamt','0',
      'store_type','L10','stockamt','200','purctaxamt','0','stockinday','20991211','taxamt','0')));
  perform set_config('timefit_food.source_trigger_fixture',jsonb_build_object('org',org,'actor',actor,'baseline',baseline,
    'request',gen_random_uuid(),'payload',jsonb_build_object('documents',jsonb_build_array(jsonb_build_object('document',doc,'supplierId',supplier,'locationId',loc))))::text,true);
end $$;

set local role authenticated;
do $$
declare f jsonb:=current_setting('timefit_food.source_trigger_fixture')::jsonb;
  org uuid:=(f->>'org')::uuid;actor uuid:=(f->>'actor')::uuid;r jsonb;s jsonb;v_source_id uuid;total bigint;passed jsonb:='[]';
begin
  assert current_user='authenticated';
  assert not has_function_privilege('authenticated','timefit_food_private.proc_register_source(uuid)','execute');
  assert not has_function_privilege('authenticated','timefit_food_private.proc_source_after_insert()','execute');
  assert not has_table_privilege('authenticated','public.timefit_user_food_procurement_source_lines','insert');
  passed:=passed||'"private helper and raw writes remain denied"'::jsonb;

  r:=public.timefit_food_welstory(org,'stage',f->'payload',(f->>'request')::uuid);
  set constraints all immediate;
  select x into s from jsonb_array_elements(r->'sources') x where x->'document'->>'companyCode'='654321'
    and x->'document'->>'siteCode'='123456' and x->'document'->>'date'='2099-12-11';
  assert s is not null and jsonb_array_length(s->'document'->'rows')=2;
  v_source_id:=(s->>'id')::uuid;total:=(r->>'totalSources')::bigint;
  passed:=passed||'"authenticated RPC survives post-return constraint flush"'::jsonb;

  r:=public.timefit_food_welstory(org,'stage',f->'payload',(f->>'request')::uuid);
  assert (r->>'totalSources')::bigint=total;
  r:=public.timefit_food_welstory(org,'stage',f->'payload',gen_random_uuid());
  assert (r->>'totalSources')::bigint=total;
  set constraints all immediate;
  passed:=passed||'"same request and same content never duplicate sources"'::jsonb;

  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000008',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-000000000008','role','authenticated')::text,true);
  begin
    perform public.timefit_food_welstory(org,'stage',f->'payload',gen_random_uuid());
    raise exception 'EXPECTED_UNRELATED_USER_DENIAL';
  exception when insufficient_privilege then assert sqlerrm='SCOPE_FORBIDDEN';end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  passed:=passed||'"unrelated authenticated user remains denied"'::jsonb;
  perform set_config('timefit_food.source_trigger_source',v_source_id::text,true);
  perform set_config('timefit_food.source_trigger_result',jsonb_build_object('passed',4,'cases',passed,'rolledBack',true,'databaseRole','authenticated','realJwtTest',false)::text,true);
end $$;

reset role;
do $$
declare f jsonb:=current_setting('timefit_food.source_trigger_fixture')::jsonb;org uuid:=(f->>'org')::uuid;
  v_source_id uuid:=current_setting('timefit_food.source_trigger_source')::uuid;r jsonb:=current_setting('timefit_food.source_trigger_result')::jsonb;
begin
  assert (select count(*) from public.timefit_user_food_procurement_documents where organization_id=org and current_source_id=v_source_id)=1;
  assert (select count(*) from public.timefit_user_food_procurement_source_lines where organization_id=org and source_id=v_source_id)=2;
  assert (select count(*) from public.timefit_user_food_stock_operations where organization_id=org)=(f->'baseline'->>'stock')::bigint;
  assert (select count(*) from public.timefit_user_food_price_events where organization_id=org)=(f->'baseline'->>'prices')::bigint;
  assert (select count(*) from public.timefit_user_food_purchase_documents where organization_id=org)=(f->'baseline'->>'purchases')::bigint;
  r:=r||jsonb_build_object('passed',5,'cases',(r->'cases')||'"one complete source head with no stock, price, or purchase posting"'::jsonb);
  perform set_config('timefit_food.source_trigger_result',r::text,true);
end $$;
select current_setting('timefit_food.source_trigger_result')::jsonb as result;
rollback;
