begin;
set local statement_timeout='120s';
create function pg_temp.cto_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Clear test orders: %',label; end if; end $$;

do $test$
declare
 a uuid; b uuid; c uuid; z uuid; run_id uuid; result jsonb; before_commands bigint;
 original_status text; before_orders jsonb; before_events jsonb; role_name text; bad uuid[];
 approval text := 'owner approved 14 Dec 2026 09:00 IST';
begin
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key)
 values('Clear test A','cto@test.local','cto@test.local','cto-a') returning id,status into a,original_status;
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key)
 values('Clear test B','cto@test.local','cto@test.local','cto-b') returning id into b;
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key)
 values('Clear test C','cto@test.local','cto@test.local','cto-c') returning id into c;
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key,archived_at)
 values('Clear test Z','cto@test.local','cto@test.local','cto-z',now()) returning id into z;
 insert into private.stockflow_order_tally_invoices(voucher_reference,order_id) values('cto-invoice',a);
 select count(*) into before_commands from private.stockflow_command_results;

 result:=private.stockflow_clear_test_orders(array[a,b],approval);
 run_id:=(result->>'runId')::uuid;
 perform pg_temp.cto_assert(result->>'archived'='2' and run_id is not null and result->>'approval'=approval,'C1 return');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_orders where id=any(array[a,b])
  and archived_at is not null and status=original_status and tally_invoice_number is null
  and updated_by_email='test-order clearing ('||approval||')')=2,'C1 archived, status and marker');
 perform pg_temp.cto_assert(exists(select 1 from private.stockflow_orders where id=c and archived_at is null),'C1 C open');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_order_events
  where event_type='archived_test_order' and metadata->>'runId'=run_id::text)=2,'C1 two events');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_order_events where event_type='archived_test_order'
  and metadata->>'runId'=run_id::text and order_id=any(array[a,b]) and actor_role='system'
  and actor_email='test-order-clearing' and from_status=original_status and to_status=original_status
  and reason='Test order cleared at go-live' and metadata->>'approval'=approval)=2,'C1 event fields');
 perform pg_temp.cto_assert(exists(select 1 from private.stockflow_order_tally_invoices where voucher_reference='cto-invoice' and order_id=a),'C1 Tally retained');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_command_results)=before_commands,'C1 commands unchanged');
 raise notice 'PASS C1';

 select jsonb_agg(to_jsonb(o) order by id) into before_orders from private.stockflow_orders o where id=any(array[a,b,c,z]);
 select coalesce(jsonb_agg(to_jsonb(e) order by id),'[]'::jsonb) into before_events
 from private.stockflow_order_events e where order_id=any(array[a,b,c,z]);
 foreach bad slice 1 in array array[array[c,z],array[c,gen_random_uuid()],array[a,b]] loop
  begin
   perform private.stockflow_clear_test_orders(bad,approval);
   raise exception 'C2 invalid order accepted';
  exception when sqlstate 'P0002' then perform pg_temp.cto_assert(sqlstate='P0002','C2 missing or archived SQLSTATE'); end;
 end loop;
 begin
  perform private.stockflow_clear_test_orders(array[c],'ok');
  raise exception 'C2 short approval accepted';
 exception when sqlstate '22023' then perform pg_temp.cto_assert(sqlstate='22023','C2 approval SQLSTATE'); end;
 begin
  perform private.stockflow_clear_test_orders(array[]::uuid[],approval);
  raise exception 'C2 empty array accepted';
 exception when sqlstate '22023' then perform pg_temp.cto_assert(sqlstate='22023','C2 empty SQLSTATE'); end;
 begin
  perform private.stockflow_clear_test_orders(array[c,c],approval);
  raise exception 'C2 duplicate accepted';
 exception when sqlstate '22023' then perform pg_temp.cto_assert(sqlstate='22023','C2 duplicate SQLSTATE'); end;
 begin
  perform private.stockflow_clear_test_orders(array[c,null::uuid],approval);
  raise exception 'C2 null accepted';
 exception when sqlstate '22023' then perform pg_temp.cto_assert(sqlstate='22023','C2 null SQLSTATE'); end;
 perform pg_temp.cto_assert((select jsonb_agg(to_jsonb(o) order by id) from private.stockflow_orders o
  where id=any(array[a,b,c,z]))=before_orders,'C2 orders unchanged including C open');
 perform pg_temp.cto_assert((select coalesce(jsonb_agg(to_jsonb(e) order by id),'[]'::jsonb) from private.stockflow_order_events e
  where order_id=any(array[a,b,c,z]))=before_events,'C2 events unchanged');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_command_results)=before_commands,'C2 commands unchanged');
 raise notice 'PASS C2';

 result:=private.stockflow_restore_test_orders(run_id);
 perform pg_temp.cto_assert(result->>'restored'='2' and result->>'runId'=run_id::text,'C3 return');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_orders where id=any(array[a,b])
  and archived_at is null and status=original_status and updated_by_email='test-order clearing undo')=2,'C3 restored');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_order_events
  where event_type='restored_test_order' and metadata->>'runId'=run_id::text)=2,'C3 restore events');
 perform pg_temp.cto_assert((select jsonb_agg(to_jsonb(e) order by id) from private.stockflow_order_events e
  where order_id=any(array[a,b,c,z]) and event_type<>'restored_test_order')=before_events,'C3 archive events immutable');
 begin
  perform private.stockflow_restore_test_orders(gen_random_uuid());
  raise exception 'C3 unknown run accepted';
 exception when sqlstate 'P0002' then perform pg_temp.cto_assert(sqlstate='P0002','C3 unknown SQLSTATE'); end;
 raise notice 'PASS C3';

 -- Existing SQL tests assert privileges without switching roles.
 foreach role_name in array array['authenticated','anon','service_role'] loop
  perform pg_temp.cto_assert(not has_function_privilege(role_name,'private.stockflow_clear_test_orders(uuid[],text)','EXECUTE'),'C4 clear revoked for '||role_name);
  perform pg_temp.cto_assert(not has_function_privilege(role_name,'private.stockflow_restore_test_orders(uuid)','EXECUTE'),'C4 restore revoked for '||role_name);
 end loop;
 raise notice 'PASS C4';
end $test$;
do $test$
declare
 p1 uuid; p2 uuid; p3 uuid; v1 integer; v2 integer; result jsonb; run_id uuid; role_name text;
 approval text := 'owner approved 14 Dec 2026 09:00 IST';
begin
 insert into private.stockflow_purchase_orders(po_number,supplier_name,status,created_by_email)
 values('cto-'||gen_random_uuid()::text,'Clear test supplier','open','cto@test.local') returning id,version into p1,v1;
 insert into private.stockflow_purchase_orders(po_number,supplier_name,status,created_by_email)
 values('cto-'||gen_random_uuid()::text,'Clear test supplier','received','cto@test.local') returning id,version into p2,v2;
 insert into private.stockflow_purchase_order_lines(po_id,tally_item_key,item_name,quantity,received_quantity,rate)
 values(p2,'cto-received','Clear test received item',4,4,123);
 insert into private.stockflow_purchase_orders(po_number,supplier_name,status,created_by_email,cancelled_reason)
 values('cto-'||gen_random_uuid()::text,'Clear test supplier','cancelled','cto@test.local','Old test') returning id into p3;

 result:=private.stockflow_clear_test_purchase_orders(array[p1,p2],approval);
 run_id:=(result->>'runId')::uuid;
 perform pg_temp.cto_assert(result->>'cancelled'='2' and run_id is not null and result->>'approval'=approval,'C5 return');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_purchase_orders where id=any(array[p1,p2])
  and status='cancelled' and cancelled_reason like 'Test PO, cleared at go-live (%')=2,'C5 cancelled and reason');
 perform pg_temp.cto_assert((select version=v1+1 from private.stockflow_purchase_orders where id=p1)
  and (select version=v2+1 from private.stockflow_purchase_orders where id=p2),'C5 versions increment once');
 perform pg_temp.cto_assert(exists(select 1 from private.stockflow_purchase_order_lines
  where po_id=p2 and received_quantity=quantity),'C5 received quantity retained');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_purchase_order_events
  where event_type='cancel_purchase_order' and metadata->>'runId'=run_id::text)=2,'C5 two events');
 perform pg_temp.cto_assert((select count(*) from private.stockflow_purchase_order_events
  where event_type='cancel_purchase_order' and metadata->>'runId'=run_id::text
  and actor_email='test-order-clearing' and metadata->>'approval'=approval and metadata->'testClearing'='true'::jsonb
  and ((po_id=p1 and metadata->>'previousStatus'='open')
    or (po_id=p2 and metadata->>'previousStatus'='received')))=2,'C5 previous statuses and event fields');
 begin
  perform private.stockflow_clear_test_purchase_orders(array[p3],approval);
  raise exception 'C5 already cancelled accepted';
 exception when sqlstate 'P0002' then null; end;
 begin
  perform private.stockflow_clear_test_purchase_orders(array[p1],approval);
  raise exception 'C5 repeat accepted';
 exception when sqlstate 'P0002' then null; end;
 begin
  perform private.stockflow_clear_test_purchase_orders(array[p1,p1],approval);
  raise exception 'C5 duplicate accepted';
 exception when sqlstate '22023' then null; end;
 foreach role_name in array array['authenticated','anon','service_role'] loop
  perform pg_temp.cto_assert(not has_function_privilege(role_name,'private.stockflow_clear_test_purchase_orders(uuid[],text)','EXECUTE'),'C5 clear POs revoked for '||role_name);
 end loop;
 raise notice 'PASS C5';
end $test$;
rollback;
