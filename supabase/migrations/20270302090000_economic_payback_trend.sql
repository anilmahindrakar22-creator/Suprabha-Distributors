begin;
-- Additive list fields only. Keep the existing readiness, health and review logic.
-- Reuse the ledger ownership UNION (including inactive source results/reversals),
-- widening its input once for the trend but retaining the original trailing window.
-- workspace_detail and workspace_detail_slim deliberately remain unchanged.
do $migration$
declare
 v_def text;
 v_patch record;
 v_count integer;
begin
 v_def:=replace(pg_get_functiondef('private.stockflow_economic_workspace_read(text[],boolean)'::regprocedure),chr(13),'');
 for v_patch in select * from (values
  ($old$select e.id,e.target_id,e.amount_paise,coalesce(e.source_result_id,$old$,
   $new$select e.id,e.target_id,e.amount_paise,e.effective_date,coalesce(e.source_result_id,$new$),
  ($old$and e.effective_date>=period_to-make_interval(months=>policy.forecast_window_months) and e.effective_date<period_to$old$,
   $new$and e.effective_date>=period_to-make_interval(months=>greatest(6,policy.forecast_window_months)) and e.effective_date<period_to$new$),
  ($old$select we.id event_id,we.target_id owner_id,we.amount_paise from window_events we$old$,
   $new$select we.id event_id,we.target_id owner_id,we.amount_paise,we.effective_date from window_events we$new$),
  ($old$select we.id,r.target_id,we.amount_paise from window_events we$old$,
   $new$select we.id,r.target_id,we.amount_paise,we.effective_date from window_events we$new$),
  ($old$select we.id,gm.group_id,we.amount_paise from window_events we$old$,
   $new$select we.id,gm.group_id,we.amount_paise,we.effective_date from window_events we$new$),
  ($old$select owner_id,sum(amount_paise)::numeric/policy.forecast_window_months trailing_gp from event_owners group by owner_id$old$,
   $new$select owner_id,sum(amount_paise)::numeric/policy.forecast_window_months trailing_gp from event_owners
 where effective_date>=period_to-make_interval(months=>policy.forecast_window_months)
 group by owner_id$new$),
  ($old$ ), enriched as materialized($old$,
   $new$ ), trend_gp as(
  select owner_id,date_trunc('month',effective_date)::date month_start,sum(amount_paise) gp_paise
  from event_owners where effective_date>=(period_to-interval '6 months')::date
  group by owner_id,date_trunc('month',effective_date)::date
 ), trend_missing_cost as(
  select o.owner_id,date_trunc('month',v.business_date)::date month_start
  from owned o join private.stockflow_economic_results r on r.id=o.result_id
  join private.stockflow_economic_source_lines l on l.id=r.source_line_id
  join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
  where r.cost_paise is null and v.business_date>=(period_to-interval '6 months')::date and v.business_date<period_to
  group by o.owner_id,date_trunc('month',v.business_date)::date
 ), trend_grid as materialized(
  select f.id owner_id,f.company_id,(period_to-make_interval(months=>m.n))::date month_start
  from facts f cross join generate_series(1,6) m(n)
  where f.approval='approved' and f.pooled_in is null and f.sales_from is not null
   and greatest(f.effective_from,f.sales_from)<=(period_to-make_interval(months=>m.n))::date
 ), trend_coverage as materialized(
  -- The DISTINCT input and materialization guarantee one call per company/month.
  select cm.company_id,cm.month_start,
   private.stockflow_economic_covered(cm.company_id,cm.month_start,(cm.month_start+interval '1 month')::date,run) covered
  from (select distinct company_id,month_start from trend_grid) cm
 ), trend_arrays as(
  select grid.owner_id,jsonb_agg(jsonb_build_object(
   'month',to_char(grid.month_start,'YYYY-MM'),'gpPaise',coalesce(gp.gp_paise,0)::text,
   'complete',coalesce(cov.covered,false) and missing.owner_id is null) order by grid.month_start) monthly_gp_json
  from trend_grid grid
  join trend_coverage cov on cov.company_id=grid.company_id and cov.month_start=grid.month_start
  left join trend_gp gp on gp.owner_id=grid.owner_id and gp.month_start=grid.month_start
  left join trend_missing_cost missing on missing.owner_id=grid.owner_id and missing.month_start=grid.month_start
  group by grid.owner_id
 ), enriched as materialized($new$),
  ($old$select f.*,ex.id expectation_id$old$,
   $new$select f.*,coalesce(trend.monthly_gp_json,'[]'::jsonb) monthly_gp_json,ex.id expectation_id$new$),
  ($old$from facts f left join trailing_totals tt on tt.owner_id=f.id left join lateral($old$,
   $new$from facts f left join trailing_totals tt on tt.owner_id=f.id left join trend_arrays trend on trend.owner_id=f.id left join lateral($new$),
  ($old$'forecastMonths',round(actual_forecast,1),'forecastReview'$old$,
   $new$'forecastMonths',round(actual_forecast,1),
  'monthlyGp',monthly_gp_json,
  'provisionalPaybackMonths',case when not coalesce(actual_forecast_ready,false)
   and approval='approved' and pooled_in is null
   and effective_from<=private.stockflow_economic_business_date()
   and (effective_to is null or effective_to>private.stockflow_economic_business_date())
   and capital-recovery>0 and sales_from is not null
   and greatest(effective_from,sales_from)<=period_to-make_interval(months=>policy.forecast_window_months)
   and trailing_gp>0 then round(greatest(0,capital-recovery)/trailing_gp,1) else null end,
  'forecastReview'$new$)
 ) patches(old_text,new_text) loop
  v_count:=(length(v_def)-length(replace(v_def,v_patch.old_text,'')))/length(v_patch.old_text);
  if v_count<>1 then
   raise exception 'Payback trend: expected exactly one read anchor %, found %',left(v_patch.old_text,100),v_count;
  end if;
  v_def:=replace(v_def,v_patch.old_text,v_patch.new_text);
 end loop;
 execute v_def;
end $migration$;
-- CREATE OR REPLACE retains the existing ACL; no helper, new entry point or grants.
commit;
