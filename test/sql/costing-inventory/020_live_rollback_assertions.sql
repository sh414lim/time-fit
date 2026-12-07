-- TEST ONLY, synthetic data. Auth stub is NOT real Supabase JWT verification.
-- Deliberately rolled back after the assertions. See README for execution gaps.
begin;
create temporary table food_review_checks (name text primary key);
set local lock_timeout='2s';
set local statement_timeout='25s';
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
do $$ declare r record; populated boolean; begin
  for r in select tablename from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_' loop
    execute format('select exists(select 1 from public.%I limit 1)',r.tablename) into populated;
    if populated then raise exception 'EMPTY_FOOD_FOUNDATION_REQUIRED'; end if;
  end loop;
end $$;
create temporary table food_review_identifiers(n integer primary key,id uuid not null unique);
insert into food_review_identifiers select n,gen_random_uuid() from generate_series(1,1500) n;
update food_review_identifiers m set id=u.id from
  (select row_number() over(order by id) n,id from (select id from auth.users order by id limit 4) x) u where m.n=u.n;
do $$ begin
  if (select count(*) from food_review_identifiers i join auth.users u on u.id=i.id where i.n between 1 and 4)<>4
    then raise exception 'FOUR_AUTH_REFERENCE_USERS_REQUIRED'; end if;
end $$;
create function pg_temp.id(n integer) returns uuid language sql stable as $$
  select id from pg_temp.food_review_identifiers where food_review_identifiers.n=$1;
$$;
create function pg_temp.assert_ok(v boolean, label text) returns void language plpgsql as $$
begin
  if v is not true then raise exception 'ASSERT_FAILED: %',label; end if;
  insert into food_review_checks values(label);
end $$;
create function pg_temp.expect_error(statement text, expected text, label text)
returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate=expected or position(expected in sqlerrm)>0 then
      insert into food_review_checks values(label); return;
    end if;
    raise exception 'WRONG_ERROR [%] %: %',sqlstate,sqlerrm,label;
  end;
  raise exception 'EXPECTED_ERROR_MISSING: %',label;
end $$;

select pg_temp.assert_ok((select count(*)=44 from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'),'44 food tables');
select pg_temp.assert_ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and left(c.relname,18)='timefit_user_food_' and c.relkind='r' and not c.relrowsecurity),'all tables enable RLS');
select pg_temp.assert_ok(not exists(select 1 from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'
  and has_table_privilege('authenticated',format('%I.%I',schemaname,tablename),'SELECT')),'authenticated has no raw SELECT');
select pg_temp.assert_ok(not has_function_privilege('anon','public.timefit_food_stock_quantities(uuid,uuid,uuid)','EXECUTE'),'anon cannot call read RPC');
select pg_temp.assert_ok(not has_function_privilege('service_role','timefit_food_private.post_stock_operation(uuid,text)','EXECUTE'),'service cannot call internal posting');
select pg_temp.expect_error($q$select 'NaN'::timefit_food_private.quantity$q$,'23514','reject NaN quantity');
select pg_temp.expect_error($q$select public.timefit_food_module_settings(pg_temp.id(101))$q$,'AUTH_REQUIRED','module settings requires authenticated identity');

-- Existing auth users are never inserted, updated, or deleted by this test.
insert into public.timefit_user_organizations(id,name,owner_id) values(pg_temp.id(101),'Review A',pg_temp.id(1)),(pg_temp.id(102),'Review B',pg_temp.id(3));
-- Synthetic review fixture only; production is never auto-enrolled.
insert into public.timefit_user_food_module_settings(organization_id,pilot_approved,stock_write_enabled)
  values(pg_temp.id(101),true,true);
insert into public.timefit_user_memberships(organization_id,user_id,role) values
  (pg_temp.id(101),pg_temp.id(1),'manager'),(pg_temp.id(101),pg_temp.id(2),'employee'),
  (pg_temp.id(102),pg_temp.id(3),'manager'),(pg_temp.id(101),pg_temp.id(4),'employee');
select set_config('request.jwt.claim.sub',pg_temp.id(3)::text,true);
select pg_temp.assert_ok((public.timefit_food_module_settings(pg_temp.id(102))#>>'{pilotApproved}')::boolean=false,'missing module configuration is disabled');
select set_config('request.jwt.claim.sub','',true);
insert into public.timefit_user_management_accounts(id,organization_id,user_id,login_id,role_code,status,created_by) values(pg_temp.id(401),pg_temp.id(101),pg_temp.id(4),'food-review-'||pg_temp.id(401)::text,'manager','active',pg_temp.id(1));
insert into public.timefit_user_management_permissions values(pg_temp.id(401),'finance.view',true),(pg_temp.id(401),'stock.view',true);
select pg_temp.assert_ok((select count(*)=2 from public.timefit_user_management_permissions where management_account_id=pg_temp.id(401)),'preserve old permission and accept new one');
insert into public.timefit_user_food_items(id,organization_id,code,name,kind,base_unit) values
  (pg_temp.id(201),pg_temp.id(101),'RAW','Raw ingredient','raw','g'),
  (pg_temp.id(202),pg_temp.id(101),'PREP','Stored prep','prep','g'),
  (pg_temp.id(203),pg_temp.id(101),'PACK','Packaging','packaging','ea'),
  (pg_temp.id(204),pg_temp.id(102),'OTHER','Other tenant ingredient','raw','g');
insert into public.timefit_user_food_item_versions(id,organization_id,item_id,version,valid_from) values(pg_temp.id(211),pg_temp.id(101),pg_temp.id(201),1,'2026-12-01T00:00:00Z');
insert into public.timefit_user_food_stock_locations(id,organization_id,code,name) values
  (pg_temp.id(301),pg_temp.id(101),'KITCHEN','Kitchen'),(pg_temp.id(302),pg_temp.id(101),'STORE','Store room');
insert into public.timefit_user_food_stock_item_policies(organization_id,item_id,location_id,tracked_from) values
  (pg_temp.id(101),pg_temp.id(201),pg_temp.id(301),'2026-12-01T00:00:00Z'),
  (pg_temp.id(101),pg_temp.id(201),pg_temp.id(302),'2026-12-01T00:00:00Z'),
  (pg_temp.id(101),pg_temp.id(202),pg_temp.id(301),'2026-12-01T00:00:00Z'),
  (pg_temp.id(101),pg_temp.id(203),pg_temp.id(301),'2026-12-01T00:00:00Z');
select pg_temp.expect_error($q$insert into public.timefit_user_food_stock_item_policies(organization_id,item_id,location_id,tracked_from)
  values(pg_temp.id(101),pg_temp.id(204),pg_temp.id(301),'2026-12-01T00:00:00Z')$q$,'23503','reject cross-organization item reference');
insert into public.timefit_user_food_stock_assignments(organization_id,user_id,location_id,permission_code,granted_by)
  values(pg_temp.id(101),pg_temp.id(2),pg_temp.id(301),'stock.view',pg_temp.id(1));
insert into public.timefit_user_food_stock_scopes values(pg_temp.id(101),pg_temp.id(401),pg_temp.id(301));
insert into public.timefit_user_food_suppliers(id,organization_id,name) values(pg_temp.id(501),pg_temp.id(101),'Review supplier');
insert into public.timefit_user_food_cost_policies(id,organization_id,version,effective_at,tax_basis,freight_method)
  values(pg_temp.id(601),pg_temp.id(101),1,'2026-12-01T00:00:00Z','net_recoverable','excluded');
insert into public.timefit_user_food_price_events(organization_id,item_id,policy_id,event_kind,effective_at,unit_cost_ap,priced_cost_amount,priced_base_quantity,cost_basis,reason,idempotency_key)
  values(pg_temp.id(101),pg_temp.id(201),pg_temp.id(601),'price','2026-12-01T00:00:00Z',0.1,100,1000,'{}','manual starting price','price-1');
insert into public.timefit_user_food_procurement_sources(organization_id,source_kind,provider,account_scope,external_key,external_revision)
  values(pg_temp.id(101),'receipt','upload','review','evidence-1','1');
select pg_temp.assert_ok((select count(*)=0 from public.timefit_user_food_stock_balances),'price and evidence never add stock');

insert into public.timefit_user_food_stock_lots(id,organization_id,item_id,lot_key) values
  (pg_temp.id(701),pg_temp.id(101),pg_temp.id(201),'RAW-1'),(pg_temp.id(702),pg_temp.id(101),pg_temp.id(202),'PREP-1');
insert into public.timefit_user_food_receipts(id,organization_id,supplier_id,location_id,delivery_key,received_at)
  values(pg_temp.id(801),pg_temp.id(101),pg_temp.id(501),pg_temp.id(301),'delivery-1','2026-12-02T12:00Z');
insert into public.timefit_user_food_receipt_lines(id,organization_id,receipt_id,item_id,line_number,received_base_quantity,quantity_evidence)
  values(pg_temp.id(811),pg_temp.id(101),pg_temp.id(801),pg_temp.id(201),1,5,'physical measurement');
update public.timefit_user_food_receipts set status='confirmed',confirmed_at=now() where id=pg_temp.id(801);
select set_config('request.jwt.claim.sub',pg_temp.id(1)::text,true);
insert into public.timefit_user_food_command_receipts
  (organization_id,command_kind,idempotency_key,request_sha256,actor_kind,actor_user_id,result_kind,result_id)
  values(pg_temp.id(101),'catalog.create','create-item-1',repeat('a',64),'user',pg_temp.id(1),'item',pg_temp.id(201));
select pg_temp.expect_error($q$update public.timefit_user_food_command_receipts set request_sha256=repeat('b',64)$q$,
  'FOOD_IMMUTABLE_FACT','command receipt is immutable');
select pg_temp.expect_error($q$insert into public.timefit_user_food_command_receipts
  (organization_id,command_kind,idempotency_key,request_sha256,actor_kind,actor_user_id,result_kind,result_id)
  values(pg_temp.id(101),'catalog.create','other-org',repeat('a',64),'user',pg_temp.id(1),'item',pg_temp.id(204))$q$,
  'COMMAND_RESULT_TENANT_MISMATCH','command result cannot reference another tenant');
select pg_temp.expect_error($q$insert into public.timefit_user_food_command_receipts
  (organization_id,command_kind,idempotency_key,request_sha256,actor_kind,actor_user_id,result_kind,result_id)
  values(pg_temp.id(101),'catalog.create','forged-actor',repeat('a',64),'user',pg_temp.id(2),'item',pg_temp.id(201))$q$,
  'COMMAND_ACTOR_MISMATCH','command receipt actor must match actual auth identity');
insert into public.timefit_user_food_stock_operations(id,organization_id,operation_kind,effective_at,idempotency_key,request_sha256,receipt_id,reason,actor_kind,actor_user_id)
  values(pg_temp.id(901),pg_temp.id(101),'receipt','2026-12-02T12:00Z','receive-1',repeat('a',64),pg_temp.id(801),'actual receipt','user',pg_temp.id(1));
insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta,receipt_line_id)
  values(pg_temp.id(101),pg_temp.id(901),pg_temp.id(201),pg_temp.id(301),pg_temp.id(701),'available',5,pg_temp.id(811));
insert into public.timefit_user_food_stock_source_bindings(organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
  values(pg_temp.id(101),'receipt','delivery-1','1','receive',pg_temp.id(901),repeat('a',64));
select timefit_food_private.post_stock_operation(pg_temp.id(901),repeat('a',64));
select timefit_food_private.post_stock_operation(pg_temp.id(901),repeat('a',64));
select pg_temp.assert_ok((select sum(quantity)=5 from public.timefit_user_food_stock_balances),'receipt retry posts once');
select pg_temp.expect_error($q$select timefit_food_private.post_stock_operation(pg_temp.id(901),repeat('b',64))$q$,'IDEMPOTENCY_INPUT_CONFLICT','reject changed request hash');
select pg_temp.expect_error($q$update public.timefit_user_food_stock_operation_lines set quantity_delta=7 where operation_id=pg_temp.id(901)$q$,'FOOD_PARENT_NOT_DRAFT','posted lines immutable');
select pg_temp.expect_error($q$delete from public.timefit_user_food_stock_operations where id=pg_temp.id(901)$q$,'STOCK_POSTED_IMMUTABLE','posted header immutable');
select pg_temp.expect_error($q$update public.timefit_user_food_receipt_lines set received_base_quantity=8 where id=pg_temp.id(811)$q$,'FOOD_PARENT_NOT_DRAFT','confirmed received quantity immutable');
select pg_temp.assert_ok((public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(301),pg_temp.id(201))#>'{items,0,bookQuantity}')='null'::jsonb,'receipt before opening leaves book unknown');

insert into public.timefit_user_food_stock_counts(id,organization_id,location_id,count_kind,counted_at,captured_ledger_seq,complete_lot_coverage,counted_by)
  select pg_temp.id(1001),pg_temp.id(101),pg_temp.id(301),'opening','2026-12-03T12:00Z',max(ledger_seq),true,pg_temp.id(1)
    from public.timefit_user_food_stock_operations where status='posted';
insert into public.timefit_user_food_stock_count_lines(organization_id,count_id,location_id,item_id,lot_id,condition,observed_quantity,baseline_quantity)
  values(pg_temp.id(101),pg_temp.id(1001),pg_temp.id(301),pg_temp.id(201),pg_temp.id(701),'available',10,5),
    (pg_temp.id(101),pg_temp.id(1001),pg_temp.id(301),pg_temp.id(202),pg_temp.id(702),'available',0,0);
update public.timefit_user_food_stock_counts set status='submitted',submitted_by=pg_temp.id(1),submitted_at=now() where id=pg_temp.id(1001);
select timefit_food_private.apply_stock_count(pg_temp.id(1001),0,'opening-1',repeat('c',64));
select timefit_food_private.apply_stock_count(pg_temp.id(1001),0,'opening-1',repeat('c',64));
select pg_temp.assert_ok((select sum(quantity)=10 from public.timefit_user_food_stock_balances where item_id=pg_temp.id(201)),'opening includes receipt without double addition');
select pg_temp.assert_ok((public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(301),pg_temp.id(202))#>>'{items,0,bookQuantity}')::numeric=0,'confirmed zero differs from unknown opening');

insert into public.timefit_user_food_stock_counts(id,organization_id,location_id,count_kind,counted_at,captured_ledger_seq,complete_lot_coverage,counted_by)
  select pg_temp.id(1002),pg_temp.id(101),pg_temp.id(301),'cycle','2026-12-04T12:00Z',max(ledger_seq),true,pg_temp.id(1)
    from public.timefit_user_food_stock_operations where status='posted';
insert into public.timefit_user_food_stock_count_lines(organization_id,count_id,location_id,item_id,lot_id,condition,observed_quantity,baseline_quantity)
  values(pg_temp.id(101),pg_temp.id(1002),pg_temp.id(301),pg_temp.id(201),pg_temp.id(701),'available',9,10);
update public.timefit_user_food_stock_counts set status='submitted',submitted_by=pg_temp.id(1),submitted_at=now() where id=pg_temp.id(1002);
insert into public.timefit_user_food_stock_operations(id,organization_id,operation_kind,effective_at,idempotency_key,request_sha256,reason,actor_kind,actor_user_id)
  values(pg_temp.id(902),pg_temp.id(101),'consume','2026-12-05T12:00Z','consume-1',repeat('d',64),'staff meal','user',pg_temp.id(1));
insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
  values(pg_temp.id(101),pg_temp.id(902),pg_temp.id(201),pg_temp.id(301),pg_temp.id(701),'available',-4);
select timefit_food_private.post_stock_operation(pg_temp.id(902),repeat('d',64));
select timefit_food_private.apply_stock_count(pg_temp.id(1002),0,'cycle-1',repeat('e',64));
select pg_temp.assert_ok((select sum(quantity)=5 from public.timefit_user_food_stock_balances where item_id=pg_temp.id(201)),'count difference preserves later consumption: 10-4-1=5');

insert into public.timefit_user_food_stock_operations(id,organization_id,operation_kind,effective_at,idempotency_key,request_sha256,reason,actor_kind,actor_user_id)
  values(pg_temp.id(903),pg_temp.id(101),'hold','2026-12-06T12:00Z','hold-1',repeat('f',64),'inspection hold','user',pg_temp.id(1));
insert into public.timefit_user_food_stock_operation_lines(organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta) values
  (pg_temp.id(101),pg_temp.id(903),pg_temp.id(201),pg_temp.id(301),pg_temp.id(701),'available',-2),
  (pg_temp.id(101),pg_temp.id(903),pg_temp.id(201),pg_temp.id(301),pg_temp.id(701),'held',2);
select timefit_food_private.post_stock_operation(pg_temp.id(903),repeat('f',64));
update public.timefit_user_food_stock_lots set expires_at=clock_timestamp()-interval '1 second' where id=pg_temp.id(701);
select pg_temp.assert_ok((public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(301),pg_temp.id(201))#>>'{items,0,excludedQuantity}')::numeric=5,'held plus expired exclusion counts union once');
select pg_temp.assert_ok((public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(301),pg_temp.id(201))#>>'{items,0,usableQuantity}')::numeric=0,'expired stock remains physically present but unusable');

select set_config('request.jwt.claim.sub',pg_temp.id(2)::text,true);
select pg_temp.assert_ok(not exists(select 1 from jsonb_array_elements(public.timefit_food_stock_quantities(pg_temp.id(101))#>'{items}') x
  where x->>'locationId'<>pg_temp.id(301)::text),'employee sees assigned location only');
select pg_temp.assert_ok(public.timefit_food_stock_quantities(pg_temp.id(101))::text !~* 'unit.?cost|estimated.?value|credential|storage.?path|raw.?source','quantity response has no cost or evidence fields');
select pg_temp.expect_error($q$select public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(302))$q$,'STOCK_SCOPE_FORBIDDEN','employee cannot query another location');
select pg_temp.expect_error($q$select public.timefit_food_stock_quantities(pg_temp.id(102))$q$,'STOCK_SCOPE_FORBIDDEN','employee cannot query another tenant');
update public.timefit_user_memberships set role='manager' where organization_id=pg_temp.id(101) and user_id=pg_temp.id(4);
update public.timefit_user_management_accounts set status='suspended' where id=pg_temp.id(401);
select set_config('request.jwt.claim.sub',pg_temp.id(4)::text,true);
select pg_temp.expect_error($q$select public.timefit_food_stock_quantities(pg_temp.id(101))$q$,'STOCK_SCOPE_FORBIDDEN','suspended linked manager cannot use legacy admin bypass');
select pg_temp.expect_error($q$select public.timefit_food_module_settings(pg_temp.id(101))$q$,'SCOPE_FORBIDDEN','suspended account cannot query module settings');
update public.timefit_user_management_accounts set status='active' where id=pg_temp.id(401);
update public.timefit_user_memberships set role='employee' where organization_id=pg_temp.id(101) and user_id=pg_temp.id(4);
select set_config('request.jwt.claim.sub','',true);
select pg_temp.expect_error($q$select public.timefit_food_stock_quantities(pg_temp.id(101))$q$,'AUTH_REQUIRED','missing user rejected');
select set_config('request.jwt.claim.sub',pg_temp.id(1)::text,true);

insert into public.timefit_user_food_recipes(id,organization_id,output_item_id) values(pg_temp.id(1101),pg_temp.id(101),pg_temp.id(202));
insert into public.timefit_user_food_recipe_versions(id,organization_id,recipe_id,output_item_id,version,output_quantity,output_unit,stock_mode)
  values(pg_temp.id(1201),pg_temp.id(101),pg_temp.id(1101),pg_temp.id(202),1,800,'g','tracked');
insert into public.timefit_user_food_recipe_components(organization_id,recipe_version_id,line_number,item_id,item_version_id,quantity,quantity_unit,quantity_basis)
  values(pg_temp.id(101),pg_temp.id(1201),1,pg_temp.id(201),pg_temp.id(211),1000,'g','AP');
update public.timefit_user_food_recipe_versions set status='published',published_at=now() where id=pg_temp.id(1201);
select pg_temp.expect_error($q$update public.timefit_user_food_recipe_versions set output_quantity=900 where id=pg_temp.id(1201)$q$,'RECIPE_PUBLISHED_IMMUTABLE','published recipe immutable');
select pg_temp.expect_error($q$update public.timefit_user_food_recipe_components set quantity=900 where recipe_version_id=pg_temp.id(1201)$q$,'FOOD_PARENT_NOT_DRAFT','published components immutable');
select pg_temp.expect_error($q$update public.timefit_user_food_items set base_unit='mL' where id=pg_temp.id(201)$q$,'ITEM_UNIT_OR_KIND_REQUIRES_NEW_ITEM','historical base unit immutable');

-- Cache is a projection, never the source of truth.
select pg_temp.assert_ok(not exists (
  select b.organization_id,b.item_id,b.location_id,b.lot_id,b.condition from public.timefit_user_food_stock_balances b
  where b.quantity is distinct from coalesce((select sum(l.quantity_delta)
    from public.timefit_user_food_stock_operation_lines l join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
    where (l.organization_id,l.item_id,l.location_id,l.lot_id,l.condition)=(b.organization_id,b.item_id,b.location_id,b.lot_id,b.condition) and o.status='posted'),0)
),'balance cache equals posted ledger');
-- Invoke the real wrapper as the authenticated DB role, then reset authority.
grant select on food_review_identifiers to authenticated;
grant insert,select on food_review_checks to authenticated;
set local role authenticated;
select pg_temp.assert_ok((public.timefit_food_stock_quantities(pg_temp.id(101),pg_temp.id(301),pg_temp.id(201))#>>'{items,0,bookQuantity}')::numeric=5,'authenticated role can invoke safe read');
select pg_temp.expect_error($q$select * from public.timefit_user_food_price_events$q$,'42501','authenticated raw price SELECT is denied');
select pg_temp.expect_error($q$select timefit_food_private.post_stock_operation(pg_temp.id(901),repeat('a',64))$q$,'42501','authenticated internal write is denied');
reset role;
select count(*) as assertions_passed, array_agg(name order by name) as checks from food_review_checks;
rollback;
