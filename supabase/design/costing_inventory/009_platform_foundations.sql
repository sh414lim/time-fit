-- R7 review implementation. NOT an automatic/production migration.
-- Native PostgreSQL/Supabase execution is still required before promotion.
begin;

create table public.timefit_user_food_module_settings (
  organization_id uuid primary key references public.timefit_user_organizations(id) on delete restrict,
  pilot_approved boolean not null default false,
  stock_write_enabled boolean not null default false,
  pos_auto_enabled boolean not null default false,
  supplier_sync_enabled boolean not null default false,
  supplier_auto_confirm_enabled boolean not null default false,
  revision bigint not null default 0 check (revision >= 0),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (pilot_approved or not (stock_write_enabled or pos_auto_enabled or supplier_sync_enabled or supplier_auto_confirm_enabled)),
  check (not pos_auto_enabled or stock_write_enabled),
  check (not supplier_auto_confirm_enabled or supplier_sync_enabled)
);

create table public.timefit_user_food_command_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.timefit_user_organizations(id) on delete restrict,
  command_kind text not null check (command_kind ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[a-f0-9]{64}$'),
  actor_kind text not null check (actor_kind in ('user','worker')),
  actor_user_id uuid,
  worker_job_id uuid,
  result_kind text not null check (result_kind in ('item','sku','purchase','price_event','recipe_version','stock_count','stock_operation')),
  result_id uuid not null,
  committed_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, command_kind, idempotency_key),
  check ((actor_kind='user' and actor_user_id is not null and worker_job_id is null)
    or (actor_kind='worker' and actor_user_id is null and worker_job_id is not null)),
  foreign key (worker_job_id, organization_id)
    references public.timefit_user_food_jobs(id, organization_id) on delete restrict
);
create index food_command_result_idx on public.timefit_user_food_command_receipts(organization_id,result_kind,result_id);
create index food_command_worker_idx on public.timefit_user_food_command_receipts(organization_id,worker_job_id);

create function timefit_food_private.guard_module_settings()
returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('food:'||new.organization_id::text,0));
  if tg_op='UPDATE' then new.revision := old.revision+1; end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

create function timefit_food_private.assert_pilot_enabled(p_org uuid, p_write boolean default false)
returns void language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.timefit_user_food_module_settings s where s.organization_id=p_org
    and s.pilot_approved and (not p_write or s.stock_write_enabled)) then
    raise exception using errcode='42501',message='FEATURE_NOT_ENABLED';
  end if;
end $$;

-- A result reference is internal replay metadata, never an authorization grant.
-- Its target is selected from a fixed allowlist and checked in the same tenant.
create function timefit_food_private.guard_command_receipt()
returns trigger language plpgsql set search_path='' as $$
declare v_table text; v_exists boolean;
begin
  if auth.uid() is not null and (new.actor_kind<>'user' or new.actor_user_id is distinct from auth.uid()) then
    raise exception 'COMMAND_ACTOR_MISMATCH';
  end if;
  if auth.uid() is null and new.actor_kind='user' then raise exception 'COMMAND_ACTOR_MISMATCH'; end if;
  if new.actor_kind='worker' and not exists(select 1 from public.timefit_user_food_jobs j
    where j.id=new.worker_job_id and j.organization_id=new.organization_id and j.status='running'
      and j.lease_token is not null and j.lease_until>statement_timestamp()) then raise exception 'COMMAND_WORKER_LEASE_INVALID'; end if;
  v_table := case new.result_kind
    when 'item' then 'timefit_user_food_items' when 'sku' then 'timefit_user_food_skus'
    when 'purchase' then 'timefit_user_food_purchase_documents' when 'price_event' then 'timefit_user_food_price_events'
    when 'recipe_version' then 'timefit_user_food_recipe_versions' when 'stock_count' then 'timefit_user_food_stock_counts'
    when 'stock_operation' then 'timefit_user_food_stock_operations' end;
  if v_table is null then raise exception 'COMMAND_RESULT_INVALID'; end if;
  execute format('select exists(select 1 from public.%I where id=$1 and organization_id=$2)',v_table)
    into v_exists using new.result_id,new.organization_id;
  if not v_exists then raise exception 'COMMAND_RESULT_TENANT_MISMATCH'; end if;
  return new;
end $$;

create function timefit_food_private.read_module_settings(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_row public.timefit_user_food_module_settings;
begin
  if auth.uid() is null then raise exception using errcode='28000',message='AUTH_REQUIRED'; end if;
  if not timefit_food_private.is_organization_admin(p_org) and not exists (
    select 1 from public.timefit_user_memberships m where m.organization_id=p_org and m.user_id=auth.uid()
      and not exists(select 1 from public.timefit_user_management_accounts a where a.organization_id=p_org
        and a.user_id=auth.uid() and a.status<>'active')
  ) then raise exception using errcode='42501',message='SCOPE_FORBIDDEN'; end if;
  select * into v_row from public.timefit_user_food_module_settings where organization_id=p_org;
  return jsonb_build_object('organizationId',p_org,'pilotApproved',coalesce(v_row.pilot_approved,false),
    'stockWriteEnabled',coalesce(v_row.stock_write_enabled,false),'posAutoEnabled',coalesce(v_row.pos_auto_enabled,false),
    'supplierSyncEnabled',coalesce(v_row.supplier_sync_enabled,false),
    'supplierAutoConfirmEnabled',coalesce(v_row.supplier_auto_confirm_enabled,false),'revision',coalesce(v_row.revision,0)::text);
end $$;

create function public.timefit_food_module_settings(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select timefit_food_private.read_module_settings(p_organization_id);
$$;

create trigger food_module_guard before insert or update on public.timefit_user_food_module_settings
  for each row execute function timefit_food_private.guard_module_settings();
create trigger food_command_guard before insert on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.guard_command_receipt();
create trigger food_command_immutable before update or delete on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.immutable_row();
create trigger food_module_tenant before update on public.timefit_user_food_module_settings
  for each row execute function timefit_food_private.tenant_identity_guard();
create trigger food_command_tenant before update on public.timefit_user_food_command_receipts
  for each row execute function timefit_food_private.tenant_identity_guard();

select timefit_food_private.lock_down_food_tables();
revoke all on all functions in schema timefit_food_private from public,anon,authenticated,service_role;
grant execute on function timefit_food_private.read_stock_quantities(uuid,uuid,uuid) to authenticated;
grant execute on function timefit_food_private.read_module_settings(uuid) to authenticated;
revoke all on function public.timefit_food_module_settings(uuid) from public,anon,authenticated,service_role;
grant execute on function public.timefit_food_module_settings(uuid) to authenticated;
commit;
