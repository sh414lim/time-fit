-- R5 INTERNAL REFERENCE FUNCTIONS. No client/service EXECUTE grants.
-- Production needs the scoped, user-bound command wrappers listed in doc 161.
begin;

create function timefit_food_private.post_stock_operation(p_operation_id uuid, p_request_sha256 text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_org uuid; v_op public.timefit_user_food_stock_operations;
  v_seq bigint; v_user uuid := auth.uid();
begin
  select organization_id into v_org from public.timefit_user_food_stock_operations where id=p_operation_id;
  if v_org is null then raise exception 'STOCK_OPERATION_NOT_FOUND'; end if;
  -- One organization lock serializes posting, count application and graph
  -- publication in the MVP. No mutable caller-supplied advisory lock key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
  select * into v_op from public.timefit_user_food_stock_operations
    where id=p_operation_id and organization_id=v_org for update;
  if v_op.request_sha256 is distinct from p_request_sha256 then raise exception 'IDEMPOTENCY_INPUT_CONFLICT'; end if;
  if v_op.status='posted' then return v_op.id; end if;
  perform timefit_food_private.assert_pilot_enabled(v_org,true);
  if (v_user is not null and (v_op.actor_kind<>'user' or v_op.actor_user_id is distinct from v_user))
    or (v_user is null and v_op.actor_kind='user') then raise exception 'STOCK_ACTOR_MISMATCH'; end if;
  if v_op.operation_kind in ('return_supplier','return_customer','correction','reversal') then
    raise exception 'STOCK_KIND_REQUIRES_SPECIALIZED_COMMAND';
  end if;
  if not exists(select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org) then
    raise exception 'STOCK_OPERATION_EMPTY';
  end if;
  if exists(select 1 from public.timefit_user_food_stock_period_locks where organization_id=v_org and v_op.effective_at<locked_before) then
    raise exception 'STOCK_PERIOD_LOCKED';
  end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org
      and (v_op.effective_at<p.tracked_from or p.status<>'active')
  ) then raise exception 'STOCK_BEFORE_CUTOVER_OR_POLICY_PAUSED'; end if;
  if v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org and v_op.effective_at<=p.last_counted_at
  ) then raise exception 'STOCK_LATE_MOVE_REQUIRES_RECONCILIATION'; end if;
  if v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta=0
  ) then raise exception 'STOCK_ZERO_MOVEMENT_INVALID'; end if;
  if v_op.operation_kind in ('receipt','return_customer') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta<=0
  ) then raise exception 'STOCK_INBOUND_SIGN_INVALID'; end if;
  if v_op.operation_kind in ('waste','consume','sale','return_supplier') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta>=0
  ) then raise exception 'STOCK_OUTBOUND_SIGN_INVALID'; end if;
  if v_op.operation_kind in ('consume','sale','production') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(l.lot_id,l.item_id,l.organization_id)
    where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta<0
      and (l.condition='held' or lot.expires_at<=v_op.effective_at)
  ) then raise exception 'STOCK_UNUSABLE_LOT'; end if;

  if v_op.operation_kind='receipt' then
    if not exists(select 1 from public.timefit_user_food_receipts r where r.id=v_op.receipt_id
      and r.organization_id=v_org and r.status='confirmed' and r.received_at=v_op.effective_at)
      or exists(select 1 from public.timefit_user_food_stock_operation_lines l
        join public.timefit_user_food_receipts r on r.id=v_op.receipt_id and r.organization_id=l.organization_id
        where l.operation_id=v_op.id and l.organization_id=v_org and (l.location_id<>r.location_id or l.receipt_line_id is null))
      or exists (
        select 1 from
          (select id,item_id,received_base_quantity from public.timefit_user_food_receipt_lines where receipt_id=v_op.receipt_id and organization_id=v_org) expected
        full join
          (select receipt_line_id,item_id,sum(quantity_delta) qty from public.timefit_user_food_stock_operation_lines
           where operation_id=v_op.id and organization_id=v_org group by receipt_line_id,item_id) actual
        on actual.receipt_line_id=expected.id and actual.item_id=expected.item_id
        where actual.qty is distinct from expected.received_base_quantity
      ) then raise exception 'STOCK_RECEIPT_QUANTITY_MISMATCH'; end if;
  end if;
  if v_op.operation_kind='production' then
    if not exists (
      select 1 from public.timefit_user_food_prep_batches b
      join public.timefit_user_food_recipe_versions r on r.id=b.recipe_version_id and r.organization_id=b.organization_id
      where b.id=v_op.prep_batch_id and b.organization_id=v_org and r.status='published'
        and r.stock_mode='tracked' and b.made_at=v_op.effective_at
        and b.actual_output_quantity=(select sum(quantity_delta) from public.timefit_user_food_stock_operation_lines
          where operation_id=v_op.id and organization_id=v_org and quantity_delta>0)
    ) or exists (
      select 1 from public.timefit_user_food_stock_operation_lines l
      join public.timefit_user_food_prep_batches b on b.id=v_op.prep_batch_id and b.organization_id=l.organization_id
      where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta>0
        and (l.item_id<>b.output_item_id or l.lot_id<>b.output_lot_id or l.condition<>'available')
    ) or not exists(select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org and quantity_delta<0)
    then raise exception 'STOCK_PRODUCTION_OUTPUT_INVALID'; end if;
  end if;
  if v_op.operation_kind='sale' and not exists (
    select 1 from public.timefit_user_food_sales_cost_facts c
    join public.timefit_user_food_sales_line_facts s on s.id=c.sales_line_id and s.organization_id=c.organization_id
    where c.id=v_op.sales_cost_fact_id and c.organization_id=v_org
      and c.action='consume' and s.event_kind in ('completed','amended')
  ) then raise exception 'STOCK_SALE_CONSUMPTION_FACT_REQUIRED'; end if;
  if v_op.operation_kind='transfer' and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
      group by item_id,lot_id,condition having sum(quantity_delta)<>0 or count(distinct location_id)<>2
  ) then raise exception 'STOCK_TRANSFER_NOT_BALANCED'; end if;
  if v_op.operation_kind='hold' and exists (
    select 1 from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
      group by item_id,lot_id,location_id having sum(quantity_delta)<>0 or count(distinct condition)<>2
  ) then raise exception 'STOCK_HOLD_NOT_BALANCED'; end if;

  if not v_op.allow_shortage and v_op.operation_kind not in ('opening_count','count_adjustment') and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(l.item_id,l.location_id,l.organization_id)
    left join public.timefit_user_food_stock_balances b
      on (b.organization_id,b.item_id,b.location_id,b.lot_id,b.condition)=(l.organization_id,l.item_id,l.location_id,l.lot_id,l.condition)
    where l.operation_id=v_op.id and l.organization_id=v_org and l.quantity_delta<0
      and (p.opening_operation_id is null or coalesce(b.quantity,0)+l.quantity_delta<0)
  ) then raise exception 'STOCK_OPENING_REQUIRED_OR_INSUFFICIENT'; end if;
  if v_op.operation_kind in ('receipt','production','sale','opening_count','count_adjustment') and not exists (
    select 1 from public.timefit_user_food_stock_source_bindings where operation_id=v_op.id and organization_id=v_org
      and request_sha256=v_op.request_sha256
  ) then raise exception 'STOCK_SOURCE_BINDING_REQUIRED'; end if;

  v_seq := nextval('timefit_food_private.stock_ledger_seq'::regclass);
  perform pg_catalog.set_config('timefit_food.posting_operation',v_op.id::text,true);
  update public.timefit_user_food_stock_operations set status='posted',posted_at=clock_timestamp(),ledger_seq=v_seq
    where id=v_op.id and organization_id=v_org;
  perform pg_catalog.set_config('timefit_food.posting_operation','',true);
  insert into public.timefit_user_food_stock_balances as b
    (organization_id,item_id,location_id,lot_id,condition,quantity,last_ledger_seq)
  select organization_id,item_id,location_id,lot_id,condition,quantity_delta,v_seq
    from public.timefit_user_food_stock_operation_lines where operation_id=v_op.id and organization_id=v_org
  on conflict (organization_id,item_id,location_id,lot_id,condition) do update
    set quantity=b.quantity+excluded.quantity,last_ledger_seq=excluded.last_ledger_seq,revision=b.revision+1;
  update public.timefit_user_food_stock_item_policies p set revision=p.revision+1 where p.organization_id=v_org and exists (
    select 1 from public.timefit_user_food_stock_operation_lines l where l.operation_id=v_op.id
      and (l.item_id,l.location_id,l.organization_id)=(p.item_id,p.location_id,p.organization_id)
  );
  insert into public.timefit_user_food_audit_events
    (organization_id,actor_kind,actor_user_id,actor_ref,action,subject_type,subject_id,request_id,safe_details)
  values (v_org,v_op.actor_kind,v_user,v_op.actor_ref,'stock.post','stock_operation',v_op.id,v_op.idempotency_key,
    jsonb_build_object('kind',v_op.operation_kind,'ledgerSeq',v_seq));
  return v_op.id;
end $$;

create function timefit_food_private.apply_stock_count(
  p_count_id uuid, p_expected_revision bigint, p_idempotency_key text, p_request_sha256 text
)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_org uuid; v_count public.timefit_user_food_stock_counts;
  v_op public.timefit_user_food_stock_operations;
  v_id uuid := gen_random_uuid(); v_user uuid := auth.uid();
begin
  select organization_id into v_org from public.timefit_user_food_stock_counts where id=p_count_id;
  if v_org is null then raise exception 'STOCK_COUNT_NOT_FOUND'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||v_org::text,0));
  select * into v_count from public.timefit_user_food_stock_counts where id=p_count_id and organization_id=v_org for update;
  if v_count.status='applied' then
    select * into v_op from public.timefit_user_food_stock_operations where id=v_count.applied_operation_id and organization_id=v_org;
    if v_op.idempotency_key is distinct from p_idempotency_key or v_op.request_sha256 is distinct from p_request_sha256 then
      raise exception 'IDEMPOTENCY_INPUT_CONFLICT';
    end if;
    return v_op.id;
  end if;
  if p_expected_revision is null or p_expected_revision<0 or v_count.status<>'submitted'
    or v_count.revision<>p_expected_revision then raise exception 'STOCK_COUNT_REVISION_CONFLICT'; end if;
  if not v_count.complete_lot_coverage or not exists (
    select 1 from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org
  ) then raise exception 'STOCK_COUNT_COVERAGE_REQUIRED'; end if;
  if v_count.captured_ledger_seq>coalesce((select max(ledger_seq) from public.timefit_user_food_stock_operations
    where organization_id=v_org and status='posted'),0) then raise exception 'STOCK_COUNT_WATERMARK_INVALID'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_count_lines cl
    join public.timefit_user_food_stock_item_policies p
      on (p.item_id,p.location_id,p.organization_id)=(cl.item_id,cl.location_id,cl.organization_id)
    where cl.count_id=v_count.id and cl.organization_id=v_org and (
      p.last_counted_at>=v_count.counted_at
      or (v_count.count_kind='opening' and p.opening_operation_id is not null)
      or (v_count.count_kind='cycle' and p.opening_operation_id is null)
    )
  ) then raise exception 'STOCK_COUNT_SEQUENCE_INVALID'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
    where l.organization_id=v_org and l.location_id=v_count.location_id and o.status='posted'
      and o.ledger_seq>v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      and exists (select 1 from public.timefit_user_food_stock_count_lines cl
        where cl.count_id=v_count.id and cl.organization_id=v_org and cl.item_id=l.item_id)
  ) then raise exception 'STOCK_COUNT_BASELINE_STALE'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_count_lines cl
    join public.timefit_user_food_stock_lots lot on (lot.id,lot.item_id,lot.organization_id)=(cl.lot_id,cl.item_id,cl.organization_id)
    where cl.count_id=v_count.id and cl.organization_id=v_org and (
      (lot.lot_kind='unallocated' and cl.observed_quantity<>0)
      or cl.baseline_quantity is distinct from coalesce((
        select sum(l.quantity_delta) from public.timefit_user_food_stock_operation_lines l
        join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
        where (l.organization_id,l.item_id,l.location_id,l.lot_id,l.condition)
          =(cl.organization_id,cl.item_id,cl.location_id,cl.lot_id,cl.condition)
          and o.status='posted' and o.ledger_seq<=v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      ),0)
    )
  ) then raise exception 'STOCK_COUNT_BASELINE_MISMATCH'; end if;
  if exists (
    select 1 from public.timefit_user_food_stock_operation_lines l
    join public.timefit_user_food_stock_operations o on o.id=l.operation_id and o.organization_id=l.organization_id
    where l.organization_id=v_org and l.location_id=v_count.location_id and o.status='posted'
      and o.ledger_seq<=v_count.captured_ledger_seq and o.effective_at<=v_count.counted_at
      and l.item_id in (select item_id from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org)
    group by l.item_id,l.lot_id,l.condition
    having sum(l.quantity_delta)<>0 and not exists (
      select 1 from public.timefit_user_food_stock_count_lines cl where cl.count_id=v_count.id and cl.organization_id=v_org
        and cl.item_id=l.item_id and cl.lot_id=l.lot_id and cl.condition=l.condition
    )
  ) then raise exception 'STOCK_COUNT_LOT_OMITTED'; end if;

  insert into public.timefit_user_food_stock_operations
    (id,organization_id,operation_kind,effective_at,idempotency_key,request_sha256,count_id,reason,actor_kind,actor_user_id,actor_ref)
  values (v_id,v_org,case when v_count.count_kind='opening' then 'opening_count' else 'count_adjustment' end,
    v_count.counted_at,p_idempotency_key,p_request_sha256,v_count.id,'physical count difference',
    case when v_user is null then 'worker' else 'user' end,v_user,
    case when v_user is null then 'internal-db-owner' else null end);
  insert into public.timefit_user_food_stock_operation_lines
    (organization_id,operation_id,item_id,location_id,lot_id,condition,quantity_delta)
  select organization_id,v_id,item_id,location_id,lot_id,condition,observed_quantity-baseline_quantity
    from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org;
  insert into public.timefit_user_food_stock_source_bindings
    (organization_id,source_type,source_key,source_revision,action,operation_id,request_sha256)
  values (v_org,'stock_count',v_count.id::text,v_count.revision::text,'apply',v_id,p_request_sha256);
  perform timefit_food_private.post_stock_operation(v_id,p_request_sha256);
  update public.timefit_user_food_stock_item_policies p
    set opening_operation_id=coalesce(p.opening_operation_id,v_id),last_count_operation_id=v_id,
      last_counted_at=v_count.counted_at,last_count_quantity=(
        select sum(observed_quantity) from public.timefit_user_food_stock_count_lines cl
        where cl.count_id=v_count.id and (cl.item_id,cl.location_id,cl.organization_id)=(p.item_id,p.location_id,p.organization_id)
      ),revision=p.revision+1
    where p.organization_id=v_org and p.location_id=v_count.location_id and p.item_id in (
      select item_id from public.timefit_user_food_stock_count_lines where count_id=v_count.id and organization_id=v_org
    );
  update public.timefit_user_food_stock_counts set status='applied',applied_operation_id=v_id,
    applied_at=clock_timestamp(),revision=revision+1 where id=v_count.id and organization_id=v_org;
  return v_id;
end $$;

revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role;
commit;
