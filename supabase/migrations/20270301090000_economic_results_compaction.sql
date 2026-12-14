begin;

do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('stockflow-economic-result-prune','42 20 * * *',$job$select private.stockflow_prune_economic_results(50)$job$);
  perform cron.schedule('stockflow-economic-result-compact','50 21 * * 0',$job$vacuum full private.stockflow_economic_results$job$);
 end if;
end $cron$;

commit;
