-- Costing uses the same current extraction as receipt review. Earlier revisions
-- remain available for audit and must not supply another set of purchase lines.
do $migration$
declare
  previous_clause constant text := $before$from public.timefit_user_receipt_line_items l where l.document_id=d.id and l.organization_id=p_org),'[]')) as data$before$;
  current_clause constant text := $after$from public.timefit_user_receipt_line_items l
        where l.document_id=d.id and l.organization_id=p_org
          and l.extraction_id = (
            select e.id
            from public.timefit_user_receipt_extractions e
            where e.organization_id=p_org and e.document_id=d.id
            order by e.created_at desc, e.id desc
            limit 1
          )),'[]')) as data$after$;
  definition text := pg_get_functiondef('timefit_food_private.admin_workspace_before_procurement(uuid)'::regprocedure);
begin
  if strpos(definition, current_clause) > 0 then
    return;
  end if;
  if length(definition) - length(replace(definition, previous_clause, '')) <> length(previous_clause) then
    raise exception 'COSTING_RECEIPT_EVIDENCE_BASELINE_CHANGED';
  end if;
  execute replace(definition, previous_clause, current_clause);
end;
$migration$;
