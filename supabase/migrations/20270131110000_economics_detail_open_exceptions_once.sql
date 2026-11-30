begin;

-- STABLE uses one statement snapshot: both projections see the same open set.
-- Keep the existing exception projection and ordering unchanged.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
begin
  v_def := replace(pg_get_functiondef('private.stockflow_economic_workspace_detail(text[])'::regprocedure),chr(13),'');

  v_old := $old$declare p_summary constant boolean := false; result jsonb;$old$;
  v_new := $new$declare p_summary constant boolean := false; result jsonb; open_exception_ids bigint[];$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one detail declaration anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- Replace the two consumers before inserting the compute statement, which
  -- deliberately retains the original predicate.
  v_old := $old$from private.stockflow_economic_import_exceptions e where private.stockflow_economic_import_exception_open(e.id)$old$;
  v_new := $new$from private.stockflow_economic_import_exceptions e where e.id = any(open_exception_ids)$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 2 then
    raise exception 'Expected exactly two detail import exception filter anchors, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  v_old := $old$select id into run from private.stockflow_economic_runs where active;$old$;
  v_new := $new$select id into run from private.stockflow_economic_runs where active;
 select coalesce(array_agg(e.id order by e.id),'{}') into open_exception_ids from private.stockflow_economic_import_exceptions e where private.stockflow_economic_import_exception_open(e.id);$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one detail active run anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  v_old := 'import_exception_open(';
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one detail import_exception_open call after patch, found %', v_count;
  end if;
  execute v_def;
end $migration$;

revoke all on function private.stockflow_economic_workspace_detail(text[]) from public, anon, authenticated;

commit;
