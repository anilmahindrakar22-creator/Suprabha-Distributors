begin;

do $test$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  if (select count(*) from cron.job where jobname='stockflow-economic-result-prune')<>1
   or not exists(select 1 from cron.job where jobname='stockflow-economic-result-prune'
    and schedule='42 20 * * *' and command='select private.stockflow_prune_economic_results(50)') then
   raise exception 'Unexpected stockflow-economic-result-prune job';end if;
  if (select count(*) from cron.job where jobname='stockflow-economic-result-compact')<>1
   or not exists(select 1 from cron.job where jobname='stockflow-economic-result-compact'
    and schedule='50 21 * * 0' and command='vacuum full private.stockflow_economic_results') then
   raise exception 'Unexpected stockflow-economic-result-compact job';end if;
  raise notice 'PASS economic results compaction schedules';
 else
  raise notice 'PASS economic results compaction schedules (pg_cron absent; schedules not asserted)';
 end if;
end $test$;

rollback;
