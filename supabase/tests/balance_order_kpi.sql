-- Disposable migrated database only; fixtures and cohort override roll back.
begin;
create or replace function private.stockflow_order_kpi_cohort_start() returns timestamptz
language sql stable as $$ select transaction_timestamp() $$;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('balance-kpi-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status)
values('balance-kpi@test.local','administrator',array['administrator'],'active');

do $test$
declare parent uuid; child uuid; second_child uuid; v jsonb; row_data jsonb; n int;
begin
  for n in 1..3 loop
    insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,created_by_email,updated_by_email)
    values('BALANCE-KPI-'||n,'KPI private customer','confirmed','balance-kpi-fixture-'||n,
      'balance-kpi@test.local','balance-kpi@test.local') returning id into parent;
    insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
    values(parent,'balance-kpi-item','KPI item',10,0);
    perform public.stockflow_fulfilment_gateway('balance-kpi-key','balance-kpi@test.local','save_fulfilment',
      jsonb_build_object('orderId',parent,'expectedVersion',(select version from private.stockflow_orders where id=parent),
        'idempotencyKey','balance-kpi-split-'||n,'shortfallAction','balance',
        'lines',jsonb_build_array(jsonb_build_object('tallyKey','balance-kpi-item','fulfilledQuantity',6))));
    select id into strict child from private.stockflow_orders where parent_order_id=parent;
    if n=3 then
      perform public.stockflow_fulfilment_gateway('balance-kpi-key','balance-kpi@test.local','save_fulfilment',
        jsonb_build_object('orderId',child,'expectedVersion',(select version from private.stockflow_orders where id=child),
          'idempotencyKey','balance-kpi-pack-child-3',
          'lines',jsonb_build_array(jsonb_build_object('tallyKey','balance-kpi-item','fulfilledQuantity',1))));
      insert into private.stockflow_orders(order_number,parent_order_id,balance_seq,customer_name,status,idempotency_key,created_by_email,updated_by_email)
      values('BALANCE-KPI-3-B2',parent,2,'KPI private customer','confirmed','balance-kpi-fixture-b2-3',
        'balance-kpi@test.local','balance-kpi@test.local') returning id into second_child;
      insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity,fulfilled_quantity)
      values(second_child,'balance-kpi-item','KPI item',4,0);
    end if;
    v:=public.stockflow_order_kpi_gateway('balance-kpi-key','balance-kpi@test.local','get_order_kpi_report','{}');
    -- B2 remains confirmed and unfulfilled, so it adds one waiting balance after the first is packed.
    if v->'balancesWaiting' is distinct from jsonb_build_object('count',case when n=3 then 3 else least(n,2) end,'oldestDays',0) then
      raise exception 'Waiting aggregate mismatch: %',v->'balancesWaiting';
    end if;
    select value into strict row_data from jsonb_array_elements(v->'orders')
      where value->>'orderNumber'='BALANCE-KPI-'||n;
    if row_data->'parentOrderId' is distinct from 'null'::jsonb
      or (row_data#>>'{lines,0,originalQuantity}')::numeric<>10
      or (row_data#>>'{lines,0,quantity}')::numeric<>6 then
      raise exception 'Trimmed parent extraction';
    end if;
    if not exists(select 1 from jsonb_array_elements(v->'orders') o where o->>'parentOrderId'=parent::text) then
      raise exception 'Linked balance absent from invoice input';
    end if;
    if n=3 and not exists(select 1 from jsonb_array_elements(v->'orders') o
      where o->>'orderNumber'='BALANCE-KPI-3-B2' and o->>'parentOrderId'=parent::text) then
      raise exception 'KPI input does not mark B2 as a balance of the root for exclusion';
    end if;
  end loop;
  -- Exact new aggregate shape: no identities or money. Existing order identifiers
  -- remain necessary for server-side invoice reconciliation.
  if (select array_agg(k order by k) from jsonb_object_keys(v->'balancesWaiting') k)
     is distinct from array['count','oldestDays'] then raise exception 'Waiting privacy shape'; end if;
  if exists (
    with recursive nodes(value) as (
      select v union all
      select child.value from nodes n cross join lateral (
        select a.value from jsonb_array_elements(case when jsonb_typeof(n.value)='array' then n.value else '[]'::jsonb end) a
        union all
        select o.value from jsonb_each(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) o
      ) child
    ) select 1 from nodes n cross join lateral
      jsonb_object_keys(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) k
      where k ~* '(amount|price|cost|margin|value)'
  ) then raise exception 'Money key in KPI extraction'; end if;
end $test$;
rollback;
