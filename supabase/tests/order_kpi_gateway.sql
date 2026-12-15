begin;
-- Order KPI input: roles, cohort boundaries, invoice ambiguity and no money.
-- Fixture prefix e7a40000 is distinct from other test fixtures.
create or replace function private.stockflow_order_kpi_cohort_start() returns timestamptz
language sql immutable as $$ select timestamptz '2026-01-01 00:00+05:30' $$;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('order-kpi-test-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status) values
 ('kpi-admin@test.local','administrator',array['administrator'],'active'),
 ('kpi-manager@test.local','management',array['management'],'active'),
 ('kpi-operations@test.local','operations',array['operations'],'active'),
 ('kpi-sales@test.local','sales',array['sales'],'active'),
 ('kpi-billing@test.local','billing',array['billing'],'active'),
 ('kpi-warehouse@test.local','warehouse',array['warehouse'],'active');

create function pg_temp.kpi_order(n int) returns uuid language sql immutable as $$
 select ('e7a40000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;

create function pg_temp.kpi(p_actor text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
 v:=public.stockflow_order_kpi_gateway('order-kpi-test-key',p_actor||'@test.local','get_order_kpi_report','{}');
 -- Walk object keys at every depth, including arrays; identifiers are permitted,
 -- but amount/price/value keys (including compound names) must never be returned.
 if exists (
  with recursive nodes(value) as (
   select v
   union all
   select child.value from nodes n cross join lateral (
    select a.value from jsonb_array_elements(case when jsonb_typeof(n.value)='array' then n.value else '[]'::jsonb end) a
    union all
    select o.value from jsonb_each(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) o
   ) child
  )
  select 1 from nodes n cross join lateral
   jsonb_object_keys(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) k
  where k ~* '(amount|price|value)'
 ) then raise exception 'KPI money key in report';end if;
 return v;
end$$;

create function pg_temp.kpi_err(p_actor text,p_action text,p_payload jsonb,p_expected text,
 p_key text default 'order-kpi-test-key') returns void language plpgsql as $$
begin
 begin
  perform public.stockflow_order_kpi_gateway(p_key,p_actor||'@test.local',p_action,p_payload);
 exception when others then
  if sqlstate=p_expected then return;end if;
  raise exception 'KPI expected % for % % as %, got % %',p_expected,p_action,p_payload,p_actor,sqlstate,sqlerrm;
 end;
 raise exception 'KPI expected % for % % as %, got success',p_expected,p_action,p_payload,p_actor;
end$$;

do $permissions$
declare v_actor text; v jsonb;
begin
 foreach v_actor in array array['kpi-admin','kpi-manager','kpi-operations'] loop
  v:=pg_temp.kpi(v_actor);
  if jsonb_typeof(v->'orders') is distinct from 'array' then raise exception 'KPI missing orders for %',v_actor;end if;
 end loop;
 foreach v_actor in array array['kpi-sales','kpi-billing','kpi-warehouse','kpi-unknown'] loop
  perform pg_temp.kpi_err(v_actor,'get_order_kpi_report','{}','42501');
 end loop;
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report','{}','42501','wrong-key');
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report','{}','42501',null);
 perform pg_temp.kpi_err('kpi-admin','write','{}','22023');
 perform pg_temp.kpi_err('kpi-admin',null,'{}','22023');
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report','{"unexpected":true}','22023');
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report','[]','22023');
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report','null','22023');
 perform pg_temp.kpi_err('kpi-admin','get_order_kpi_report',null,'22023');
 if has_function_privilege('anon','public.stockflow_order_kpi_gateway(text,text,text,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.stockflow_order_kpi_gateway(text,text,text,jsonb)','EXECUTE')
  or not has_function_privilege('service_role','public.stockflow_order_kpi_gateway(text,text,text,jsonb)','EXECUTE') then
  raise exception 'KPI gateway grants';end if;
 if not exists(select 1 from pg_proc where oid='public.stockflow_order_kpi_gateway(text,text,text,jsonb)'::regprocedure
  and provolatile='s' and prosecdef and proconfig @> array['search_path=pg_catalog, public, private, extensions','statement_timeout=15s']) then
  raise exception 'KPI gateway stability, security or configuration';end if;
 raise notice 'PASS KPI-A: role matrix, key/action/payload validation and grants';
end$permissions$;

do $fixtures$
declare v_start timestamptz:=private.stockflow_order_kpi_cohort_start();
begin
 insert into private.stockflow_orders(id,order_number,customer_name,status,idempotency_key,created_by_email,updated_by_email,created_at,archived_at)
 select pg_temp.kpi_order(n),'KPI-TEST-'||n,'KPI Lab','confirmed','kpi-fixture-'||n,'kpi-admin@test.local','kpi-admin@test.local',
  case when n=4 then v_start-interval '1 microsecond' when n=5 then transaction_timestamp()+interval '1 day'
   when n=1 then v_start else v_start+interval '1 hour' end,
  case when n=3 then transaction_timestamp() end
 from generate_series(1,5) n;
 insert into private.stockflow_order_events(order_id,event_type,actor_email,actor_role,created_at)
 values(pg_temp.kpi_order(2),'archived_test_order','kpi-admin@test.local','administrator',v_start);
 insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
 values(pg_temp.kpi_order(1),'kpi-item','KPI Item',2,1);
 insert into private.stockflow_order_events(order_id,event_type,from_status,to_status,actor_email,actor_role,metadata,created_at) values
  (pg_temp.kpi_order(1),'order_edited','confirmed','confirmed','kpi-admin@test.local','administrator',
   '{"before":{"lines":[{"tallyKey":"kpi-item","quantity":1}]},"after":{"lines":[{"tallyKey":"kpi-item","quantity":2}]}}',v_start),
  (pg_temp.kpi_order(1),'fulfilment_updated','confirmed','confirmed','kpi-admin@test.local','administrator',
   '{"after":{"lines":[{"tallyKey":"kpi-item","fulfilledQuantity":1}]},"linesUpdated":1}',v_start),
  (pg_temp.kpi_order(1),'billing_reconciliation_reviewed','confirmed','confirmed','kpi-admin@test.local','administrator',
   '{"outcome":"tally_corrected"}',v_start),
  (pg_temp.kpi_order(1),'order_note_added','confirmed','confirmed','kpi-admin@test.local','administrator',
   '{"amount":999,"price":888,"value":777}',v_start);
end$fixtures$;

-- Isolate the no-invoice branch from any pre-existing cohort rows; rollback the
-- temporary archive immediately, without removing business history.
savepoint kpi_no_invoice;
update private.stockflow_orders set archived_at=now()
where archived_at is null and tally_invoice_number is not null;
do $no_invoice$
begin
 if pg_temp.kpi('kpi-admin')->'tallyInvoices' is distinct from 'null'::jsonb then
  raise exception 'KPI invoices must be null when the cohort has no invoice reference';end if;
 raise notice 'PASS KPI-B: no cohort invoice reference returns null';
end$no_invoice$;
rollback to savepoint kpi_no_invoice;

update private.stockflow_orders set tally_invoice_number=' KPI-Exact , 000123, 0000' where id=pg_temp.kpi_order(1);
insert into public.stockflow_snapshots(id,company,fetched_at,payload)
values('suprabha','KPI fixture',now()::text,jsonb_build_object('fetchedAtIso',now(),'tallyInvoices','[
 {"voucherNumber":"\t kpi-exact \u00a0","reference":"KPI-TEST-1","party":"KPI Lab","date":"20261216","masterId":"exact","amount":999,"price":888,"value":777,"lineItems":[{"itemName":"KPI Item","quantity":1,"amount":999,"price":888,"value":777}]},
 {"voucherNumber":"SD/26-27/000123","party":"KPI Lab","masterId":"numeric"},
 {"voucherNumber":"SD/26-27/000123","party":"Another Lab","masterId":"duplicate"},
 {"voucherNumber":"SD/25-26/123","masterId":"other-year"},
 {"voucherNumber":"SD/26-27/0000","masterId":"zero"},
 {"voucherNumber":"KPI-Unrelated","reference":"KPI-TEST-1","masterId":"unrelated","amount":999}
]'::jsonb))
on conflict(id) do update set company=excluded.company,fetched_at=excluded.fetched_at,payload=excluded.payload;

do $report$
declare v jsonb; v_order jsonb; v_actor text;
begin
 foreach v_actor in array array['kpi-admin','kpi-manager','kpi-operations'] loop
  v:=pg_temp.kpi(v_actor);
  select o into v_order from jsonb_array_elements(v->'orders') o where o->>'orderNumber'='KPI-TEST-1';
  if v_order is null then raise exception 'KPI start-boundary order missing for %',v_actor;end if;
  if exists(select 1 from jsonb_array_elements(v->'orders') o
   where o->>'orderNumber' in ('KPI-TEST-2','KPI-TEST-3','KPI-TEST-4','KPI-TEST-5')) then
   raise exception 'KPI included audited test, archived, pre-pilot or future order';end if;
  if v_order->>'customerName' is distinct from 'KPI Lab'
   or v_order->>'tallyInvoiceNumber' is distinct from ' KPI-Exact , 000123, 0000'
   or v_order->'lines' is distinct from '[{"tallyKey":"kpi-item","itemName":"KPI Item","quantity":2,"fulfilledQuantity":1}]'::jsonb
   or jsonb_array_length(v_order->'events')<>3
   or v_order#>'{events,0,beforeLines}' is distinct from '[{"tallyKey":"kpi-item","quantity":1}]'::jsonb
   or v_order#>'{events,0,afterLines}' is distinct from '[{"tallyKey":"kpi-item","quantity":2}]'::jsonb
   or v_order#>>'{events,1,linesUpdated}' is distinct from '1'
   or v_order#>>'{events,2,outcome}' is distinct from 'tally_corrected' then
   raise exception 'KPI order input shape or audit evidence changed';end if;
  if (select jsonb_agg(i->>'masterId' order by i->>'masterId') from jsonb_array_elements(v->'tallyInvoices') i)
   is distinct from '["duplicate","exact","numeric","other-year","zero"]'::jsonb then
   raise exception 'KPI invoice prefilter omitted candidates or retained unrelated invoice';end if;
  if (select count(*) from jsonb_array_elements(v->'tallyInvoices') i where i->>'voucherNumber'='SD/26-27/000123')<>2 then
   raise exception 'KPI collapsed duplicate voucher ambiguity';end if;
  if v#>'{tallyInvoices,0,lineItems}' is distinct from '[{"itemName":"KPI Item","quantity":1}]'::jsonb then
   raise exception 'KPI invoice line projection';end if;
 end loop;
 raise notice 'PASS KPI-C: cohort, order input, exact/numeric/zero matches, duplicate ambiguity and no money keys';
end$report$;
rollback;
