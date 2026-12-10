-- Match the current daily-only hosting scheduler; no existing business facts change.
begin;
set local lock_timeout='3s';
alter table public.timefit_user_food_supplier_sync_schedules add constraint food_supplier_daily_run_time check(local_run_time=time '06:00');
commit;
