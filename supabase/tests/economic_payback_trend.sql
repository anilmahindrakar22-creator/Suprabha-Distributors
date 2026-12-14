-- Disposable local database only. Capture the actual BEFORE function in the same
-- psql session, then apply the migration, then run this file (ON_ERROR_STOP=1):
-- do $$begin execute replace(pg_get_functiondef(
-- 'private.stockflow_economic_workspace_read(text[],boolean)'::regprocedure),
-- 'private.stockflow_economic_workspace_read(', 'pg_temp.payback_before('); end$$;
-- The temporary baseline survives the migration's COMMIT. No reconstructed baseline.
-- Everything below, including fixtures and test helpers, rolls back. Not wired to replay.
begin;
set local statement_timeout='120s';
set local lock_timeout='10s';

create function pg_temp.pb_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Payback trend: %',label; end if; end$$;

do $$begin
 perform pg_temp.pb_assert(to_regprocedure('pg_temp.payback_before(text[],boolean)') is not null,
  'capture the pre-migration read as pg_temp.payback_before before applying migration');
end$$;

-- Compare every old target byte, including ordering, in BOTH projections for each
-- fixture state. Also prove the new keys agree between summary and full reads.
create function pg_temp.pb_read(label text) returns jsonb language plpgsql as $$
declare summary boolean; actual jsonb; previous jsonb; stripped jsonb; first_targets jsonb;
begin
 foreach summary in array array[true,false] loop
  actual:=private.stockflow_economic_workspace_read(array['management'],summary);
  previous:=pg_temp.payback_before(array['management'],summary);
  select coalesce(jsonb_agg(t-'monthlyGp'-'provisionalPaybackMonths' order by n),'[]'::jsonb)
   into stripped from jsonb_array_elements(actual->'targets') with ordinality x(t,n);
  perform pg_temp.pb_assert(convert_to(stripped::text,'UTF8')=convert_to((previous->'targets')::text,'UTF8'),
   label||': every old target byte, summary='||summary);
  perform pg_temp.pb_assert(not exists(select 1 from jsonb_array_elements(actual->'targets') t
   where not (t ? 'monthlyGp' and t ? 'provisionalPaybackMonths')),label||': keys present');
  if summary then first_targets:=actual->'targets'; else
   perform pg_temp.pb_assert(not exists(select 1 from jsonb_array_elements(first_targets) s
    join jsonb_array_elements(actual->'targets') f on f->>'id'=s->>'id'
    where f->'monthlyGp' is distinct from s->'monthlyGp'
     or f->'provisionalPaybackMonths' is distinct from s->'provisionalPaybackMonths'),label||': summary/full additions');
  end if;
 end loop;
 return first_targets;
end$$;

create function pg_temp.pb_target(doc jsonb,target uuid) returns jsonb language sql as $$
 select t from jsonb_array_elements(doc) t where t->>'id'=target::text
$$;

do $test$
declare
 pto date:=date_trunc('month',private.stockflow_economic_business_date())::date;
 start_date date; company text:='payback-'||extensions.gen_random_uuid();
 customer uuid:=extensions.gen_random_uuid(); ord uuid:=extensions.gen_random_uuid();
 inst uuid:=extensions.gen_random_uuid(); run uuid; old_run uuid;
 ready uuid:=extensions.gen_random_uuid(); missing uuid:=extensions.gen_random_uuid();
 short_history uuid:=extensions.gen_random_uuid(); zero_gp uuid:=extensions.gen_random_uuid();
 negative_gp uuid:=extensions.gen_random_uuid(); proposed uuid:=extensions.gen_random_uuid();
 future_target uuid:=extensions.gen_random_uuid(); ended uuid:=extensions.gen_random_uuid();
 repaid uuid:=extensions.gen_random_uuid(); pooled uuid:=extensions.gen_random_uuid();
 pool uuid:=extensions.gen_random_uuid(); no_sales uuid:=extensions.gen_random_uuid();
 late_sales uuid:=extensions.gen_random_uuid();
 target uuid; voucher uuid; line uuid; result_id uuid; parent uuid; purchase_line uuid;
 i integer; month_date date; amount bigint; s record; targets jsonb; t jsonb; original_forecast jsonb;
 monthly_average numeric; principal text;
 old_ms numeric:=0; new_ms numeric:=0; started timestamptz;
begin
 start_date:=(pto-interval '6 months')::date;
 insert into private.stockflow_economic_policy_versions(actor,reason,forecast_window_months)
 values('payback-test','Three complete month fixture',3);
 update private.stockflow_economic_runs set active=false where active;
 insert into private.stockflow_economic_runs(active,actor) values(true,'payback-test') returning id into run;
 insert into private.stockflow_economic_runs(active,actor) values(false,'payback-test') returning id into old_run;
 insert into private.stockflow_customers(id,name,created_by_email) values(customer,'Payback lab','payback-test');
 insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
 values(company,'lab',customer,'payback-test');
 insert into private.stockflow_orders(id,customer_id,customer_name,source,status,created_by_email,updated_by_email,idempotency_key)
 values(ord,customer,'Payback lab','phone','delivered','payback-test','payback-test',company);
 insert into private.stockflow_equipment_installations(id,order_id,tally_key,item_name,status,scheduled_date,serial_number,created_by_email,completed_at)
 values(inst,ord,company,'Payback instrument','completed',start_date,'PB-'||company,'payback-test',now());
 for s in select * from (values
  (ready,'Ready',start_date,'approved',null::date),
  (missing,'Missing cost',start_date,'approved',null::date),
  (short_history,'Partial first month',(pto-interval '3 months')::date+1,'approved',null::date),
  (zero_gp,'Zero GP',start_date,'approved',null::date),
  (negative_gp,'Negative GP',start_date,'approved',null::date),
  (proposed,'Proposed',start_date,'proposed',null::date),
  (future_target,'Future',pto+interval '2 months','approved',null::date),
  (ended,'Ended',start_date,'approved',pto),
  (repaid,'Repaid',start_date,'approved',null::date),
  (pool,'Pool',start_date,'approved',null::date),
  (no_sales,'No sales date',start_date,'approved',null::date),
  (late_sales,'Later invoice',start_date,'approved',null::date)
 ) x(id,name,effective_from,approval,effective_to) loop
  insert into private.stockflow_economic_targets(id,kind,name,company_id,customer_id,customer_source_id,site_id,model_id,effective_from,effective_to,approval,created_by)
  values(s.id,'group',s.name,company,customer,'lab','site','model',s.effective_from,s.effective_to,s.approval,'payback-test');
 end loop;
 insert into private.stockflow_economic_targets(id,kind,name,company_id,customer_id,customer_source_id,site_id,model_id,installation_id,effective_from,approval,created_by)
 values(pooled,'placement','Pooled placement',company,customer,'lab','site','model',inst,start_date-30,'approved','payback-test');
 insert into private.stockflow_economic_group_members(group_id,placement_id,effective_from) values(pool,pooled,start_date);

 foreach target in array array[ready,missing,short_history,zero_gp,negative_gp,proposed,future_target,ended,repaid,no_sales,late_sales] loop
  -- Above 2^53: paise must remain exact numeric/string throughout the read.
  insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
  values(target,'capital',9007199254740993,start_date,company||target||':capital','payback-test','Fixture capital');
  for i in 1..6 loop
   month_date:=(pto-make_interval(months=>i))::date;
   amount:=case when target=zero_gp then 0 when target=negative_gp then -100
    when i=1 then 30000 when i=2 then 18000 when i=3 then 12000 else 10001 end;
   insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,evidence)
   values(company,target||':'||i,1,month_date+10,'lab','sale','{}') returning id into voucher;
   insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
   values(voucher,'1','reagent',1,'pack',40000,'{}') returning id into line;
   insert into private.stockflow_economic_results(run_id,source_line_id,target_id,status,reason,share_bps,quantity,revenue_paise,cost_paise,gp_paise,recovery_origin_date)
   values(run,line,target,'verified','Fixture',10000,1,40000,40000-amount,amount,month_date+10) returning id into result_id;
   insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,source_result_id,request_id,actor,reason)
   values(target,'gp',amount,month_date+10,result_id,company||target||':gp:'||i,'payback-test','Fixture GP');
  end loop;
 end loop;
 -- Current-month GP and an older-than-six-month event must not enter the trend.
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
 values(ready,'gp',123,pto,company||':current','payback-test','Current month'),
       (ready,'gp',456,start_date-1,company||':old','payback-test','Outside trend'),
       (repaid,'contribution',9007199254740993,start_date,company||':repaid','payback-test','Recovered capital');
 -- GP reversal is dated independently of its parent; non-GP reversals are excluded.
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
 values(ready,'gp',7,(pto-interval '2 months')::date+2,company||':parent','payback-test','Parent GP') returning id into parent;
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,reverses_id,request_id,actor,reason)
 values(ready,'reversal',-7,(pto-interval '1 month')::date+2,parent,company||':reverse','payback-test','Reverse GP');
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
 values(ready,'contribution',11,pto-2,company||':contribution','payback-test','Non GP') returning id into parent;
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,reverses_id,request_id,actor,reason)
 values(ready,'reversal',-11,pto-1,parent,company||':reverse-contribution','payback-test','Non GP reversal');

 -- Group ownership also sees source results from inactive runs. Direct + source
 -- ownership of the same event is deduplicated. Missing-cost flags use active run only.
 for i in 1..2 loop
  insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,evidence)
  values(company,'group-'||i,1,pto-10,'lab','sale','{}') returning id into voucher;
  insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
  values(voucher,'1','reagent',1,'pack',100,'{}') returning id into line;
  insert into private.stockflow_economic_results(run_id,source_line_id,target_id,status,reason,share_bps,quantity,revenue_paise,cost_paise,gp_paise,recovery_origin_date)
  values(case when i=1 then run else old_run end,line,pooled,'verified','Fixture',10000,1,100,0,100,start_date-1) returning id into result_id;
  insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,source_result_id,request_id,actor,reason)
  values(case when i=1 then pool else pooled end,'gp',100,pto-9,result_id,company||':group-gp:'||i,'payback-test','Group GP') returning id into parent;
  if i=2 then
   insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,reverses_id,request_id,actor,reason)
   values(pooled,'reversal',-25,pto-8,parent,company||':group-reversal','payback-test','Group reversal inherits source');
  end if;
 end loop;

 -- Monthly addition itself must also stay exact above JavaScript's safe integer.
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
 values(pool,'gp',9007199254740993,start_date,company||':large-gp','payback-test','Exact large GP'),
       (pool,'gp',2,start_date,company||':small-gp','payback-test','Exact additional paise');

 -- Real billing links exercise null sales_from and a later mid-month invoice.
 foreach target in array array[no_sales,late_sales] loop
  insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,kind,evidence)
  values(company,target||':purchase',1,start_date-1,'purchase','{}') returning id into voucher;
  insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
  values(voucher,'1','instrument',1,'unit',100000,'{}') returning id into purchase_line;
  insert into private.stockflow_economic_acquisition_links(target_id,purchase_line_id,company_id,source_id,line_key,actor,reason)
  values(target,purchase_line,company,target||':purchase','1','payback-test','Fixture purchase');
  insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
  values(company,target||':invoice',1,(pto-interval '3 months')::date+1,'lab','sale',target=no_sales,'{}') returning id into voucher;
  insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
  values(voucher,'1','instrument',1,'unit',1000,'{}') returning id into line;
  insert into private.stockflow_economic_instrument_billings(target_id,source_line_id,company_id,source_id,line_key,actor,reason)
  values(target,line,company,target||':invoice','1','payback-test','Fixture invoice');
 end loop;
 insert into private.stockflow_economic_source_coverage(company_id,window_from,window_to,source_version)
 values(company,start_date-30,pto,company);

 targets:=pg_temp.pb_read('covered'); t:=pg_temp.pb_target(targets,ready);
 original_forecast:=t->'forecastMonths';
 perform pg_temp.pb_assert(original_forecast<>'null'::jsonb and t->'provisionalPaybackMonths'='null'::jsonb,'ready keeps forecast only');
 perform pg_temp.pb_assert(t->>'capitalPaise'='9007199254740993','exact paise above JS safe integer');
 perform pg_temp.pb_assert(jsonb_array_length(t->'monthlyGp')=6,'six complete calendar months');
 perform pg_temp.pb_assert((select bool_and(m->>'month'=to_char(start_date+make_interval(months=>(n-1)::integer),'YYYY-MM')
  and jsonb_typeof(m->'gpPaise')='string' and m->'complete'='true'::jsonb)
  from jsonb_array_elements(t->'monthlyGp') with ordinality x(m,n)),'oldest first, strings and complete');
 perform pg_temp.pb_assert(t->'monthlyGp'->4->>'gpPaise'='18007' and t->'monthlyGp'->5->>'gpPaise'='29993','GP/reversal effective-date buckets and no non-GP');
 select sum((m->>'gpPaise')::numeric)/3 into monthly_average
 from jsonb_array_elements(t->'monthlyGp') with ordinality x(m,n) where n>3;
 perform pg_temp.pb_assert(monthly_average=20000 and round((t->>'outstandingPaise')::numeric/monthly_average,1)=(original_forecast#>>'{}')::numeric,'last three / three equals trailing GP through forecast ratio');
 perform pg_temp.pb_assert(pg_temp.pb_target(targets,pool)->'monthlyGp'->5->>'gpPaise'='175','group ownership, dedup, inactive source and inherited reversal');
 perform pg_temp.pb_assert(pg_temp.pb_target(targets,pool)->'monthlyGp'->0->>'gpPaise'='9007199254740995'
  and pg_temp.pb_target(targets,pool)->'monthlyGp'->1->>'gpPaise'='0','exact large monthly sum and empty month zero');
 perform pg_temp.pb_assert(pg_temp.pb_target(targets,pooled)->'monthlyGp'='[]'::jsonb and pg_temp.pb_target(targets,proposed)->'monthlyGp'='[]'::jsonb,'pooled/proposed have empty trend');
 perform pg_temp.pb_assert(pg_temp.pb_target(targets,no_sales)->'monthlyGp'='[]'::jsonb,'null sales_from is empty');
 perform pg_temp.pb_assert(jsonb_array_length(pg_temp.pb_target(targets,late_sales)->'monthlyGp')=2
  and jsonb_array_length(pg_temp.pb_target(targets,short_history)->'monthlyGp')=2,'later start excludes partial first month');

 -- Same events/capital/results; only coverage changes in the second recent month.
 insert into private.stockflow_economic_import_exceptions(company_id,reason,evidence,recorded_at)
 values(company,'Fixture uncovered month',jsonb_build_object('date',((pto-interval '2 months')::date+10)::text),now()+interval '1 minute');
 targets:=pg_temp.pb_read('uncovered'); t:=pg_temp.pb_target(targets,ready);
 perform pg_temp.pb_assert(t->'forecastMonths'='null'::jsonb and t->'provisionalPaybackMonths'=original_forecast,'uncovered provisional equals previous forecast');
 perform pg_temp.pb_assert(t->'monthlyGp'->4->'complete'='false'::jsonb and t->'monthlyGp'->5->'complete'='true'::jsonb,'only uncovered month incomplete');
 foreach target in array array[short_history,late_sales,no_sales,zero_gp,negative_gp,proposed,pooled,future_target,ended,repaid] loop
  perform pg_temp.pb_assert(pg_temp.pb_target(targets,target)->'provisionalPaybackMonths'='null'::jsonb,'provisional eligibility '||target);
 end loop;
 -- Missing cost in a DIFFERENT, covered month; source ownership must flag the pool too.
 foreach target in array array[missing,pooled] loop
  insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,evidence)
  values(company,target||':missing',1,pto-15,'lab','sale','{}') returning id into voucher;
  insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
  values(voucher,'1','reagent',1,'pack',100,'{}') returning id into line;
  insert into private.stockflow_economic_results(run_id,source_line_id,target_id,status,reason,share_bps,quantity,revenue_paise,cost_paise,gp_paise,recovery_origin_date)
  values(run,line,target,'cost_unavailable','Fixture missing cost',10000,1,100,null,null,start_date-1);
 end loop;
 targets:=pg_temp.pb_read('missing cost');
 perform pg_temp.pb_assert(private.stockflow_economic_covered(company,(pto-interval '1 month')::date,pto,run),'missing cost month remains covered');
 perform pg_temp.pb_assert(pg_temp.pb_target(targets,missing)->'monthlyGp'->5->'complete'='false'::jsonb
  and pg_temp.pb_target(targets,pool)->'monthlyGp'->5->'complete'='false'::jsonb
  and pg_temp.pb_target(targets,ready)->'monthlyGp'->5->'complete'='true'::jsonb,'missing cost scoped to direct/group owner');

 foreach principal in array array['anon','authenticated','service_role'] loop
  perform pg_temp.pb_assert(not has_function_privilege(principal,'private.stockflow_economic_workspace_read(text[],boolean)','execute'),'no direct read grant '||principal);
 end loop;
 perform pg_temp.pb_assert(not exists(select 1 from pg_proc p cross join lateral
  aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='private.stockflow_economic_workspace_read(text[],boolean)'::regprocedure
   and a.grantee=0 and a.privilege_type='EXECUTE'),'no PUBLIC execute');
 -- Paired warm timings on identical data. Informational: this fixture is not the
 -- production 630ms workload, so the conductor must also measure representative data.
 for i in 1..4 loop
  started:=clock_timestamp(); perform pg_temp.payback_before(array['management'],true);
  if i>1 then old_ms:=old_ms+extract(epoch from clock_timestamp()-started)*1000; end if;
  started:=clock_timestamp(); perform private.stockflow_economic_workspace_read(array['management'],true);
  if i>1 then new_ms:=new_ms+extract(epoch from clock_timestamp()-started)*1000; end if;
 end loop;
 raise notice 'Payback fixture summary average: before % ms, after % ms, delta % ms',round(old_ms/3,2),round(new_ms/3,2),round((new_ms-old_ms)/3,2);
 raise notice 'PASS payback trend: old-target byte parity, readiness, ratios, eligibility, coverage, ownership and exact paise';
end $test$;
rollback;
