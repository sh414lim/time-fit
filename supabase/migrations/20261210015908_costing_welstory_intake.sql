-- Authenticated administrator intake of Welstory response files. No credentials,
-- remote login, scheduled sync, price confirmation, or stock writes are enabled.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

alter table public.timefit_user_food_purchase_documents add column procurement_source_id uuid,
  add foreign key(procurement_source_id,organization_id) references public.timefit_user_food_procurement_sources(id,organization_id) on delete restrict;
create unique index food_purchase_procurement_source on public.timefit_user_food_purchase_documents(organization_id,procurement_source_id) where procurement_source_id is not null;
create index food_purchase_procurement_tenant_fk on public.timefit_user_food_purchase_documents(procurement_source_id,organization_id) where procurement_source_id is not null;

create function timefit_food_private.welstory_purchase_identity()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.procurement_source_id is not null and
    (new.procurement_source_id is distinct from old.procurement_source_id or new.supplier_id is distinct from old.supplier_id
     or new.location_id is distinct from old.location_id or new.document_date is distinct from old.document_date
     or new.business_key is distinct from old.business_key) then raise exception 'WELSTORY_SOURCE_FIXED';end if;
  return new;
end $$;
create trigger food_welstory_purchase_identity before update on public.timefit_user_food_purchase_documents for each row execute function timefit_food_private.welstory_purchase_identity();

create function timefit_food_private.welstory_validate(p_doc jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare r jsonb;s jsonb;k text;v_day date;v_net numeric:=0;v_tax numeric:=0;v_n numeric;v_t numeric;v_keys text[]:='{}';v_key text;
begin
  if jsonb_typeof(p_doc) is distinct from 'object' or p_doc-array['companyCode','siteCode','date','rows','summaries']<>'{}'::jsonb
     or jsonb_typeof(p_doc->'companyCode') is distinct from 'string' or jsonb_typeof(p_doc->'siteCode') is distinct from 'string' or jsonb_typeof(p_doc->'date') is distinct from 'string'
     or p_doc->>'companyCode'!~'^[0-9]{6}$' or p_doc->>'siteCode'!~'^[0-9]{6}$'
     or p_doc->>'date'!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then raise exception 'WELSTORY_INPUT_INVALID';end if;
  v_day:=(p_doc->>'date')::date;
  if to_char(v_day,'YYYY-MM-DD') is distinct from p_doc->>'date'
     or jsonb_typeof(p_doc->'rows') is distinct from 'array' or jsonb_array_length(p_doc->'rows') not between 1 and 100
     or jsonb_typeof(p_doc->'summaries') is distinct from 'array' or jsonb_array_length(p_doc->'summaries') not between 1 and 20 then raise exception 'WELSTORY_INPUT_INVALID';end if;
  for r in select value from jsonb_array_elements(p_doc->'rows') loop
    if jsonb_typeof(r) is distinct from 'object' or r-array['stockincode','sellercode','cateringcode','amt','messroomcode','rejectcode','rejectqty','price','unitname','cust_no','store_typename','dimension','seq_no','materialname_s','stockinqty','tax','store_type','isduty','qualityyn','cust_seq_no','materialcode','orderqty','sellername','stockinday','sellermaterialcode']<>'{}'::jsonb
       or r->>'cateringcode' is distinct from p_doc->>'companyCode' or r->>'messroomcode' is distinct from p_doc->>'siteCode'
       or r->>'stockinday' is distinct from to_char(v_day,'YYYYMMDD') or r->>'materialcode'!~'^[0-9]{10}$'
       or r->>'sellercode'!~'^[0-9]{6}$' or r->>'seq_no'!~'^[1-9][0-9]{0,7}$' or r->>'cust_seq_no'!~'^[1-9][0-9]{0,7}$' then raise exception 'WELSTORY_INPUT_INVALID';end if;
    for k in select unnest(array['stockincode','sellercode','cateringcode','messroomcode','rejectcode','unitname','cust_no','store_typename','dimension','seq_no','materialname_s','store_type','isduty','qualityyn','cust_seq_no','materialcode','stockinday','sellermaterialcode']) loop
      if jsonb_typeof(r->k) is distinct from 'string' then raise exception 'WELSTORY_INPUT_INVALID';end if;
      perform timefit_food_private.admin_text(r->>k,case when k='dimension' then 1000 when k='materialname_s' then 200 when k in ('stockincode','rejectcode','isduty','qualityyn') then 8 when k in ('unitname','store_type') then 20 when k='cust_no' then 80 else 100 end);
    end loop;
    if r->'sellername' is distinct from 'null'::jsonb then
      if jsonb_typeof(r->'sellername') is distinct from 'string' then raise exception 'WELSTORY_INPUT_INVALID';end if;
      perform timefit_food_private.admin_text(r->>'sellername',200);
    end if;
    v_key:=concat_ws(':',r->>'cust_no',r->>'seq_no',r->>'cust_seq_no',r->>'materialcode',r->>'stockincode');
    if v_key=any(v_keys) then raise exception 'WELSTORY_INPUT_INVALID';end if;v_keys:=array_append(v_keys,v_key);
    v_n:=timefit_food_private.admin_number(r->'amt',false,4);v_t:=timefit_food_private.admin_number(r->'tax',false,4);
    if round(timefit_food_private.admin_number(r->'price',false,4)*timefit_food_private.admin_number(r->'stockinqty',false),4)<>v_n then raise exception 'WELSTORY_INPUT_INVALID';end if;
    perform timefit_food_private.admin_number(r->'orderqty',false);perform timefit_food_private.admin_number(r->'rejectqty',false);
    v_net:=v_net+v_n;v_tax:=v_tax+v_t;
  end loop;
  if (select count(distinct e->>'store_type') from jsonb_array_elements(p_doc->'rows') e)<>jsonb_array_length(p_doc->'summaries')
     or (select count(distinct e->>'store_type') from jsonb_array_elements(p_doc->'summaries') e)<>jsonb_array_length(p_doc->'summaries') then raise exception 'WELSTORY_INPUT_INVALID';end if;
  for s in select value from jsonb_array_elements(p_doc->'summaries') loop
    if jsonb_typeof(s) is distinct from 'object' or s-array['totalprice','purcamt','store_typename','purczerotaxamt','store_type','stockamt','purctaxamt','stockinday','taxamt']<>'{}'::jsonb
       or s->>'stockinday' is distinct from to_char(v_day,'YYYYMMDD') then raise exception 'WELSTORY_INPUT_INVALID';end if;
    for k in select unnest(array['stockinday','store_type','store_typename']) loop
      if jsonb_typeof(s->k) is distinct from 'string' then raise exception 'WELSTORY_INPUT_INVALID';end if;
      perform timefit_food_private.admin_text(s->>k,case when k='store_type' then 20 when k='stockinday' then 8 else 100 end);
    end loop;
    select sum((e->>'amt')::numeric),sum((e->>'tax')::numeric) into v_n,v_t from jsonb_array_elements(p_doc->'rows') e where e->>'store_type'=s->>'store_type';
    if v_n is null or timefit_food_private.admin_number(s->'stockamt',false,4)<>v_n or timefit_food_private.admin_number(s->'taxamt',false,4)<>v_t
       or timefit_food_private.admin_number(s->'totalprice',false,4)<>v_n+v_t
       or timefit_food_private.admin_number(s->'purcamt',false,4)+timefit_food_private.admin_number(s->'purctaxamt',false,4)+timefit_food_private.admin_number(s->'purczerotaxamt',false,4)<>v_n then raise exception 'WELSTORY_INPUT_INVALID';end if;
  end loop;
exception when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then raise exception 'WELSTORY_INPUT_INVALID';
end $$;

create function timefit_food_private.welstory_workspace(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform timefit_food_private.admin_assert(p_org);
  return jsonb_build_object('organizationId',p_org,'totalSources',(select count(*) from public.timefit_user_food_procurement_sources where organization_id=p_org and provider='welstory_doremi_response'),
    'sources',coalesce((select jsonb_agg(j order by imported_at desc,id) from (
      select s.id,s.imported_at,jsonb_build_object('id',s.id,'status',s.status,'importedAt',s.imported_at,'contentHash',s.content_sha256,
        'supplierId',meta.normalized_candidate->'supplierId','locationId',meta.normalized_candidate->'locationId',
        'document',jsonb_build_object('companyCode',meta.normalized_candidate->'companyCode','siteCode',meta.normalized_candidate->'siteCode','date',meta.normalized_candidate->'date','summaries',meta.normalized_candidate->'summaries',
          'rows',(select jsonb_agg(l.normalized_candidate->'line' order by l.line_key) from public.timefit_user_food_procurement_source_lines l where l.organization_id=p_org and l.source_id=s.id)),
        'purchaseId',(select d.id from public.timefit_user_food_purchase_documents d join public.timefit_user_food_procurement_sources original on original.organization_id=d.organization_id and original.id=d.procurement_source_id
          where d.organization_id=p_org and original.provider=s.provider and original.account_scope=s.account_scope and original.external_key=s.external_key order by d.id limit 1)) j
      from public.timefit_user_food_procurement_sources s
      cross join lateral (select normalized_candidate from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=s.id order by line_key limit 1) meta
      where s.organization_id=p_org and s.provider='welstory_doremi_response' order by s.imported_at desc,s.id limit 50
    ) limited),'[]'::jsonb));
end $$;

create function timefit_food_private.welstory_command(p_org uuid,p_action text,p_payload jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x jsonb;doc jsonb;r jsonb;line jsonb;meta jsonb;candidate jsonb;v_source uuid;v_supplier uuid;v_location uuid;v_id uuid;v_item uuid;v_iv uuid;
  v_hash text;v_content text;v_scope text;v_external text;v_key text;v_n integer;v_qty numeric;v_factor numeric;v_amount numeric;
  v_doc public.timefit_user_food_purchase_documents;v_s public.timefit_user_food_procurement_sources;v_c public.timefit_user_food_admin_commands;
  v_material public.timefit_user_food_items;v_lines jsonb;v_result jsonb;v_basis text;
begin
  perform timefit_food_private.admin_assert(p_org);
  if p_action='list' then return timefit_food_private.welstory_workspace(p_org);end if;
  if p_request is null or p_action is null or p_action not in ('stage','draft') or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>1000000 then raise exception 'WELSTORY_INPUT_INVALID';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||p_org::text,0));
  v_hash:=encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object('action','welstory.'||p_action,'payload',p_payload)::text,'UTF8')),'hex');
  select * into v_c from public.timefit_user_food_admin_commands where id=p_request;
  if found then
    if v_c.organization_id<>p_org or v_c.actor_user_id<>auth.uid() or v_c.request_sha256<>v_hash then raise exception 'IDEMPOTENCY_INPUT_CONFLICT';end if;
    return timefit_food_private.welstory_workspace(p_org);
  end if;
  if p_action='stage' then
    if p_payload-array['documents']<>'{}'::jsonb or jsonb_typeof(p_payload->'documents') is distinct from 'array' or jsonb_array_length(p_payload->'documents') not between 1 and 10 then raise exception 'WELSTORY_INPUT_INVALID';end if;
    for x in select value from jsonb_array_elements(p_payload->'documents') loop
      if x-array['document','supplierId','locationId']<>'{}'::jsonb then raise exception 'WELSTORY_INPUT_INVALID';end if;
      doc:=x->'document';perform timefit_food_private.welstory_validate(doc);
      v_supplier:=(x->>'supplierId')::uuid;v_location:=(x->>'locationId')::uuid;
      if not exists(select 1 from public.timefit_user_food_suppliers where id=v_supplier and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'SUPPLIER_INVALID';end if;
      if not exists(select 1 from public.timefit_user_food_stock_locations where id=v_location and organization_id=p_org and status='active' and data_origin<>'sample') then raise exception 'LOCATION_INVALID';end if;
      -- Canonical row order makes an identical re-export idempotent.
      doc:=jsonb_set(doc,'{rows}',(select jsonb_agg(e order by concat_ws(':',e->>'cust_no',e->>'seq_no',e->>'cust_seq_no',e->>'materialcode',e->>'stockincode')) from jsonb_array_elements(doc->'rows') e));
      doc:=jsonb_set(doc,'{summaries}',(select jsonb_agg(e order by e->>'store_type') from jsonb_array_elements(doc->'summaries') e));
      v_content:=encode(pg_catalog.sha256(pg_catalog.convert_to(doc::text,'UTF8')),'hex');v_scope:=(doc->>'companyCode')||':'||(doc->>'siteCode');v_external:='stockin:'||(doc->>'date');
      select id into v_source from public.timefit_user_food_procurement_sources where organization_id=p_org and provider='welstory_doremi_response' and account_scope=v_scope and external_key=v_external and external_revision=v_content;
      if v_source is not null then
        select normalized_candidate into meta from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=v_source limit 1;
        if meta->>'supplierId' is distinct from v_supplier::text or meta->>'locationId' is distinct from v_location::text then raise exception 'WELSTORY_MAPPING_CONFLICT';end if;
      else
        insert into public.timefit_user_food_procurement_sources(organization_id,source_kind,provider,account_scope,external_key,external_revision,content_sha256,occurred_at,status,extractor_version)
          values(p_org,'supplier_delivery','welstory_doremi_response',v_scope,v_external,v_content,v_content,((doc->>'date')::date::timestamp at time zone 'Asia/Seoul'),'review_required','welstory-response-v1') returning id into v_source;
        for r in select value from jsonb_array_elements(doc->'rows') loop
          v_key:=concat_ws(':',r->>'cust_no',r->>'seq_no',r->>'cust_seq_no',r->>'materialcode',r->>'stockincode');
          insert into public.timefit_user_food_procurement_source_lines(organization_id,source_id,line_key,name_raw,quantity_raw,unit_raw,normalized_candidate,validation_codes)
          values(p_org,v_source,v_key,r->>'materialname_s',r->>'stockinqty',r->>'unitname',
            jsonb_build_object('transport','response_file','companyCode',doc->'companyCode','siteCode',doc->'siteCode','date',doc->'date','summaries',doc->'summaries','supplierId',v_supplier,'locationId',v_location,'line',r),array['ADMIN_REVIEW_REQUIRED']);
        end loop;
      end if;v_id:=v_source;
    end loop;
  else
    if p_payload-array['sourceId','taxBasis','acknowledged','lines']<>'{}'::jsonb or p_payload->'acknowledged' is distinct from 'true'::jsonb
       or p_payload->>'taxBasis' is null or p_payload->>'taxBasis' not in ('net','gross') or jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 100 then raise exception 'WELSTORY_INPUT_INVALID';end if;
    v_source:=(p_payload->>'sourceId')::uuid;v_basis:=p_payload->>'taxBasis';
    select * into v_s from public.timefit_user_food_procurement_sources where id=v_source and organization_id=p_org and provider='welstory_doremi_response' for update;
    if not found then raise exception 'NOT_FOUND';end if;
    if v_s.status not in ('review_required','matched') then raise exception 'WELSTORY_INPUT_INVALID';end if;
    if exists(select 1 from public.timefit_user_food_purchase_documents d join public.timefit_user_food_procurement_sources original on original.id=d.procurement_source_id and original.organization_id=d.organization_id
      where d.organization_id=p_org and original.provider=v_s.provider and original.account_scope=v_s.account_scope and original.external_key=v_s.external_key) then raise exception 'WELSTORY_SNAPSHOT_CONFLICT';end if;
    select normalized_candidate into meta from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=v_source order by line_key limit 1;
    v_supplier:=(meta->>'supplierId')::uuid;v_location:=(meta->>'locationId')::uuid;v_lines:='[]'::jsonb;
    if jsonb_array_length(p_payload->'lines')<>(select count(*) from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=v_source)
       or (select count(distinct e->>'lineKey') from jsonb_array_elements(p_payload->'lines') e)<>jsonb_array_length(p_payload->'lines') then raise exception 'WELSTORY_INPUT_INVALID';end if;
    for line in select value from jsonb_array_elements(p_payload->'lines') loop
      if line-array['lineKey','itemId','itemRevision','name','baseUnit','baseQuantityPerPack']<>'{}'::jsonb or line->>'baseUnit' not in ('g','mL','ea') then raise exception 'WELSTORY_INPUT_INVALID';end if;
      select normalized_candidate->'line' into r from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=v_source and line_key=line->>'lineKey';
      if r is null then raise exception 'WELSTORY_INPUT_INVALID';end if;
      if r->>'stockincode'<>'N' or r->>'rejectcode'<>'00' or (r->>'rejectqty')::numeric<>0 or (r->>'stockinqty')::numeric<=0 then raise exception 'WELSTORY_RETURN_REVIEW_REQUIRED';end if;
      v_factor:=timefit_food_private.admin_number(line->'baseQuantityPerPack',true);v_qty:=(r->>'stockinqty')::numeric*v_factor;
      if (v_qty::timefit_food_private.quantity)::numeric<>v_qty then raise exception 'WELSTORY_UNIT_REVIEW_REQUIRED';end if;
      if nullif(line->>'itemId','') is null then
        v_result:=public.timefit_food_admin_command(p_org,'item.save',jsonb_build_object('name',timefit_food_private.admin_text(line->>'name',200),'kind','raw','baseUnit',line->>'baseUnit','yieldPercent','100','price',null,'notes','웰스토리 품목 '||(r->>'materialcode')||' · '||(r->>'dimension')),gen_random_uuid());v_item:=(v_result->>'id')::uuid;
      else
        v_item:=(line->>'itemId')::uuid;
        select * into v_material from public.timefit_user_food_items where id=v_item and organization_id=p_org and status='active' and kind in ('raw','packaging') and data_origin<>'sample';
        if not found or v_material.base_unit is distinct from line->>'baseUnit' then raise exception 'WELSTORY_UNIT_REVIEW_REQUIRED';end if;
        perform timefit_food_private.admin_revision(line->'itemRevision',v_material.revision);
      end if;
      v_amount:=(r->>'amt')::numeric+case when v_basis='gross' then (r->>'tax')::numeric else 0 end;
      v_lines:=v_lines||jsonb_build_array(jsonb_build_object('itemId',v_item,'quantity',(v_qty::timefit_food_private.quantity)::text,'amount',v_amount::text));
    end loop;
    v_result:=public.timefit_food_admin_command(p_org,'purchase.save',jsonb_build_object('supplierId',v_supplier,'locationId',v_location,'documentNumber','welstory:'||v_s.account_scope||':'||(meta->>'date'),'documentDate',meta->>'date','taxBasis',v_basis,'notes','웰스토리 일별 입고 응답 자료 · 원본 재료·포장 환산 검토 후 작성 · 매입·실제 입고 별도 확정','lines',v_lines),gen_random_uuid());v_id:=(v_result->>'id')::uuid;
    update public.timefit_user_food_purchase_documents set procurement_source_id=v_source,document_kind='delivery' where organization_id=p_org and id=v_id;
    v_n:=0;
    for line in select value from jsonb_array_elements(p_payload->'lines') loop
      v_n:=v_n+1;
      select normalized_candidate->'line',id into r,v_item from public.timefit_user_food_procurement_source_lines where organization_id=p_org and source_id=v_source and line_key=line->>'lineKey';
      update public.timefit_user_food_purchase_lines set primary_source_line_id=v_item,pack_quantity=(r->>'stockinqty')::numeric,base_quantity_per_pack=(line->>'baseQuantityPerPack')::numeric,purchase_unit_snapshot=r->>'unitname',net_goods_amount=(r->>'amt')::numeric,vat_amount=(r->>'tax')::numeric,
        tax_type=case r->>'isduty' when '1' then 'taxable' when '0' then 'tax_free' else 'unknown' end where organization_id=p_org and purchase_document_id=v_id and line_number=v_n;
    end loop;
    update public.timefit_user_food_procurement_sources set status='matched' where organization_id=p_org and id=v_source;
  end if;
  insert into public.timefit_user_food_audit_events(organization_id,actor_kind,actor_user_id,action,subject_type,subject_id,request_id,safe_details)
    values(p_org,'user',auth.uid(),'welstory.'||p_action,case when p_action='stage' then 'procurement_source' else 'purchase' end,v_id,p_request::text,jsonb_build_object('transport','response_file'));
  insert into public.timefit_user_food_admin_commands(id,organization_id,actor_user_id,action,request_sha256,result)
    values(p_request,p_org,auth.uid(),'welstory.'||p_action,v_hash,jsonb_build_object('organizationId',p_org,'id',v_id,'action','welstory.'||p_action));
  return timefit_food_private.welstory_workspace(p_org);
end $$;

create function public.timefit_food_welstory(p_organization_id uuid,p_action text,p_payload jsonb,p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select timefit_food_private.welstory_command(p_organization_id,p_action,p_payload,p_request_id);
$$;
revoke all on function timefit_food_private.welstory_purchase_identity() from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.welstory_validate(jsonb) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.welstory_workspace(uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.welstory_command(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
revoke all on function public.timefit_food_welstory(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.welstory_command(uuid,text,jsonb,uuid) to authenticated;
grant execute on function public.timefit_food_welstory(uuid,text,jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
