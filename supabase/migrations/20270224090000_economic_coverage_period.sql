-- Economics coverage: later uploads outside the checked period no longer break coverage.
--
-- Before: the current-segment check failed whenever ANY voucher was imported after the
-- coverage row or the run, and whenever ANY exception was recorded after the coverage row,
-- whatever its date. The connector uploads single daytime sales (dated today) between the
-- nightly full windows, so every placement showed "Data incomplete" (production, 11 Dec 2026:
-- period ends 2026-12-01, later vouchers dated 2026-12-10 and 2026-12-11).
--
-- After: only two clauses change.
-- (a) A later voucher counts only if its business_date is in [p_from, p_to).
-- (b) A later exception counts if its evidence_sales_date is null (fail closed) or in [p_from, p_to).
-- The 48-hour freshness check and the per-day historical branch are unchanged.
begin;

do $guard$
begin
 if md5(replace((select prosrc from pg_proc where oid='private.stockflow_economic_covered(text,date,date,uuid)'::regprocedure),chr(13),''))
  <>'dfeecefad881c178b713154575b8bf2b' then
  raise exception 'Unexpected stockflow_economic_covered definition';
 end if;
end $guard$;

create or replace function private.stockflow_economic_covered(p_company text, p_from date, p_to date, p_run uuid)
 returns boolean language sql stable set search_path to 'pg_catalog','private' as $function$
 select p_run is not null and p_to>p_from and exists(select 1 from private.stockflow_economic_source_coverage cov
  join private.stockflow_economic_runs g on g.id=p_run where cov.company_id=p_company and cov.window_to>=p_to and cov.imported_at>now()-interval '48 hours'
  and not exists(select 1 from private.stockflow_economic_source_vouchers v where v.company_id=p_company and v.business_date>=p_from and v.business_date<p_to and (v.imported_at>cov.imported_at or v.imported_at>g.created_at))
  and not exists(select 1 from private.stockflow_economic_import_exceptions e where (e.company_id=p_company or e.company_id is null) and e.recorded_at>cov.imported_at
   and (e.evidence_sales_date is null or (e.evidence_sales_date>=p_from and e.evidence_sales_date<p_to)))
  and (cov.window_from<=p_from or not exists(
   select 1 from generate_series(p_from,cov.window_from-1,interval '1 day') day_value(d)
   where not exists(
    select 1 from (select past.imported_at from private.stockflow_economic_source_coverage past
     where past.company_id=p_company and past.window_from<=day_value.d::date and past.window_to>day_value.d::date
      and past.imported_at<=cov.imported_at
     order by past.imported_at desc,past.source_version desc,past.id desc limit 1) chosen
    where not exists(select 1 from private.stockflow_economic_source_vouchers v
      where v.company_id=p_company and v.business_date=day_value.d::date and v.imported_at>chosen.imported_at)
     and not exists(select 1 from private.stockflow_economic_import_exceptions e
      where (e.company_id=p_company or e.company_id is null) and e.evidence_sales_date=day_value.d::date and e.recorded_at>chosen.imported_at)))))
$function$;

revoke all on function private.stockflow_economic_covered(text,date,date,uuid) from public,anon,authenticated,service_role;
commit;
