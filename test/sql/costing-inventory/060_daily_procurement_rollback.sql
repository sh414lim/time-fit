-- Disposable or explicitly rollback-only QA. No committed fixture records.
begin;
do $$
declare org uuid:=current_setting('timefit_food.uat_org')::uuid;actor uuid:=auth.uid();passed jsonb:='[]';r jsonb;d jsonb;payload jsonb;cmd jsonb;supplier uuid;loc uuid;loc2 uuid;item uuid;iv uuid;src uuid;doc uuid;sl uuid;pid uuid;cnt uuid;ins uuid;il uuid;rid uuid;v_rev text;v_before bigint;v_initial bigint;v_seq text;v_qty numeric;v_policy uuid;conn uuid;j jsonb;job_result jsonb;
begin
 assert actor is not null;
 select count(*) into v_initial from public.timefit_user_food_stock_operations where organization_id=org;
 select coalesce(max(ledger_seq),0)::text into v_seq from public.timefit_user_food_stock_operations where organization_id=org and status='posted';
 assert not has_function_privilege('anon','public.timefit_food_procurement_command(uuid,text,jsonb,uuid)','execute');
 assert not has_function_privilege('service_role','public.timefit_food_procurement_command(uuid,text,jsonb,uuid)','execute');
 assert not has_function_privilege('authenticated','public.timefit_food_supplier_worker(text,jsonb)','execute');
 assert not has_function_privilege('authenticated','timefit_food_private.proc_price_for(uuid,uuid,uuid,uuid)','execute');
 assert not has_function_privilege('authenticated','timefit_food_private.admin_workspace_before_procurement(uuid)','execute');
 assert not has_table_privilege('authenticated','public.timefit_user_food_receipt_inspections','insert');
 passed:=passed||'"role and helper boundaries"'::jsonb;
 r:=public.timefit_food_admin_command(org,'supplier.save',jsonb_build_object('name','QA supplier '||gen_random_uuid()),gen_random_uuid());supplier:=(r->>'id')::uuid;
 r:=public.timefit_food_admin_command(org,'location.save',jsonb_build_object('name','QA place A '||gen_random_uuid()),gen_random_uuid());loc:=(r->>'id')::uuid;
 r:=public.timefit_food_admin_command(org,'location.save',jsonb_build_object('name','QA place B '||gen_random_uuid()),gen_random_uuid());loc2:=(r->>'id')::uuid;
 r:=public.timefit_food_admin_command(org,'item.save',jsonb_build_object('name','QA flour '||gen_random_uuid(),'kind','raw','baseUnit','g','yieldPercent','100'),gen_random_uuid());item:=(r->>'id')::uuid;
 select id into iv from public.timefit_user_food_item_versions where item_id=item and organization_id=org order by version desc limit 1;
 -- Source-only metadata contains no financial or stock facts.
 insert into public.timefit_user_food_procurement_sources(organization_id,source_kind,provider,account_scope,external_key,external_revision,occurred_at)
 values(org,'supplier_delivery','qa_official','QA:A','delivery-A','1',clock_timestamp()) returning id into src;
 insert into public.timefit_user_food_procurement_source_lines(organization_id,source_id,line_key,name_raw,quantity_raw,unit_raw,normalized_candidate)
 values(org,src,'L1','QA flour','10','pack',jsonb_build_object('schemaVersion','procurement-v1','supplierId',supplier,'locationId',loc,'date',(clock_timestamp() at time zone 'Asia/Seoul')::date,'line',jsonb_build_object('productCode','FLOUR','netAmount','30','vatAmount','3'))) returning id into sl;
 doc:=timefit_food_private.proc_register_source(src);
 r:=public.timefit_food_procurement_read(org,'daily',jsonb_build_object('locationId',loc));assert jsonb_array_length(r->'documents')=1;
 assert (select count(*) from public.timefit_user_food_stock_operations where organization_id=org)=v_initial;
 passed:=passed||'"source collection does not post stock or price"'::jsonb;
 r:=public.timefit_food_admin_command(org,'count.save',jsonb_build_object('locationId',loc,'countKind','opening','countedAt',clock_timestamp()-interval '1 minute','capturedLedgerSequence',v_seq,'lines',jsonb_build_array(jsonb_build_object('itemId',item,'quantity','0','condition','available'))),gen_random_uuid());cnt:=(r->>'id')::uuid;
 perform public.timefit_food_admin_command(org,'count.apply',jsonb_build_object('id',cnt,'revision','0'),gen_random_uuid());
 payload:=jsonb_build_object('documentId',doc,'expectedSourceRevision','1','deliveryNumber','REAL-A','receivedAt',clock_timestamp()-interval '10 seconds','lines',jsonb_build_array(jsonb_build_object('sourceLineId',sl,'lineKey','L1','itemId',item,'itemVersionId',iv,'itemRevision','0','baseUnit','g','baseQuantityPerPack','1','deliveredBaseQuantity','10','acceptedTargetBaseQuantity','8','rejectedTargetBaseQuantity','0','resolution','accept')));
 rid:=gen_random_uuid();r:=public.timefit_food_procurement_command(org,'inspection.save',payload,rid);ins:=(r->>'id')::uuid;il:=(r->'lines'->0->>'id')::uuid;assert il is not null;
 assert (public.timefit_food_procurement_command(org,'inspection.save',payload,rid)->>'replayed')::boolean;
 begin perform public.timefit_food_procurement_command(org,'inspection.save',payload||jsonb_build_object('deliveryNumber','DIFFERENT'),rid);raise exception 'EXPECTED_IDEMPOTENCY';exception when others then if sqlerrm<>'IDEMPOTENCY_INPUT_CONFLICT' then raise;end if;end;
 passed:=passed||'"idempotent saves and conflicting retry rejection"'::jsonb;
 cmd:=jsonb_build_object('inspectionId',ins,'expectedRevision',r->>'revision','expectedSourceRevision','1','lineIds',jsonb_build_array(il),'acknowledged',true);
 r:=public.timefit_food_procurement_command(org,'inspection.confirm',cmd,gen_random_uuid());
 select sum(quantity) into v_qty from public.timefit_user_food_stock_balances where organization_id=org and item_id=item and location_id=loc;assert v_qty=8;
 select count(*) into v_before from public.timefit_user_food_stock_operations where organization_id=org;
 cmd:=jsonb_set(cmd,'{expectedRevision}',r->'revision');r:=public.timefit_food_procurement_command(org,'inspection.confirm',cmd,gen_random_uuid());
 assert (r->>'alreadyApplied')::boolean;assert (select count(*) from public.timefit_user_food_stock_operations where organization_id=org)=v_before;
 passed:=passed||'"target eight twice posts only eight"'::jsonb;
 payload:=payload||jsonb_build_object('inspectionId',ins,'expectedRevision',r->>'revision');payload:=jsonb_set(payload,'{lines,0,acceptedTargetBaseQuantity}','"10"');
 r:=public.timefit_food_procurement_command(org,'inspection.save',payload,gen_random_uuid());cmd:=jsonb_set(cmd,'{expectedRevision}',r->'revision');r:=public.timefit_food_procurement_command(org,'inspection.confirm',cmd,gen_random_uuid());
 select sum(quantity) into v_qty from public.timefit_user_food_stock_balances where organization_id=org and item_id=item and location_id=loc;assert v_qty=10;
 assert (r->'affectedLines'->0->>'deltaBaseQuantity')='2';passed:=passed||'"target ten adds only the outstanding two"'::jsonb;
 begin
  payload:=payload-'inspectionId'-'expectedRevision';payload:=jsonb_set(payload,'{deliveryNumber}','"OTHER-NUMBER"');r:=public.timefit_food_procurement_command(org,'inspection.save',payload,gen_random_uuid());
  perform public.timefit_food_procurement_command(org,'inspection.confirm',jsonb_build_object('inspectionId',r->>'id','expectedRevision',r->>'revision','expectedSourceRevision','1','lineIds',jsonb_build_array(r->'lines'->0->>'id'),'acknowledged',true),gen_random_uuid());raise exception 'EXPECTED_TOTAL_CAP';
 exception when others then if sqlerrm<>'RECEIPT_QUANTITY_EXCEEDED' then raise;end if;end;
 passed:=passed||'"different delivery number cannot duplicate a snapshot"'::jsonb;
 begin perform public.timefit_food_procurement_command(org,'inspection.confirm',cmd-'acknowledged',gen_random_uuid());raise exception 'EXPECTED_ACK';exception when others then if sqlerrm<>'INVALID_INPUT' then raise;end if;end;
 passed:=passed||'"explicit acknowledgement required"'::jsonb;
 assert not exists(select 1 from public.timefit_user_food_price_events where organization_id=org and item_id=item);
 passed:=passed||'"quantity confirmation never confirms price"'::jsonb;
 -- Confirm a reviewed price without another receipt.
 r:=public.timefit_food_admin_command(org,'purchase.save',jsonb_build_object('supplierId',supplier,'locationId',loc,'documentNumber','QA price A '||gen_random_uuid(),'documentDate',(clock_timestamp() at time zone 'Asia/Seoul')::date,'taxBasis','gross','lines',jsonb_build_array(jsonb_build_object('itemId',item,'quantity','10','amount','30'))),gen_random_uuid());pid:=(r->>'id')::uuid;
 select count(*) into v_before from public.timefit_user_food_stock_operations where organization_id=org;
 r:=public.timefit_food_procurement_command(org,'price.confirm',jsonb_build_object('purchaseId',pid,'expectedRevision','0','locationId',loc,'taxBasis','gross','effectiveBusinessDate',(clock_timestamp() at time zone 'Asia/Seoul')::date,'acknowledged',true),gen_random_uuid());
 assert (select count(*) from public.timefit_user_food_stock_operations where organization_id=org)=v_before;
 assert timefit_food_private.proc_price_for(org,item,null) is null;
 r:=public.timefit_food_admin_workspace(org);select x into d from jsonb_array_elements(r->'items') x where x->>'id'=item::text;assert d->'price'='null'::jsonb;
 assert timefit_food_private.proc_price_for(org,item,loc)->>'amount'='30';
 assert timefit_food_private.proc_price_for(org,item,loc2) is null;
 passed:=passed||'"price only does not post stock and stays within its workplace"'::jsonb;
 r:=public.timefit_food_admin_command(org,'purchase.save',jsonb_build_object('supplierId',supplier,'locationId',loc2,'documentNumber','QA price B '||gen_random_uuid(),'documentDate',(clock_timestamp() at time zone 'Asia/Seoul')::date,'taxBasis','gross','lines',jsonb_build_array(jsonb_build_object('itemId',item,'quantity','10','amount','40'))),gen_random_uuid());
 perform public.timefit_food_procurement_command(org,'price.confirm',jsonb_build_object('purchaseId',r->>'id','expectedRevision','0','locationId',loc2,'taxBasis','gross','effectiveBusinessDate',(clock_timestamp() at time zone 'Asia/Seoul')::date,'acknowledged',true),gen_random_uuid());
 assert timefit_food_private.proc_price_for(org,item,loc)->>'amount'='30';assert timefit_food_private.proc_price_for(org,item,loc2)->>'amount'='40';
 r:=public.timefit_food_admin_workspace_at_location(org,loc);select x into d from jsonb_array_elements(r->'items') x where x->>'id'=item::text;assert d->'price'->>'amount'='30';
 passed:=passed||'"same ingredient has separate A and B prices in workspace"'::jsonb;
 -- No service identity may call an administrator command.
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.timefit_food_procurement_read(org,'daily','{}');raise exception 'EXPECTED_SCOPE';exception when others then if sqlerrm<>'SCOPE_FORBIDDEN' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 passed:=passed||'"unrelated user is denied even with a valid organization ID"'::jsonb;

 insert into public.timefit_user_food_supplier_connections(organization_id,supplier_id,provider,provider_account_key,credential_ref,allowed_scopes,status)
 values(org,supplier,'qa_official','QA-account','configuration:qa-only',array['supplier_delivery'],'pending') returning id into conn;
 begin perform public.timefit_food_procurement_command(org,'sync.enqueue',jsonb_build_object('connectionId',conn,'lookbackDays',7),gen_random_uuid());raise exception 'EXPECTED_SETUP';exception when others then if sqlerrm<>'SUPPLIER_SETUP_REQUIRED' then raise;end if;end;
 insert into public.timefit_user_food_supplier_connection_sites(organization_id,connection_id,external_site_key,location_id) values(org,conn,'site-A',loc),(org,conn,'site-B',loc2);
 update public.timefit_user_food_supplier_connections set status='active' where id=conn;
 r:=public.timefit_food_procurement_command(org,'schedule.save',jsonb_build_object('connectionId',conn,'expectedRevision','0','enabled',false,'localRunTime','06:00','lookbackDays',7),gen_random_uuid());assert not (r->>'enabled')::boolean;
 r:=public.timefit_food_procurement_read(org,'settings','{}');assert not (r::text like '%configuration:qa-only%');
 rid:=gen_random_uuid();r:=public.timefit_food_procurement_command(org,'sync.enqueue',jsonb_build_object('connectionId',conn,'lookbackDays',7),rid);
 assert (r->>'jobCount')::integer=2;assert (public.timefit_food_procurement_command(org,'sync.enqueue',jsonb_build_object('connectionId',conn,'lookbackDays',7),rid)->>'replayed')::boolean;
 passed:=passed||'"inactive connections denied, settings hide credentials, scoped jobs deduplicate"'::jsonb;
 perform set_config('request.jwt.claim.role','service_role',true);
 j:=public.timefit_food_supplier_worker('claim','{}')->'job';assert j->>'leaseToken' is not null;
 begin perform public.timefit_food_supplier_worker('complete',jsonb_build_object('jobId',j->>'id','leaseToken',gen_random_uuid(),'documents','[]'::jsonb));raise exception 'EXPECTED_LEASE';exception when others then if sqlerrm<>'LEASE_CONFLICT' then raise;end if;end;
 job_result:=public.timefit_food_supplier_worker('complete',jsonb_build_object('jobId',j->>'id','leaseToken',j->>'leaseToken','documents',jsonb_build_array(jsonb_build_object('externalKey','QA-official-delivery','documentDate',(clock_timestamp() at time zone 'Asia/Seoul')::date,'sourceKind','supplier_delivery','lines',jsonb_build_array(jsonb_build_object('lineKey','API-1','productCode','FLOUR','name','QA official flour','quantity','10','unit','pack','packText','1g/pack','netAmount','30','vatAmount','3'))))));
 assert job_result->>'insertedDocuments'='1';
 j:=public.timefit_food_supplier_worker('claim','{}')->'job';perform public.timefit_food_supplier_worker('fail',jsonb_build_object('jobId',j->>'id','leaseToken',j->>'leaseToken','errorCode','SUPPLIER_SETUP_REQUIRED'));
 perform set_config('request.jwt.claim.role','authenticated',true);
 assert (select last_success_at from public.timefit_user_food_supplier_connections where id=conn) is null;
 assert exists(select 1 from public.timefit_user_food_supplier_sync_runs where connection_id=conn and status='partial');
 passed:=passed||'"leased official source staging is bounded and partial runs do not advance success"'::jsonb;
 assert (select sum(quantity) from public.timefit_user_food_stock_balances where organization_id=org and item_id=item and location_id=loc)=10;
 assert (select count(*) from public.timefit_user_food_price_events where item_id=item and organization_id=org)=2;
 passed:=passed||'"worker collection never adds inventory or price events"'::jsonb;
 perform set_config('timefit_food.procurement_result',jsonb_build_object('passed',jsonb_array_length(passed),'checks',passed)::text,true);
end $$;
select current_setting('timefit_food.procurement_result')::jsonb as result;
rollback;
