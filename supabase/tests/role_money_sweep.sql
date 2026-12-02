begin;
set local statement_timeout='120s';
-- All fixtures, gateway configuration and admission records roll back.
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('rms-test-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,roles,status) values
 ('ops@rms.test','operations',array['operations'],'active'),
 ('wh@rms.test','warehouse',array['warehouse'],'active'),
 ('bill@rms.test','billing',array['billing'],'active'),
 ('admin@rms.test','administrator',array['administrator'],'active');

create function pg_temp.rms_id(n integer) returns uuid language sql immutable as $$
 select ('a01e0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into private.stockflow_customers(id,name,tally_key,pin_code,created_by_email)
 values(pg_temp.rms_id(1),'RMS customer','RMS-CUSTOMER','599901','admin@rms.test');
insert into private.stockflow_pin_centroids(pin_code,latitude,longitude,state,office_count,source_version)
 values('599901',17.3,76.8,'Karnataka',1,'RMS') on conflict do nothing;
insert into private.stockflow_products(tally_item_key,name,base_unit) values('RMS-ITEM','RMS item','Nos');
insert into private.stockflow_supplier_prices(tally_item_key,supplier_name,rate,unit,effective_at,source_reference,source_id)
 values('RMS-ITEM','RMS supplier',10,'Nos',(now() at time zone 'Asia/Kolkata')::date,'RMS receipt','RMS-SOURCE');
insert into private.stockflow_orders(id,customer_id,customer_name,status,idempotency_key,created_by_email,updated_by_email)
 values(pg_temp.rms_id(2),pg_temp.rms_id(1),'RMS customer','confirmed','RMS-ORDER','admin@rms.test','admin@rms.test');
insert into private.stockflow_order_lines(id,order_id,tally_item_key,item_name,base_unit,quantity)
 values(pg_temp.rms_id(3),pg_temp.rms_id(2),'RMS-ITEM','RMS item','Nos',2);
insert into private.stockflow_customer_product_prices(customer_id,tally_item_key,price_amount,valid_from,status,source_type,reason,approved_by_email,approved_at,created_by_email)
 values(pg_temp.rms_id(1),'RMS-ITEM',25,(now() at time zone 'Asia/Kolkata')::date,'approved','customer_contract','RMS fixture','admin@rms.test',now(),'admin@rms.test');
-- The priced line is stored in the pricing decision ledger, not order_lines.
insert into private.stockflow_order_pricing_decisions(order_id,order_line_id,decision_version,order_version,state,resolution_type,proposed_rate,approved_rate,source_type,cost_amount,gross_profit_amount,gross_margin_percent,guardrail_state,pricing_policy_id,pricing_policy_version,rounding_rule_version,requested_by_email,approved_by_email,approved_at,request_id)
 select pg_temp.rms_id(2),pg_temp.rms_id(3),1,1,'approved','approved_contract_price',25,25,'approved_contract',10,30,60,'price_ok',id,policy_version,rounding_rule_version,'admin@rms.test','admin@rms.test',now(),'RMS-priced-line-fixture'
 from private.stockflow_pricing_policies order by effective_from desc limit 1;
update private.stockflow_order_lines l set pricing_state='approved',approved_pricing_decision_id=d.id
 from private.stockflow_order_pricing_decisions d where l.id=pg_temp.rms_id(3) and d.order_line_id=l.id;
-- Seal the existing producer's decision-ledger snapshot shape, including actual
-- cost and GP evidence so a nested snapshot leak cannot pass on empty fixtures.
insert into private.stockflow_billing_snapshots(id,order_id,snapshot_version,order_version,pricing_payload,snapshot_hash,created_by_email)
 select pg_temp.rms_id(6),pg_temp.rms_id(2),1,1,payload,encode(extensions.digest(payload::text,'sha256'),'hex'),'admin@rms.test'
 from (select jsonb_agg(to_jsonb(d)) payload from private.stockflow_order_pricing_decisions d where order_id=pg_temp.rms_id(2)) s;
update private.stockflow_orders set pricing_state='approved',pricing_snapshot_id=pg_temp.rms_id(6) where id=pg_temp.rms_id(2);
insert into private.stockflow_purchase_orders(id,po_number,supplier_name,status,created_by_email)
 values(pg_temp.rms_id(4),'RMS-PO','RMS supplier','open','admin@rms.test');
insert into private.stockflow_purchase_order_lines(po_id,tally_item_key,item_name,quantity,rate)
 values(pg_temp.rms_id(4),'RMS-ITEM','RMS item',5,10);
insert into private.stockflow_customer_visits(customer_id,visited_on,visited_by,outcome,request_id)
 values(pg_temp.rms_id(1),(now() at time zone 'Asia/Kolkata')::date,'admin@rms.test','met','RMS-VISIT');
insert into private.stockflow_lab_size_reports(customer_id,tests_per_day,stated_monthly_spend_paise,basis,reported_by)
 values(pg_temp.rms_id(1),100,987654,'lab_said','admin@rms.test');

-- Edge index.ts gateway, rpcGateway and routedGateway precedence, including the
-- default order gateway. Non-prefixed read actions are included as well.
create temporary table rms_actions(action text primary key,gateway text not null,payload jsonb not null default '{}');
insert into rms_actions(action,gateway)
 select unnest(string_to_array(actions,',')),'stockflow_'||gateway||'_gateway' from (values
 ('user','session,list_users,list_assignable_users'),
 ('order','bootstrap'),
 ('catalog','get_catalog'),('customer','get_customers'),('recent_products','get_tally_recent_products'),
 ('order_summary','get_order_summary'),('order_list','list_orders'),('order_activity','get_order_events'),('order_detail','get_order_details'),
 ('pricing','get_order_pricing,list_price_contracts,list_pricing_policies,get_customer_price_book,preview_customer_prices,preview_customer_group_margin,get_product_price_impact,list_standard_item_prices'),
 ('submission_recovery','recover_order_submission'),('service','get_service_workspace'),('accounts','get_accounts'),('product_request','list_product_requests'),
 ('purchase','supplier_options,list_purchase_orders'),('po_revision','list_po_corrections'),('letterhead_extras','get_letterhead_extras'),('letterhead','get_letterhead'),('letterhead_ids','get_letterhead_ids'),
 ('po_unlinked','get_unlinked_receipts'),('po_receipt','get_tally_receipts,get_tally_receipt_counts'),('push','push_config'),
 ('requirements','get_requirements'),('requirement_orders','get_requirement_orders'),('stock_alert','get_stock_alerts'),
 ('economics','get_link_suggestions,get_data_checks,get_data_speed_report,get_go_live,get_economic_source_lines,get_economic_exceptions,get_economic_products,get_economic_cost_review,get_economic_line_refs,get_instrument_economics,get_sales_coverage'),
 ('wallet','get_wallet_workspace,get_wallet_account'),('opportunity','get_wallet_diagnoses,get_account_opportunities,get_account_signals,get_opportunity_outcomes'),
 ('action','get_actions_due,get_opportunity_actions,get_action_owners'),('my_actions','get_my_actions'),('contract_window','get_contract_windows'),('today','get_today'),('customer_tier','get_customer_tiers'),
 ('customer_map','get_map_pins,get_not_on_map,get_pin_labs,get_customer_sheet,get_prospects'),('power_map','get_power_map'),('brand_mapping','get_brand_mapping'),
 ('growth','get_growth,get_growth_lab_tiers,get_growth_cohorts,get_growth_period,get_growth_lab_months_period,get_growth_labs_period,get_growth_margin_period,get_growth_brands_period,get_growth_labs,get_growth_brands,get_growth_lab_months,get_growth_margin,get_growth_margin_detail,get_growth_billed_below,get_growth_inbox'),
 ('go_live','get_go_live_daily'),('usage','get_usage_summary'),
 ('growth_account','get_growth_account'),('growth_stopped_items','get_growth_stopped_items')
 ) routing(gateway,actions);
update rms_actions set payload=jsonb_build_object('orderId',pg_temp.rms_id(2)) where action in ('get_order_events','get_order_details','get_order_pricing');
update rms_actions set payload=jsonb_build_object('customerId',pg_temp.rms_id(1)) where action in ('get_tally_recent_products','get_customer_sheet','get_wallet_account','get_account_opportunities','get_account_signals','get_power_map','get_growth_account','get_customer_price_book');
update rms_actions set payload=jsonb_build_object('customerId',pg_temp.rms_id(1),'tallyKeys',jsonb_build_array('RMS-ITEM')) where action='preview_customer_prices';
update rms_actions set payload=jsonb_build_object('customerId',pg_temp.rms_id(1),'itemGroup','Reagents','grossMarginPercent',30) where action='preview_customer_group_margin';
update rms_actions set payload='{"tallyKey":"RMS-ITEM"}' where action='get_product_price_impact';
update rms_actions set payload='{"itemKey":"RMS-ITEM"}' where action in ('supplier_options','get_requirement_orders');
update rms_actions set payload=jsonb_build_object('id',pg_temp.rms_id(4)) where action='get_tally_receipts';
update rms_actions set payload=jsonb_build_object('ids',jsonb_build_array(pg_temp.rms_id(4))) where action='get_tally_receipt_counts';
update rms_actions set payload=jsonb_build_object('orderIds',jsonb_build_array(pg_temp.rms_id(2))) where action='get_customer_tiers';
update rms_actions set payload='{"page":1}' where action in ('list_purchase_orders','get_unlinked_receipts','get_not_on_map','get_requirements','get_stock_alerts','get_my_actions');
update rms_actions set payload='{"pinCode":"599901","page":1}' where action='get_pin_labs';
update rms_actions set payload='{"south":16,"west":76,"north":18,"east":78}' where action='get_map_pins';
update rms_actions set payload=jsonb_build_object('idempotencyKey',pg_temp.rms_id(5)) where action='recover_order_submission';

-- Stock's app/api/requirements uses these separate SQL read branches. app/api/stock
-- calls stockflow-sync with a read key and no actor email, so is outside this sweep.
create temporary table rms_cases as select action,action as label,gateway,payload from rms_actions;
insert into rms_cases
 select 'get_requirements','get_requirements/'||view,'stockflow_requirements_gateway',
 jsonb_build_object('view',view)||case when view in ('item_detail','idle_buyers') then '{"itemKey":"RMS-ITEM"}'::jsonb
 when view in ('idle','to_order') then '{"page":1}'::jsonb else '{}'::jsonb end
 from unnest(array['cover','on_po','late_pos','reorder_check','forecast_trial','idle','to_order','item_detail','idle_buyers']) view;
insert into rms_cases
 select 'get_order_pricing','get_order_pricing/'||view,'stockflow_pricing_gateway',
 jsonb_build_object('view',view)||case when view in ('billing','rate_check') then jsonb_build_object('orderId',pg_temp.rms_id(2))
 when view in ('observed_changes','price_outcomes') then '{"page":1}'::jsonb else '{}'::jsonb end
 from unnest(array['billing','rate_check','observed_changes','price_outcomes','rate_exceptions']) view;

-- Explicit (action,key) allow list. Empty until a non-monetary match is evidenced.
create temporary table rms_allow as
 select * from jsonb_to_recordset('[]'::jsonb) as pairs(action text,key text,kind text);
-- supplier name/metadata wrapper; inner keys are swept and stock_item_detail.sql asserts no rate for Operations
insert into rms_allow values ('get_requirements','supplierPrice','wrapper');
-- Explicit skipped list: none. A payload error is a failure, never a denial.
create temporary table rms_skipped(action text primary key,reason text not null);
create temporary table rms_results(role text,action text,label text,outcome text);
create temporary table rms_failures(message text);

-- Every object key and every scalar (including strings in arrays) retains its
-- exact JSON path. Arrays use ordinality only to locate a leak, never for asserts.
create function pg_temp.rms_walk(doc jsonb,loc text default '$',field text default null)
returns table(path text,key text,value jsonb) language plpgsql as $$
declare k text; v jsonb; n bigint;
begin
 return query select loc,field,doc;
 if jsonb_typeof(doc)='object' then
  for k,v in select e.key,e.value from jsonb_each(doc) e loop
   return query select * from pg_temp.rms_walk(v,loc||'.'||to_jsonb(k)::text,k);
  end loop;
 elsif jsonb_typeof(doc)='array' then
  for v,n in select e.value,e.ordinality from jsonb_array_elements(doc) with ordinality e loop
   return query select * from pg_temp.rms_walk(v,loc||'['||(n-1)||']',null);
  end loop;
 end if;
end $$;
create function pg_temp.rms_call(gateway text,actor text,action text,payload jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
 delete from private.stockflow_request_log where actor_email=actor;
 execute format('select public.%I($1,$2,$3,$4)',gateway) into r using 'rms-test-key',actor,action,payload;
 return r;
end $$;

do $tests$
declare who record; c record; w record; r jsonb; pattern text; denied boolean; returned_count int; denied_count int; skipped_count int; before_role_failures int; problems text;
begin
 if not exists(select 1 from private.stockflow_order_pricing_decisions where order_id=pg_temp.rms_id(2) and approved_rate>0 and gross_profit_amount>0) then
  raise exception 'RMS priced fixture is missing';end if;
 r:=pg_temp.rms_call('stockflow_pricing_gateway','admin@rms.test','get_order_pricing',jsonb_build_object('orderId',pg_temp.rms_id(2),'view','billing'));
 if (r->>'ready')::boolean is distinct from true or not exists(select 1 from jsonb_array_elements(r->'lines') l where (l->>'approvedRate')::numeric>0 and (l->>'amount')::numeric>0) then
  raise exception 'RMS fixture must have a billable line with positive rate and amount';end if;
 for who in select * from (values ('operations','ops@rms.test','OPS'),('warehouse','wh@rms.test','WH'),('billing','bill@rms.test','BILLING')) x(role,email,tag) loop
  select count(*) into before_role_failures from rms_failures;
  pattern:=case when who.role='billing' then 'cost|margin|^gp$|^gp[A-Z_]|[a-z_]gp$|revenue|recovery|investment|capital'
   else 'paise|^rates?$|^rate[A-Z_]|price|amount|totalvalue|margin|^gp$|^gp[A-Z_]|[a-z_]gp$|cost|revenue|spend|discount|outstanding|recovery|investment|capital' end;
  for c in select * from rms_cases order by label loop
   denied:=false;
   begin
    r:=pg_temp.rms_call(c.gateway,who.email,c.action,c.payload);
   exception when sqlstate '42501' or sqlstate 'PT403' then denied:=true;
    when others then
     insert into rms_failures values(format('RMS payload/error role=%s action=%s SQLSTATE=%s: %s',who.role,c.label,sqlstate,sqlerrm));
     insert into rms_results values(who.role,c.action,c.label,'error');
     continue;
   end;
   insert into rms_results values(who.role,c.action,c.label,case when denied then 'denied' else 'returned' end);
   if denied then continue;end if;
   for w in select * from pg_temp.rms_walk(r) loop
    if (w.key ~* pattern and jsonb_typeof(w.value) <> 'null' and not exists(select 1 from rms_allow a where a.action=c.action and a.key=w.key
      and ((a.kind='boolean' and jsonb_typeof(w.value)='boolean')
       or (a.kind='wrapper' and jsonb_typeof(w.value)='object')
       or (a.kind='status' and jsonb_typeof(w.value)='string' and (w.value#>>'{}') ~ '^[a-z_]+$')
       or (a.kind='count' and jsonb_typeof(w.value)='number' and (w.value#>>'{}') ~ '^[0-9]+$'))))
     or (who.role<>'billing' and jsonb_typeof(w.value)='string' and strpos(w.value#>>'{}','₹')>0) then
     insert into rms_failures values(format('RMS money role=%s action=%s path=%s key=%s',who.role,c.label,w.path,coalesce(w.key,'<array string>')));
    end if;
   end loop;
  end loop;
  for c in select unnest(case when who.role='operations' then array['list_orders','get_order_details','get_catalog','list_purchase_orders','get_customers','get_customer_sheet']
   when who.role='billing' then array['list_orders','get_order_details'] else '{}'::text[] end) action loop
   if not exists(select 1 from rms_results x where x.role=who.role and x.label=c.action and outcome='returned') then
    insert into rms_failures values(format('RMS coverage-floor gap role=%s action=%s must return',who.role,c.action));
   end if;
  end loop;
  select count(*) filter(where outcome='returned'),count(*) filter(where outcome='denied') into returned_count,denied_count from rms_results where role=who.role;
  select count(*) into skipped_count from rms_skipped;
  if (select count(*) from rms_failures)>before_role_failures then
   raise notice 'RMS-%: % actions returned, % denied, % skipped (assertions pending)',who.tag,returned_count,denied_count,skipped_count;
  else
   -- Emits PASS RMS-OPS, PASS RMS-WH and PASS RMS-BILLING on a clean sweep.
   raise notice 'PASS RMS-%: % actions returned, % denied, % skipped',who.tag,returned_count,denied_count,skipped_count;
  end if;
 end loop;
 select string_agg(message,E'\n' order by message) into problems from rms_failures;
 if problems is not null then raise exception E'RMS-ALL failed:\n%',problems;end if;
 raise notice 'PASS RMS-ALL';
end $tests$;
rollback;
