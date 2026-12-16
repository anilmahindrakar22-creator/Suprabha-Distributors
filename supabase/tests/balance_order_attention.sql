-- Disposable fully migrated database only; fixtures and history roll back.
begin;
alter table public.stockflow_members drop constraint if exists stockflow_members_roles_pending_union;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('balance-attention-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,status,roles) values
 ('balance-attention-admin@test.local','administrator','active',array['administrator']),
 ('balance-attention-sales@test.local','sales','active',array['sales']);
-- Exercise the supported restricted-role policy rather than assuming seed scope.
update private.stockflow_role_order_scopes set scope='created_by' where role='sales';
-- Isolate the capped Today lane; rollback restores all existing orders.
update private.stockflow_orders set archived_at=now() where archived_at is null;

create function pg_temp.ba_assert(ok boolean,message text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'Balance attention: %',message;end if;
end$$;

-- Today has a narrower normal-status rule than the attention filter / summaries.
create function pg_temp.ba_check(today_count integer,attention_count integer,
 balance_id uuid,today_visible boolean,attention_visible boolean,
 expected_subtitle text default null) returns void language plpgsql as $$
declare output jsonb; row_data jsonb; summary jsonb; list_data jsonb;
begin
 output:=public.stockflow_today_gateway('balance-attention-key','balance-attention-admin@test.local','get_today','{}');
 perform pg_temp.ba_assert((output#>>'{unblock,total}')::integer=today_count,'Today total');
 select value into row_data from jsonb_array_elements(output#>'{unblock,rows}')
 where value#>>'{target,orderId}'=balance_id::text and value->>'type'='stuck_order';
 perform pg_temp.ba_assert((row_data is not null)=today_visible,'Today balance visibility');
 if expected_subtitle is not null then
  perform pg_temp.ba_assert(row_data->>'subtitle'=expected_subtitle,'Today waiting subtitle');
 end if;
 -- No approved rates: the existing unknown-value behavior must remain intact.
 perform pg_temp.ba_assert(not exists(select 1 from jsonb_array_elements(output#>'{unblock,rows}')
  where value->>'type'<>'stuck_order' or value->'valuePaise' is distinct from 'null'::jsonb),
  'Today item type / unknown money');
 summary:=private.stockflow_operations_summary('balance-attention-admin@test.local',array['administrator']);
 perform pg_temp.ba_assert((summary->>'needsAttention')::integer=attention_count,'array summary count');
 summary:=private.stockflow_operations_summary('balance-attention-admin@test.local','administrator'::text);
 perform pg_temp.ba_assert((summary->>'needsAttention')::integer=attention_count,'scalar summary count');
 perform pg_temp.ba_assert((select private.stockflow_order_matches_filter(o,'attention','',null)
  from private.stockflow_orders o where o.id=balance_id)=attention_visible,'attention filter balance');
 list_data:=public.stockflow_order_list_gateway('balance-attention-key','balance-attention-admin@test.local',
  'list_orders','{"status":"attention","pageSize":20}');
 perform pg_temp.ba_assert((list_data#>>'{pagination,total}')::integer=attention_count,'attention list total');
 perform pg_temp.ba_assert(exists(select 1 from jsonb_array_elements(list_data->'orders')
  where value->>'id'=balance_id::text)=attention_visible,'attention list balance visibility');
 -- Sales cannot read these administrator-created fixtures, even after 7 days.
 list_data:=public.stockflow_order_list_gateway('balance-attention-key','balance-attention-sales@test.local',
  'list_orders','{"status":"attention"}');
 perform pg_temp.ba_assert((list_data#>>'{pagination,total}')::integer=0,'sales list scope');
 summary:=private.stockflow_operations_summary('balance-attention-sales@test.local',array['sales']);
 perform pg_temp.ba_assert((summary->>'needsAttention')::integer=0,'sales summary scope');
 begin
  perform public.stockflow_today_gateway('balance-attention-key','balance-attention-sales@test.local','get_today','{}');
  raise exception 'Sales unexpectedly admitted to Today';
 exception when sqlstate 'PT403' then null;
 end;
end$$;

do $checks$
declare parent_id uuid; normal_id uuid; balance_id uuid; customer uuid; line_id uuid;
begin
 insert into private.stockflow_customers(name,tally_key,created_by_email)
 values('Balance attention lab','BALANCE-ATTENTION-LAB','balance-attention-admin@test.local') returning id into customer;
 insert into private.stockflow_orders(order_number,customer_id,customer_name,source,status,idempotency_key,
  created_by_email,updated_by_email) values
 ('BALANCE-ATTENTION-PARENT',customer,'Balance attention lab','phone','delivered','balance-attention-parent',
  'balance-attention-admin@test.local','balance-attention-admin@test.local') returning id into parent_id;
 insert into private.stockflow_orders(order_number,customer_id,customer_name,source,status,idempotency_key,
  created_by_email,updated_by_email,created_at,updated_at) values
 ('BALANCE-ATTENTION-NORMAL',customer,'Balance attention lab','phone','confirmed','balance-attention-normal',
  'balance-attention-admin@test.local','balance-attention-admin@test.local',now()-interval '2 days',now()-interval '30 hours')
 returning id into normal_id;
 insert into private.stockflow_orders(order_number,customer_id,customer_name,source,status,idempotency_key,
  created_by_email,updated_by_email,created_at,updated_at,parent_order_id,balance_seq) values
 ('BALANCE-ATTENTION-PARENT-B1',customer,'Balance attention lab','phone','confirmed','balance-attention-child',
  'balance-attention-admin@test.local','balance-attention-admin@test.local',now()-interval '2 days',
  now()-interval '30 hours',parent_id,1) returning id into balance_id;
 insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,base_unit,quantity,fulfilled_quantity)
 values(normal_id,'BALANCE-ATTENTION-ITEM','Attention reagent','Nos',3,0);
 insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,base_unit,quantity,fulfilled_quantity)
 values(balance_id,'BALANCE-ATTENTION-ITEM','Attention reagent','Nos',3,0) returning id into line_id;
 -- Ordinary stale confirmed: attention, but never a normal Today stuck_order.
 -- The two-day waiting balance is excluded from both despite its old updated_at.
 perform pg_temp.ba_check(0,1,balance_id,false,false);
 -- Use a real Today stuck status for the normal stale positive case.
 update private.stockflow_orders set status='packed',updated_at=now()-interval '30 hours' where id=normal_id;
 perform pg_temp.ba_check(1,1,balance_id,false,false);
 -- Strict boundary: exactly seven days still waits quietly.
 update private.stockflow_orders set created_at=now()-interval '7 days' where id=balance_id;
 perform pg_temp.ba_check(1,1,balance_id,false,false);
 -- created_at drives this rule even when updated_at is fresh.
 update private.stockflow_orders set created_at=now()-interval '8 days',updated_at=now() where id=balance_id;
 perform pg_temp.ba_check(2,2,balance_id,true,true,'Waiting for stock for over 7 days');
 update private.stockflow_orders set updated_at=now()-interval '30 hours' where id=balance_id;
 perform pg_temp.ba_check(2,2,balance_id,true,true,'Waiting for stock for over 7 days');
 -- Any positive fulfilment removes the waiting exemption.
 update private.stockflow_order_lines set fulfilled_quantity=1 where id=line_id;
 update private.stockflow_orders set created_at=now()-interval '2 days',updated_at=now()-interval '30 hours'
 where id=balance_id;
 -- With fulfilment, confirmed resumes normal rules: attention only, not Today.
 perform pg_temp.ba_check(1,2,balance_id,false,true);
 -- Another status also resumes normal rules, including Today for stale packed.
 update private.stockflow_order_lines set fulfilled_quantity=0 where id=line_id;
 update private.stockflow_orders set status='packed',updated_at=now()-interval '30 hours' where id=balance_id;
 perform pg_temp.ba_check(2,2,balance_id,true,true,'packed for over 24 hours');
 raise notice 'PASS: normal, waiting, seven-day boundary, aged, packed and scoped balance attention';
end$checks$;
rollback;
