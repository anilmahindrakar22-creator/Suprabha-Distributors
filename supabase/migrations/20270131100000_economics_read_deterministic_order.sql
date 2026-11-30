begin;

-- Stabilize full-read arrays across planner choices and repeated rebuilds.
-- Keep the summary projection and every value/filter unchanged. The existing
-- exceptions UNION is already wrapped as errors; order its projected JSON rows.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
begin
  v_def := replace(pg_get_functiondef('private.stockflow_economic_workspace_read(text[],boolean)'::regprocedure),chr(13),'');

  -- instrument billings
  v_old := $old$private.stockflow_economic_billing_current(b.target_id))) from private.stockflow_economic_instrument_billings b$old$;
  v_new := $new$private.stockflow_economic_billing_current(b.target_id)) order by b.target_id) from private.stockflow_economic_instrument_billings b$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one instrument billings ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- acquisition links
  v_old := $old$private.stockflow_economic_acquisition_current(a.target_id))) from private.stockflow_economic_acquisition_links a$old$;
  v_new := $new$private.stockflow_economic_acquisition_current(a.target_id)) order by a.target_id) from private.stockflow_economic_acquisition_links a$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one acquisition links ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- acquisition review items
  v_old := $old$'lineKey',old.line_key) order by t.name)$old$;
  v_new := $new$'lineKey',old.line_key) order by t.name,a.target_id)$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one acquisition review items ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- catalog groups
  v_old := $old$order by g->>'name',g->>'id') from jsonb_array_elements$old$;
  v_new := $new$order by g->>'name',g->>'id',g::text) from jsonb_array_elements$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one catalog groups ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- item group catalogs
  v_old := $old$from jsonb_array_elements(c.content->'groups') g))) from (select distinct on (company_id)$old$;
  v_new := $new$from jsonb_array_elements(c.content->'groups') g)) order by c.id) from (select distinct on (company_id)$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one item group catalogs ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- group memberships
  v_old := $old$'effectiveTo',effective_to)) from private.stockflow_economic_group_members$old$;
  v_new := $new$'effectiveTo',effective_to) order by id) from private.stockflow_economic_group_members$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one group memberships ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- allocations
  v_old := $old$'shares',shares)) from private.stockflow_economic_allocations$old$;
  v_new := $new$'shares',shares) order by id) from private.stockflow_economic_allocations$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one allocations ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- observations
  v_old := $old$jsonb_agg(to_jsonb(o)) from private.stockflow_economic_consumption_observations o$old$;
  v_new := $new$jsonb_agg(to_jsonb(o) order by o.id) from private.stockflow_economic_consumption_observations o$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one observations ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- attribution lines
  v_old := $old$order by cv.revision desc limit 1) end)) from private.stockflow_economic_results r$old$;
  v_new := $new$order by cv.revision desc limit 1) end) order by r.id) from private.stockflow_economic_results r$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one attribution lines ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- source lines
  v_old := $old$where cv.company_id=v.company_id and cv.source_id=v.source_id and cl.line_key=l.line_key))) from private.stockflow_economic_source_lines l$old$;
  v_new := $new$where cv.company_id=v.company_id and cv.source_id=v.source_id and cl.line_key=l.line_key)) order by l.id) from private.stockflow_economic_source_lines l$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one source lines ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- source document exclusions
  v_old := $old$'cancelled',v.cancelled) order by v.business_date desc,v.source_id)$old$;
  v_new := $new$'cancelled',v.cancelled) order by v.business_date desc,v.source_id,v.id)$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one source document exclusions ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- source document exclusion limit
  v_old := $old$order by v.business_date desc,v.source_id limit 100$old$;
  v_new := $new$order by v.business_date desc,v.source_id,v.id limit 100$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one source document exclusion limit ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- ledger
  v_old := $old$jsonb_agg(to_jsonb(e)||jsonb_build_object('amount_paise',e.amount_paise::text))$old$;
  v_new := $new$jsonb_agg(to_jsonb(e)||jsonb_build_object('amount_paise',e.amount_paise::text) order by e.recorded_at desc,e.id desc)$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one ledger ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- expectation items
  v_old := $old$'expected_unit_cost_paise',i.expected_unit_cost_paise::text)) from private.stockflow_economic_expectation_items i$old$;
  v_new := $new$'expected_unit_cost_paise',i.expected_unit_cost_paise::text) order by i.id) from private.stockflow_economic_expectation_items i$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one expectation items ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- expectation history
  v_old := $old$where i.expectation_id=e.id))) from private.stockflow_economic_expectations e$old$;
  v_new := $new$where i.expectation_id=e.id)) order by e.id) from private.stockflow_economic_expectations e$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one expectation history ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- customer identities
  v_old := $old$'customerSourceId',i.source_id)) from private.stockflow_economic_customer_identities i$old$;
  v_new := $new$'customerSourceId',i.source_id) order by i.company_id,i.source_id,i::text) from private.stockflow_economic_customer_identities i$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one customer identities ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- customers
  v_old := $old$'[]'::jsonb)) order by name) from private.stockflow_customers where active$old$;
  v_new := $new$'[]'::jsonb)) order by name,id) from private.stockflow_customers where active$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one customers ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- installations
  v_old := $old$) order by i.completed_at desc) from private.stockflow_equipment_installations i$old$;
  v_new := $new$) order by i.completed_at desc,i.id) from private.stockflow_equipment_installations i$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one installations ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- mappings
  v_old := $old$order by recorded_at desc) from private.stockflow_economic_mappings$old$;
  v_new := $new$order by recorded_at desc,id) from private.stockflow_economic_mappings$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one mappings ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- exceptions
  v_old := $old$select jsonb_agg(x) from ($old$;
  v_new := $new$select jsonb_agg(x order by x->>'sourceId',x->>'reason',x->>'status',x->>'date',x::text) from ($new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one exceptions ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  -- cases
  v_old := $old$) order by c.created_at desc) from private.stockflow_leakage_cases c$old$;
  v_new := $new$) order by c.created_at desc,c.id) from private.stockflow_leakage_cases c$new$;
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one cases ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);

  execute v_def;
end $migration$;

revoke all on function private.stockflow_economic_workspace_read(text[],boolean) from public,anon,authenticated,service_role;

-- Leakage is returned by the full read. Its rows combine expectation versions
-- and items, so expectation id alone is not unique; finish with the complete row.
do $leakage$
declare
  v_def text;
  v_old constant text := $old$'potential_shortfall' end)),'[]'::jsonb) from gaps$old$;
  v_new constant text := $new$'potential_shortfall' end) order by target_id,product_id,base_unit,segment_from,segment_to,id,gaps::text),'[]'::jsonb) from gaps$new$;
  v_count integer;
begin
  v_def := replace(pg_get_functiondef('private.stockflow_economic_leakage(uuid,date,date)'::regprocedure),chr(13),'');
  v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
  if v_count <> 1 then
    raise exception 'Expected exactly one leakage ordering anchor, found %', v_count;
  end if;
  v_def := replace(v_def,v_old,v_new);
  execute v_def;
end $leakage$;

revoke all on function private.stockflow_economic_leakage(uuid,date,date) from public,anon,authenticated;

commit;
