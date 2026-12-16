-- Disposable migrated database only; all fixtures and changes roll back.
begin;
do $test$
declare
  v_parent uuid;
  v_ordinary uuid;
  v_balance uuid;
  v_open_balances uuid[] := array[]::uuid[];
  v_status text;
  v_seq integer := 0;
  v_result jsonb;
  v_returned_ids uuid[];
begin
  insert into private.stockflow_gateway_config(name,secret_sha256)
  values('orders',encode(extensions.digest('balance-backlog-key','sha256'),'hex'))
  on conflict(name) do update set secret_sha256=excluded.secret_sha256;
  insert into public.stockflow_members(email,role,roles,status)
  values('balance-backlog-admin@test.local','administrator',array['administrator'],'active');
  -- Isolate the list response; rollback restores existing orders.
  update private.stockflow_orders o set archived_at=now() where o.archived_at is null;

  insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,
    created_by_email,updated_by_email)
  values('BALANCE-BACKLOG-PARENT','Backlog customer','packed','balance-backlog-parent',
    'balance-backlog-admin@test.local','balance-backlog-admin@test.local') returning id into v_parent;
  insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity,original_quantity)
  values(v_parent,'backlog-item','Backlog item',6,6,10);
  insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,
    created_by_email,updated_by_email)
  values('BALANCE-BACKLOG-ORDINARY','Backlog customer','confirmed','balance-backlog-ordinary',
    'balance-backlog-admin@test.local','balance-backlog-admin@test.local') returning id into v_ordinary;
  insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
  values(v_ordinary,'backlog-item','Backlog item',4,0);

  if (select private.stockflow_order_matches_filter(o,'backlog',null,null)
      from private.stockflow_orders o where o.id=v_parent) is distinct from false then
    raise exception 'Backlog included the short-pack parent';
  end if;
  if (select private.stockflow_order_matches_filter(o,'backlog',null,null)
      from private.stockflow_orders o where o.id=v_ordinary) is distinct from false then
    raise exception 'Backlog included an ordinary order';
  end if;

  foreach v_status in array array['confirmed','packed','delivered','cancelled'] loop
    v_seq := v_seq+1;
    insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,
      created_by_email,updated_by_email,parent_order_id,balance_seq)
    values('BALANCE-BACKLOG-PARENT-B'||v_seq,'Backlog customer',v_status,'balance-backlog-child-'||v_seq,
      'balance-backlog-admin@test.local','balance-backlog-admin@test.local',v_parent,v_seq)
    returning id into v_balance;
    insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
    values(v_balance,'backlog-item','Backlog item',4,case when v_status in ('packed','delivered') then 4 else 0 end);
    if (select private.stockflow_order_matches_filter(o,'backlog',null,null)
        from private.stockflow_orders o where o.id=v_balance)
        is distinct from (v_status not in ('delivered','cancelled')) then
      raise exception 'Backlog filter mismatch for % balance order',v_status;
    end if;
    if v_status in ('confirmed','packed') then
      v_open_balances := array_append(v_open_balances,v_balance);
    end if;
  end loop;

  v_result := public.stockflow_order_list_gateway('balance-backlog-key','balance-backlog-admin@test.local',
    'list_orders','{"status":"backlog"}'::jsonb);
  select array_agg((listed.value->>'id')::uuid order by (listed.value->>'id')::uuid)
    into v_returned_ids from jsonb_array_elements(v_result->'orders') listed(value);
  if v_returned_ids is distinct from (select array_agg(expected.id order by expected.id)
      from unnest(v_open_balances) expected(id))
    or (v_result#>>'{pagination,total}')::integer is distinct from 2 then
    raise exception 'Backlog gateway must return exactly the confirmed and packed balance orders: %',v_result->'orders';
  end if;
  raise notice 'PASS backlog: open and packed balances only; parent, ordinary, delivered and cancelled excluded';
end $test$;
rollback;
