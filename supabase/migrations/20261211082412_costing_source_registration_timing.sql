-- Register the source head while the existing authenticated mutation RPC still
-- owns the write. A deferred trigger runs after its SECURITY DEFINER returns,
-- under the caller's role, which cannot execute the private registration helper.
-- No privileges, function security modes, rows, or stock facts are changed.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

drop trigger food_procurement_source_register
  on public.timefit_user_food_procurement_source_lines;

create trigger food_procurement_source_register
  after insert on public.timefit_user_food_procurement_source_lines
  for each row execute function timefit_food_private.proc_source_after_insert();

commit;
