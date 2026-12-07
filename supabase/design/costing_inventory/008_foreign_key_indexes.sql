-- R5 DESIGN ONLY. Fill remaining FK lookup indexes in a disposable database.
-- An existing non-partial index on the same leading columns (either order)
-- already covers the FK lookup. Do not add duplicate indexes.
begin;
do $$
declare r record; v_columns text; v_name text;
begin
  for r in
    select c.conrelid,c.conkey,n.nspname,t.relname
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_class t on t.oid=c.conrelid
    join pg_catalog.pg_namespace n on n.oid=t.relnamespace
    where c.contype='f' and n.nspname='public' and left(t.relname,18)='timefit_user_food_'
    order by t.relname,c.conname
  loop
    if not exists (
      select 1 from pg_catalog.pg_index i where i.indrelid=r.conrelid and i.indisvalid and i.indpred is null
        and (select array_agg(k order by k) from unnest(i.indkey::smallint[]) with ordinality u(k,ord)
          where ord<=cardinality(r.conkey)) = (select array_agg(k order by k) from unnest(r.conkey) u(k))
    ) then
      select string_agg(format('%I',a.attname),',' order by u.ord) into v_columns
        from unnest(r.conkey) with ordinality u(k,ord)
        join pg_catalog.pg_attribute a on a.attrelid=r.conrelid and a.attnum=u.k;
      v_name := 'food_fk_'||left(md5(r.relname||':'||v_columns),16);
      execute format('create index %I on %I.%I (%s)',v_name,r.nspname,r.relname,v_columns);
    end if;
  end loop;
end $$;
commit;
