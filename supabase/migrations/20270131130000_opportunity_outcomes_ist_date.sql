begin;

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
begin
  v_def := replace(pg_get_functiondef('public.stockflow_opportunity_gateway(text,text,text,jsonb)'::regprocedure),chr(13),'');

  v_old := $old$select distinct closed_rows.opened_at::date opened_date from closed_rows$old$;
  v_new := $new$select distinct (closed_rows.opened_at at time zone 'Asia/Kolkata')::date opened_date from closed_rows$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one opportunity opened date projection anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  v_old := $old$join before_reads on before_reads.opened_date=closed_rows.opened_at::date$old$;
  v_new := $new$join before_reads on before_reads.opened_date=(closed_rows.opened_at at time zone 'Asia/Kolkata')::date$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one opportunity before-read date join anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  v_old := 'opened_at::date';
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 0 then
    raise exception 'Expected zero opportunity opened_at::date casts after patch, found %', v_count;
  end if;
  execute v_def;
end $migration$;

revoke all on function public.stockflow_opportunity_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stockflow_opportunity_gateway(text,text,text,jsonb) to service_role;

commit;
