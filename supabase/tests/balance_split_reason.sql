-- Disposable migrated database only; run after 20270305130000. All fixtures roll back.
begin;
do $test$
declare
  v_actor text := 'balance-split-reason@test.local';
  v_key text := 'balance-split-reason-key';
  v_item text := 'balance-split-reason-item';
  v_root_number text := 'BALANCE-SPLIT-REASON';
  v_reason text := 'Supplier delayed the batch';
  v_root uuid; v_b1 uuid; v_b2 uuid; v_b3 uuid; v_voluntary uuid; v_voluntary_child uuid;
  v_result jsonb; v_payload jsonb; v_attempt jsonb;
  v_before_order jsonb; v_before_lines jsonb; v_before_events jsonb;
  v_after_order jsonb; v_after_lines jsonb; v_after_events jsonb;
  v_case integer;
begin
  insert into private.stockflow_gateway_config(name,secret_sha256)
  values('orders',encode(extensions.digest(v_key,'sha256'),'hex'))
  on conflict(name) do update set secret_sha256=excluded.secret_sha256;
  insert into public.stockflow_members(email,role,roles,status)
  values(v_actor,'administrator',array['administrator'],'active');
  insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,created_by_email,updated_by_email)
  values(v_root_number,'Split reason customer','confirmed','balance-split-reason-root',v_actor,v_actor)
  returning id into v_root;
  insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
  values(v_root,v_item,'Split reason item',10,0);

  v_result := public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',
    jsonb_build_object('orderId',v_root,'expectedVersion',(select o.version from private.stockflow_orders o where o.id=v_root),
      'idempotencyKey','balance-split-reason-b1','shortfallAction','balance',
      'lines',jsonb_build_array(jsonb_build_object('tallyKey',v_item,'fulfilledQuantity',6))));
  v_b1 := (v_result->'balanceOrder'->>'id')::uuid;
  if not exists(select 1 from private.stockflow_orders o where o.id=v_b1 and o.parent_order_id=v_root
      and o.balance_seq=1 and o.order_number=v_root_number||'-B1' and o.status='confirmed')
    or not exists(select 1 from private.stockflow_order_lines l where l.order_id=v_b1
      and l.quantity=4 and l.fulfilled_quantity=0) then
    raise exception 'First split without a reason did not create B1 with four units';
  end if;

  v_result := public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',
    jsonb_build_object('orderId',v_b1,'expectedVersion',(select o.version from private.stockflow_orders o where o.id=v_b1),
      'idempotencyKey','balance-split-reason-b2','shortfallAction','balance',
      'lines',jsonb_build_array(jsonb_build_object('tallyKey',v_item,'fulfilledQuantity',1))));
  v_b2 := (v_result->'balanceOrder'->>'id')::uuid;
  if not exists(select 1 from private.stockflow_orders o where o.id=v_b2 and o.parent_order_id=v_root
      and o.balance_seq=2 and o.order_number=v_root_number||'-B2' and o.status='confirmed')
    or not exists(select 1 from private.stockflow_order_lines l where l.order_id=v_b2
      and l.quantity=3 and l.fulfilled_quantity=0) then
    raise exception 'Second split without a reason did not create B2 with three units';
  end if;

  select to_jsonb(o) into strict v_before_order from private.stockflow_orders o where o.id=v_b2;
  select jsonb_agg(to_jsonb(l) order by l.id) into v_before_lines
    from private.stockflow_order_lines l where l.order_id=v_b2;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]'::jsonb) into v_before_events
    from private.stockflow_order_events e where e.order_id=v_b2;
  v_payload := jsonb_build_object('orderId',v_b2,'expectedVersion',(v_before_order->>'version')::integer,
    'shortfallAction','balance',
    'lines',jsonb_build_array(jsonb_build_object('tallyKey',v_item,'fulfilledQuantity',1)));
  -- Each failed call must roll back fulfilment, quantity/history, version and audit changes.
  for v_case in 1..5 loop
    v_attempt := v_payload||jsonb_build_object('idempotencyKey','balance-split-reason-reject-'||v_case)
      ||case v_case
        when 1 then '{}'::jsonb
        when 2 then jsonb_build_object('shortfallReason','  ab  ')
        when 3 then jsonb_build_object('shortfallReason',repeat('x',301))
        when 4 then jsonb_build_object('shortfallReason','   ')
        else jsonb_build_object('shortfallAction','cancel') end;
    begin
      perform public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',v_attempt);
      raise exception 'Expected SQLSTATE 22023 for B2 rejection case %',v_case;
    exception when sqlstate '22023' then
      if v_case=1 and position('third split' in sqlerrm)=0 then
        raise exception 'Missing third split explanation: %',sqlerrm;
      end if;
      if v_case=5 and sqlerrm <> 'Shortfall reason must contain 3 to 300 characters for cancel, or at most 300 for balance' then
        raise exception 'Cancel reason rejection changed: %',sqlerrm;
      end if;
    end;
    select to_jsonb(o) into strict v_after_order from private.stockflow_orders o where o.id=v_b2;
    select jsonb_agg(to_jsonb(l) order by l.id) into v_after_lines
      from private.stockflow_order_lines l where l.order_id=v_b2;
    select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]'::jsonb) into v_after_events
      from private.stockflow_order_events e where e.order_id=v_b2;
    if v_after_order is distinct from v_before_order or v_after_lines is distinct from v_before_lines
      or v_after_events is distinct from v_before_events
      or (select count(*) from private.stockflow_orders o where o.parent_order_id=v_root)<>2
      or exists(select 1 from private.stockflow_orders o where o.order_number=v_root_number||'-B3' or o.parent_order_id=v_b2) then
      raise exception 'Rejected B2 call changed rows, lines, version or audit (case %)',v_case;
    end if;
  end loop;

  v_result := public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',
    v_payload||jsonb_build_object('idempotencyKey','balance-split-reason-b3','shortfallReason','  '||v_reason||'  '));
  v_b3 := (v_result->'balanceOrder'->>'id')::uuid;
  if not exists(select 1 from private.stockflow_orders o where o.id=v_b3 and o.parent_order_id=v_root
      and o.balance_seq=3 and o.order_number=v_root_number||'-B3' and o.status='confirmed')
    or not exists(select 1 from private.stockflow_order_lines l where l.order_id=v_b3
      and l.quantity=2 and l.fulfilled_quantity=0 and l.batch_number is null and l.expiry_date is null)
    or not exists(select 1 from private.stockflow_order_lines l where l.order_id=v_b2
      and l.quantity=1 and l.original_quantity=3 and l.fulfilled_quantity=1)
    or not exists(select 1 from private.stockflow_orders o where o.id=v_b2
      and o.version=(v_before_order->>'version')::integer+1) then
    raise exception 'Valid third split did not create the expected -B3 and trim B2';
  end if;
  if not exists(select 1 from private.stockflow_order_events e where e.order_id=v_b2
      and e.event_type='balance_order_created' and e.metadata->>'reason'=v_reason
      and e.metadata->>'parentOrderId'=v_root::text and e.metadata->>'splitFromOrderId'=v_b2::text
      and e.metadata->>'balanceOrderId'=v_b3::text)
    or not exists(select 1 from private.stockflow_order_events e where e.order_id=v_b3
      and e.event_type='order_created' and e.metadata->>'reason'=v_reason
      and e.metadata->>'parentOrderId'=v_root::text and e.metadata->>'splitFromOrderId'=v_b2::text) then
    raise exception 'Third split reason missing or untrimmed in parent/child audit metadata';
  end if;

  insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,created_by_email,updated_by_email)
  values(v_root_number||'-VOLUNTARY','Voluntary reason customer','confirmed','balance-split-reason-voluntary',v_actor,v_actor)
  returning id into v_voluntary;
  insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
  values(v_voluntary,v_item,'Split reason item',10,0);
  v_payload := jsonb_build_object('orderId',v_voluntary,
    'expectedVersion',(select o.version from private.stockflow_orders o where o.id=v_voluntary),'shortfallAction','balance',
    'lines',jsonb_build_array(jsonb_build_object('tallyKey',v_item,'fulfilledQuantity',6)));
  for v_case in 1..3 loop
    begin
      perform public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',
        v_payload||jsonb_build_object('idempotencyKey','balance-split-reason-voluntary-reject-'||v_case,
          'shortfallReason',case v_case when 1 then '  ab  ' when 2 then repeat('x',301) else '   ' end));
      raise exception 'Invalid voluntary first-split reason accepted (case %)',v_case;
    exception when sqlstate '22023' then null;
    end;
  end loop;
  v_result := public.stockflow_fulfilment_gateway(v_key,v_actor,'save_fulfilment',
    v_payload||jsonb_build_object('idempotencyKey','balance-split-reason-voluntary-b1','shortfallReason','  '||v_reason||'  '));
  v_voluntary_child := (v_result->'balanceOrder'->>'id')::uuid;
  if not exists(select 1 from private.stockflow_orders o where o.id=v_voluntary_child
      and o.parent_order_id=v_voluntary and o.balance_seq=1 and o.order_number=v_root_number||'-VOLUNTARY-B1')
    or not exists(select 1 from private.stockflow_order_events e where e.order_id=v_voluntary
      and e.event_type='balance_order_created' and e.metadata->>'reason'=v_reason
      and e.metadata->>'balanceOrderId'=v_voluntary_child::text)
    or not exists(select 1 from private.stockflow_order_events e where e.order_id=v_voluntary_child
      and e.event_type='order_created' and e.metadata->>'reason'=v_reason
      and e.metadata->>'parentOrderId'=v_voluntary::text) then
    raise exception 'Voluntary first-split reason did not create B1 with both trimmed audit reasons';
  end if;
  raise notice 'PASS balance split reasons: B1/B2 optional, B3 required, rejection rollback, audit and cancel';
end $test$;
rollback;
