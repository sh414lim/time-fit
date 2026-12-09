begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
-- Explicit restrictive policies keep raw client access closed even if a later
-- deployment accidentally grants table privileges. User-bound RPCs remain the
-- only administrator entry points.
create policy food_category_no_direct_clients on public.timefit_user_food_menu_categories as restrictive for all to anon,authenticated using(false) with check(false);
create policy food_admin_command_no_direct_clients on public.timefit_user_food_admin_commands as restrictive for all to anon,authenticated using(false) with check(false);
create index food_item_category_tenant_fk on public.timefit_user_food_items(menu_category_id,organization_id);
create index food_purchase_location_tenant_fk on public.timefit_user_food_purchase_documents(location_id,organization_id);
create index food_purchase_evidence_tenant_fk on public.timefit_user_food_purchase_documents(source_document_id,organization_id);
revoke all on function public.timefit_food_test_menu_estimates(uuid) from public,anon,authenticated,service_role;
revoke all on function timefit_food_private.read_test_menu_estimates(uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
