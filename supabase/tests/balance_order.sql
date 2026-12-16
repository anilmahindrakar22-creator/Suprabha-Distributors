-- Disposable migrated database only. All fixtures and history roll back.
begin;
alter table public.stockflow_members drop constraint if exists stockflow_members_roles_pending_union;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('balance-test-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,status,roles) values
  ('balance-admin@test.local','administrator','active',array['administrator']),
  ('balance-warehouse@test.local','warehouse','active',array['warehouse']),
  ('balance-operations@test.local','operations','active',array['operations']),
  ('balance-billing@test.local','billing','active',array['billing']),
  ('balance-sales@test.local','sales','active',array['sales']),
  ('balance-other-sales@test.local','sales','active',array['sales']),
  ('balance-viewer@test.local','viewer','active',array['viewer']);
update private.stockflow_role_order_scopes set scope='created_by' where role='sales';
update private.stockflow_pricing_policies set active=false where active;
insert into private.stockflow_pricing_policies(policy_version,minimum_margin_percent,target_margin_percent,
  override_approval_percent,rounding_increment,rounding_rule_version,effective_from,created_by_email)
values('balance-test',25,30,5,1,'balance-rounding',(now() at time zone 'Asia/Kolkata')::date-90,'test');

create function pg_temp.balance_assert(p_ok boolean,p_message text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Balance assertion: %',p_message; end if;
end $$;

create function pg_temp.balance_no_money(p_value jsonb) returns void language plpgsql as $$
begin
  if exists (
    with recursive nodes(value) as (
      select p_value
      union all
      select child.value from nodes n cross join lateral (
        select a.value from jsonb_array_elements(case when jsonb_typeof(n.value)='array' then n.value else '[]'::jsonb end) a
        union all
        select o.value from jsonb_each(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) o
      ) child
    )
    select 1 from nodes n cross join lateral
      jsonb_object_keys(case when jsonb_typeof(n.value)='object' then n.value else '{}'::jsonb end) k
    where k ~* '(amount|price|pricing|rate|cost|margin|decision|snapshot|total|value)'
  ) then raise exception 'Money or decision key in warehouse response'; end if;
end $$;

create function pg_temp.balance_command(p_order uuid,p_action text,p_extra jsonb default '{}',p_actor text default 'balance-admin@test.local')
returns jsonb language plpgsql as $$
declare payload jsonb; result jsonb;
begin
  delete from private.stockflow_request_log where actor_email=p_actor;
  payload:=jsonb_build_object('orderId',p_order,'expectedVersion',(select version from private.stockflow_orders where id=p_order),
    'idempotencyKey','balance-command-'||gen_random_uuid())||p_extra;
  if p_action='save_fulfilment' then
    result:=public.stockflow_fulfilment_gateway('balance-test-key',p_actor,p_action,payload);
    perform pg_temp.balance_no_money(result);
    return result;
  end if;
  if p_action='edit_order' then
    return public.stockflow_edit_gateway('balance-test-key',p_actor,p_action,payload);
  end if;
  return public.stockflow_order_gateway('balance-test-key',p_actor,p_action,payload);
end $$;

create function pg_temp.balance_reject(p_order uuid,p_action text,p_extra jsonb,p_code text,p_message text default null,
  p_actor text default 'balance-warehouse@test.local') returns void language plpgsql as $$
begin
  begin
    perform pg_temp.balance_command(p_order,p_action,p_extra,p_actor);
  exception when others then
    if sqlstate=p_code and (p_message is null or position(p_message in sqlerrm)>0) then return; end if;
    raise exception 'Balance expected % (%), got %: %',p_code,p_message,sqlstate,sqlerrm;
  end;
  raise exception 'Balance expected % for %, got success',p_code,p_action;
end $$;

create function pg_temp.balance_create(p_customer uuid,p_priced boolean default true,p_confirm boolean default true)
returns uuid language plpgsql as $$
declare result jsonb; order_id uuid;
begin
  delete from private.stockflow_request_log where actor_email='balance-admin@test.local';
  result:=public.stockflow_order_gateway('balance-test-key','balance-admin@test.local','create_order',jsonb_build_object(
    'customerId',p_customer,'customerName','Balance Test Hospital','customerPhone','1234567890',
    'source','phone','priority','urgent','notes','Balance test order','deliveryAddress','Balance test address',
    'idempotencyKey','balance-create-'||gen_random_uuid(),
    'lines',case when p_priced then '[{"tallyKey":"BALANCE-A","quantity":10},{"tallyKey":"BALANCE-B","quantity":5},{"tallyKey":"BALANCE-C","quantity":2}]'::jsonb
      else '[{"tallyKey":"BALANCE-UNPRICED","quantity":10}]'::jsonb end));
  order_id:=(result->>'orderId')::uuid;
  perform pg_temp.balance_assert(order_id is not null and result->>'status'='awaiting_confirmation','create fixture');
  if p_confirm then perform pg_temp.balance_command(order_id,'transition_order','{"toStatus":"confirmed"}'); end if;
  return order_id;
end $$;

do $test$
declare
  customer uuid; parent uuid; child uuid; second_child uuid; unpriced uuid; cancelled_remainder uuid; early uuid; challan uuid;
  result jsonb; replay jsonb; payload jsonb; sheet jsonb; source_decisions jsonb; source_snapshot uuid; source_payload jsonb;
  listing jsonb; scoped_parent jsonb; reader text;
  old_version integer; old_decision_count integer; old_snapshot_count integer; counter_before jsonb;
  old_number text; shape text; forbidden text; d record; line_row record; before_snapshot jsonb;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  short_lines jsonb:='[{"tallyKey":"BALANCE-A","fulfilledQuantity":6,"batchNumber":"BALANCE-PACKED-LOT","expiryDate":"2030-12-31"},{"tallyKey":"BALANCE-B","fulfilledQuantity":0},{"tallyKey":"BALANCE-C","fulfilledQuantity":2}]';
  full_lines jsonb:='[{"tallyKey":"BALANCE-A","fulfilledQuantity":10},{"tallyKey":"BALANCE-B","fulfilledQuantity":5},{"tallyKey":"BALANCE-C","fulfilledQuantity":2}]';
  invoice text:='SD/'||private.stockflow_financial_year(now())||'/BALANCE-CHALLAN';
begin
  insert into private.stockflow_customers(name,tally_key,created_by_email)
    values('Balance Test Hospital','balance-test-hospital','test') returning id into customer;
  insert into private.stockflow_products(tally_item_key,name,item_group,base_unit) values
    ('BALANCE-A','Balance reagent A','Balance tests','Nos'),('BALANCE-B','Balance reagent B','Balance tests','Nos'),
    ('BALANCE-C','Balance reagent C','Balance tests','Nos'),('BALANCE-UNPRICED','Balance unpriced','Balance tests','Nos');
  insert into private.stockflow_tally_purchase_costs(tally_item_key,cost_amount,cost_kind,effective_at,source_reference,source_id,source_version)
    select item,50,'purchase_price',today-20,'balance-cost-'||item,'balance-cost-'||item,'1'
    from unnest(array['BALANCE-A','BALANCE-B','BALANCE-C']) item;
  insert into private.stockflow_tally_sales_prices(customer_id,tally_item_key,invoice_rate,invoice_date,invoice_reference,source_id,source_version)
    select customer,item,100,today-10,'BALANCE-PRIOR','balance-sale-'||item,'1'
    from unnest(array['BALANCE-A','BALANCE-B','BALANCE-C']) item;
  insert into public.stockflow_snapshots(id,company,fetched_at,payload)
    select 'suprabha','BALANCE TEST',now()::text,jsonb_build_object('catalog',jsonb_agg(jsonb_build_object(
      'tallyKey',tally_item_key,'item',name,'group',item_group,'baseUnit',base_unit,'closing',100,'active',true)))
    from private.stockflow_products where tally_item_key like 'BALANCE-%'
    on conflict(id) do update set payload=excluded.payload;

  -- Exercise both established snapshot producer shapes; the snake fixture seals
  -- the same real auto-approved decisions without changing immutable payloads.
  foreach shape in array array['camel','snake'] loop
    parent:=pg_temp.balance_create(customer);
    -- Separate creator, assignee and packing actor so neither ownership field
    -- can accidentally be replaced with the warehouse user's identity.
    update private.stockflow_orders set created_by_email='balance-sales@test.local',
      assigned_to_email='balance-operations@test.local' where id=parent;
    listing:=public.stockflow_order_list_gateway('balance-test-key','balance-sales@test.local','list_orders',
      jsonb_build_object('status','all','query',(select order_number from private.stockflow_orders where id=parent)));
    perform pg_temp.balance_assert(exists(select 1 from jsonb_array_elements(listing->'orders') o where o->>'id'=parent::text),
      'created_by sales user sees the parent before splitting');
    perform pg_temp.balance_assert((select pricing_state='approved' from private.stockflow_orders where id=parent),'governed confirmation approved');
    -- Give approval a distinct time so copying now() would fail the provenance check.
    update private.stockflow_order_pricing_decisions set approved_at=now()-interval '1 day'
      where order_id=parent and state='approved';
    if shape='snake' then
      select jsonb_agg(to_jsonb(decision) order by decision.order_line_id) into source_payload
      from private.stockflow_order_lines l join private.stockflow_order_pricing_decisions decision on decision.id=l.approved_pricing_decision_id
      where l.order_id=parent;
      update private.stockflow_billing_snapshots set invalidated_at=now(),invalidation_reason='Test alternate producer shape'
        where order_id=parent and invalidated_at is null;
      insert into private.stockflow_billing_snapshots(order_id,snapshot_version,order_version,pricing_payload,snapshot_hash,created_by_email)
      select parent,coalesce(max(snapshot_version),0)+1,(select version from private.stockflow_orders where id=parent),
        source_payload,encode(extensions.digest(source_payload::text,'sha256'),'hex'),'balance-admin@test.local'
      from private.stockflow_billing_snapshots where order_id=parent returning id into source_snapshot;
      update private.stockflow_orders set pricing_snapshot_id=source_snapshot where id=parent;
    end if;
    -- Include existing stock allocations: reducing quantity must retain packed
    -- reservations and append releases for the remainder, including a zero line.
    if shape='camel' then
      insert into private.stockflow_batches(product_id,lot_number)
        select p.id,'BALANCE-LOT' from private.stockflow_products p where p.tally_item_key in ('BALANCE-A','BALANCE-B','BALANCE-C');
      insert into private.stockflow_inventory_movements(product_id,batch_id,location_id,order_id,order_line_id,
        movement_type,on_hand_delta,actor_email,actor_role,request_id)
        select p.id,b.id,loc.id,parent,l.id,'goods_receipt',100,'balance-admin@test.local','administrator','balance-test-receipt'
        from private.stockflow_order_lines l join private.stockflow_products p on p.tally_item_key=l.tally_item_key
        join private.stockflow_batches b on b.product_id=p.id and b.lot_number='BALANCE-LOT'
        cross join private.stockflow_locations loc
        where l.order_id=parent and loc.code='MAIN';
      insert into private.stockflow_inventory_movements(product_id,batch_id,location_id,order_id,order_line_id,
        movement_type,reserved_delta,actor_email,actor_role,request_id)
        select p.id,b.id,loc.id,parent,l.id,'reservation',l.quantity,'balance-admin@test.local','administrator','balance-test-reserve'
        from private.stockflow_order_lines l join private.stockflow_products p on p.tally_item_key=l.tally_item_key
        join private.stockflow_batches b on b.product_id=p.id and b.lot_number='BALANCE-LOT'
        cross join private.stockflow_locations loc
        where l.order_id=parent and loc.code='MAIN';
      update private.stockflow_order_lines set reserved_quantity=quantity where order_id=parent;
      insert into private.stockflow_reservations(order_line_id,order_id,tally_item_key,quantity)
        select id,parent,tally_item_key,quantity from private.stockflow_order_lines where order_id=parent;
    end if;
    select version,order_number,pricing_snapshot_id into old_version,old_number,source_snapshot from private.stockflow_orders where id=parent;
    select pricing_payload into source_payload from private.stockflow_billing_snapshots where id=source_snapshot;
    select jsonb_object_agg(l.tally_item_key,to_jsonb(decision)) into source_decisions
      from private.stockflow_order_lines l join private.stockflow_order_pricing_decisions decision on decision.id=l.approved_pricing_decision_id where l.order_id=parent;
    select jsonb_agg(to_jsonb(c) order by financial_year) into counter_before from private.stockflow_order_number_counters c;
    before_snapshot:=private.stockflow_fulfilment_snapshot(parent);
    payload:=jsonb_build_object('orderId',parent,'expectedVersion',old_version,'idempotencyKey','balance-replay-'||shape||'-00001',
      'shortfallAction','balance','shortfallReason','  Await stock  ','deliveryAddress','New delivery address','lines',short_lines);
    result:=public.stockflow_fulfilment_gateway('balance-test-key','balance-warehouse@test.local','save_fulfilment',payload);
    perform pg_temp.balance_no_money(result);
    child:=(result->'balanceOrder'->>'id')::uuid;
    perform pg_temp.balance_assert(result=jsonb_build_object('ok',true,'orderId',parent,'version',old_version+1,
      'balanceOrder',jsonb_build_object('id',child,'orderNumber',old_number||'-B1')),'exact money-free response');
    perform pg_temp.balance_assert((select version=old_version+1 and pricing_state='approved' and pricing_snapshot_id<>source_snapshot
      from private.stockflow_orders where id=parent),'parent version advances exactly once and pricing remains approved');
    perform pg_temp.balance_assert((select order_number=old_number||'-B1' and parent_order_id=parent and balance_seq=1 and status='confirmed'
      and version=1 and pricing_state='approved' and customer_id=customer and source='phone' and priority='urgent'
      and delivery_address='New delivery address' and notes='Balance test order' and customer_phone='1234567890'
      and created_by_email='balance-sales@test.local' and assigned_to_email='balance-operations@test.local'
      and updated_by_email='balance-warehouse@test.local'
      and tally_invoice_number is null and challan_number is null from private.stockflow_orders where id=child),'balance identity, copied fields and independent billing');
    perform pg_temp.balance_assert(counter_before=(select jsonb_agg(to_jsonb(c) order by financial_year) from private.stockflow_order_number_counters c),'balance consumes no normal order number');
    perform pg_temp.balance_assert((select quantity=6 and original_quantity=10 and fulfilled_quantity=6 from private.stockflow_order_lines where order_id=parent and tally_item_key='BALANCE-A'),'partial parent trim');
    perform pg_temp.balance_assert((select quantity=0 and original_quantity=5 and fulfilled_quantity=0 from private.stockflow_order_lines where order_id=parent and tally_item_key='BALANCE-B'),'zero parent trim');
    perform pg_temp.balance_assert((select quantity=2 and original_quantity is null from private.stockflow_order_lines where order_id=parent and tally_item_key='BALANCE-C'),'fully packed line unchanged');
    perform pg_temp.balance_assert((select count(*)=2 and sum(quantity)=9 and sum(fulfilled_quantity)=0 and bool_and(original_quantity is null and reserved_quantity=0)
      from private.stockflow_order_lines where order_id=child),'child contains just 4 + 5 unpacked units');
    perform pg_temp.balance_assert((select quantity=4 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-A'),'balance A is four');
    perform pg_temp.balance_assert((select quantity=5 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-B'),'balance B is five');
    perform pg_temp.balance_assert((select batch_number='BALANCE-PACKED-LOT' and expiry_date=date '2030-12-31'
      from private.stockflow_order_lines where order_id=parent and tally_item_key='BALANCE-A')
      and (select bool_and(batch_number is null and expiry_date is null) from private.stockflow_order_lines where order_id=child),
      'packed parent keeps its batch and expiry; balance waits for new stock');
    perform pg_temp.balance_assert(private.stockflow_can_access_order('balance-sales@test.local',array['sales'],parent)
      and private.stockflow_can_access_order('balance-sales@test.local',array['sales'],child)
      and not private.stockflow_can_access_order('balance-other-sales@test.local',array['sales'],parent)
      and not private.stockflow_can_access_order('balance-other-sales@test.local',array['sales'],child),
      'created_by access includes both orders only for their owner');
    -- Cover both read-model entry points, including the parent's nested balance link.
    -- status=all includes confirmed balances; the parent number also matches -B1.
    raise notice 'balance read diagnostic parent=% child=%',
      (select format('%s',row_to_json(o)) from (select id,created_by_email,assigned_to_email,parent_order_id,archived_at,status from private.stockflow_orders where id=parent) o),
      (select format('%s',row_to_json(o)) from (select id,created_by_email,assigned_to_email,parent_order_id,archived_at,status from private.stockflow_orders where id=child) o);
    foreach reader in array array['list_orders','bootstrap'] loop
      if reader='list_orders' then
        listing:=public.stockflow_order_list_gateway('balance-test-key','balance-sales@test.local',reader,
          jsonb_build_object('status','all','query',old_number));
      else
        listing:=public.stockflow_order_gateway('balance-test-key','balance-sales@test.local',reader,'{}');
      end if;
      select o into scoped_parent from jsonb_array_elements(listing->'orders') o where o->>'id'=parent::text;
      perform pg_temp.balance_assert(scoped_parent is not null,
        reader||': parent visible to creator');
      perform pg_temp.balance_assert(exists(select 1 from jsonb_array_elements(listing->'orders') o where o->>'id'=child::text),
        reader||': balance visible to creator');
      perform pg_temp.balance_assert(exists(select 1 from jsonb_array_elements(scoped_parent->'balanceOrders') b where b->>'id'=child::text),
        reader||': parent lists its balance; balanceOrders='||coalesce((scoped_parent->'balanceOrders')::text,'NULL')||'; parent keys='||coalesce((select string_agg(k,',' order by k) from jsonb_object_keys(scoped_parent) k),'NULL')||'; child='||child::text||'; listed ids='||coalesce((select string_agg(o->>'id'||':'||coalesce(o->>'orderNumber','?')||':'||coalesce(o->>'parentOrderId','-'),' | ') from jsonb_array_elements(listing->'orders') o),'NULL'));
      if reader='list_orders' then
        listing:=public.stockflow_order_list_gateway('balance-test-key','balance-other-sales@test.local',reader,
          jsonb_build_object('status','all','query',old_number));
      else
        listing:=public.stockflow_order_gateway('balance-test-key','balance-other-sales@test.local',reader,'{}');
      end if;
      perform pg_temp.balance_assert(jsonb_typeof(listing->'orders')='array',
        reader||': unrelated user receives an orders array');
      perform pg_temp.balance_assert(not exists(select 1 from jsonb_array_elements(listing->'orders') o where o->>'id'=parent::text),
        reader||': parent hidden from unrelated user');
      perform pg_temp.balance_assert(not exists(select 1 from jsonb_array_elements(listing->'orders') o where o->>'id'=child::text),
        reader||': balance hidden from unrelated user');
      perform pg_temp.balance_assert(not exists(select 1 from jsonb_array_elements(listing->'orders') o
          cross join lateral jsonb_array_elements(o->'balanceOrders') b where b->>'id'=child::text),
        reader||': unrelated user sees no nested balance link');
    end loop;
    perform pg_temp.balance_assert((select count(*)=5 and bool_and(pricing_state='approved' and approved_pricing_decision_id is not null)
      from private.stockflow_order_lines where order_id in (parent,child)),'every parent and balance line links an approved decision');
    if shape='camel' then
      perform pg_temp.balance_assert((select sum(reserved_quantity)=8 from private.stockflow_order_lines where order_id=parent)
        and (select sum(reserved_delta)=8 from private.stockflow_inventory_movements where order_id=parent)
        and (select count(*)=2 and sum(reserved_delta)=-9 from private.stockflow_inventory_movements where order_id=parent and movement_type='reservation_release')
        and (select sum(quantity)=8 from private.stockflow_reservations where order_id=parent and active)
        and (select not active and released_at is not null from private.stockflow_reservations where order_id=parent and tally_item_key='BALANCE-B'),
        'excess reservations released with ledger history and zero reservation deactivated');
    end if;
    perform pg_temp.balance_assert((select invalidated_at is not null and pricing_payload=source_payload from private.stockflow_billing_snapshots where id=source_snapshot),'original snapshot invalidated, never rewritten');
    perform pg_temp.balance_assert((select count(*)=3 and bool_and(state='invalidated') from private.stockflow_order_pricing_decisions
      where id in (select (value->>'id')::uuid from jsonb_each(source_decisions))),'invalidation trigger fired for every original decision');

    for d in select decision.*,l.tally_item_key from private.stockflow_order_lines l
      join private.stockflow_order_pricing_decisions decision on decision.id=l.approved_pricing_decision_id
      where l.order_id in (parent,child)
    loop
      perform pg_temp.balance_assert((to_jsonb(d)-array['tally_item_key','id','order_id','order_line_id','decision_version','order_version','request_id','requested_at','created_at'])
        =((source_decisions->d.tally_item_key)-array['id','order_id','order_line_id','decision_version','order_version','request_id','requested_at','created_at']),
        'all approval, requester, cost, provenance, evidence and policy fields copied');
      perform pg_temp.balance_assert(d.approved_by_email='balance-admin@test.local' and d.requested_by_email='balance-admin@test.local'
        and d.request_id<>(source_decisions->d.tally_item_key->>'request_id') and char_length(d.request_id)>=16
        and d.order_version=case when d.order_id=parent then old_version+1 else 1 end
        and d.decision_version=case when d.order_id=parent then (source_decisions->d.tally_item_key->>'decision_version')::integer+1 else 1 end,
        'approval attribution and fresh decision versions');
      perform pg_temp.balance_assert(exists(select 1 from private.stockflow_pricing_events e where e.entity_type='order_pricing' and e.entity_id=d.id
        and e.event_type='reissued_at_balance_split' and e.metadata->>'sourceDecisionId'=source_decisions->d.tally_item_key->>'id'
        and e.metadata->>'sourceSnapshotId'=source_snapshot::text),'decision reissue audit');
    end loop;
    for line_row in select o.version,s.* from private.stockflow_orders o
      join private.stockflow_billing_snapshots s on s.id=o.pricing_snapshot_id where o.id in (parent,child)
    loop
      perform pg_temp.balance_assert(line_row.invalidated_at is null and line_row.order_version=line_row.version
        and line_row.snapshot_hash=encode(extensions.digest(line_row.pricing_payload::text,'sha256'),'hex'),'current snapshot version and hash');
      perform pg_temp.balance_assert(line_row.snapshot_version=case when line_row.order_id=parent then
        (select snapshot_version+1 from private.stockflow_billing_snapshots where id=source_snapshot) else 1 end,'next snapshot version');
      perform pg_temp.balance_assert((select count(*) from private.stockflow_snapshot_approved_rates(line_row.order_id,line_row.pricing_payload))
        =(select count(*) from private.stockflow_order_lines where order_id=line_row.order_id),'rates mapped for every line');
      perform pg_temp.balance_assert((select bool_and(approved_rate=100) from private.stockflow_snapshot_approved_rates(line_row.order_id,line_row.pricing_payload)),'same approved rates');
      perform pg_temp.balance_assert((select bool_and((e ? 'order_line_id')=(shape='snake')) from jsonb_array_elements(line_row.pricing_payload) e),'snapshot producer shape preserved');
      perform pg_temp.balance_assert(exists(select 1 from private.stockflow_pricing_events where entity_type='billing_snapshot'
        and entity_id=line_row.id and event_type='reissued_at_balance_split' and metadata->>'sourceSnapshotId'=source_snapshot::text),'snapshot reissue audit');
    end loop;
    sheet:=private.stockflow_order_billing_sheet(parent);
    perform pg_temp.balance_assert(sheet->>'ready'='true' and (sheet->>'total')::numeric=800
      and exists(select 1 from jsonb_array_elements(sheet->'lines') l where l->>'itemName'='Balance reagent A' and (l->>'billQuantity')::numeric=6 and (l->>'approvedRate')::numeric=100)
      and exists(select 1 from jsonb_array_elements(sheet->'lines') l where l->>'itemName'='Balance reagent B' and (l->>'billQuantity')::numeric=0),'parent bills six A, zero B and two C');
    perform pg_temp.balance_assert((private.stockflow_order_billing_sheet(child)->>'total')::numeric=900,'balance bills nine units at the same rate');
    perform pg_temp.balance_assert(exists(select 1 from private.stockflow_order_events where order_id=parent and event_type='balance_order_created'
      and actor_email='balance-warehouse@test.local' and metadata->>'actorEmail'='balance-warehouse@test.local'
      and metadata->>'balanceOrderId'=child::text and reason='Await stock' and metadata->>'reason'='Await stock'
      and jsonb_array_length(metadata->'lines')=2 and metadata->'before'=before_snapshot and metadata->'after'=private.stockflow_fulfilment_snapshot(parent)),'parent split before/after audit');
    perform pg_temp.balance_assert(exists(select 1 from private.stockflow_order_events where order_id=parent and event_type='fulfilment_updated'
      and metadata->>'requestId'=payload->>'idempotencyKey' and metadata->'before'=before_snapshot and metadata->'after'=private.stockflow_fulfilment_snapshot(parent)),'existing fulfilment audit retained');
    perform pg_temp.balance_assert((select count(*)=1 from private.stockflow_order_events where order_id=child and event_type='order_created'
      and actor_email='balance-warehouse@test.local' and metadata->>'actorEmail'='balance-warehouse@test.local'
      and metadata->>'parentOrderId'=parent::text) and (select count(*)=1 from private.stockflow_outbox b where b.topic='order.created' and b.aggregate_id=child
      and b.payload->>'parentOrderId'=parent::text and b.payload->>'orderNumber'=old_number||'-B1'),'normal create event and outbox');

    replay:=public.stockflow_fulfilment_gateway('balance-test-key','balance-warehouse@test.local','save_fulfilment',payload);
    perform pg_temp.balance_no_money(replay);
    perform pg_temp.balance_assert(replay=result and (select count(*)=1 from private.stockflow_orders where parent_order_id=parent)
      and (select count(*)=1 from private.stockflow_order_events where order_id=parent and event_type='balance_order_created'),'exact idempotent replay');
    perform pg_temp.balance_reject(parent,'save_fulfilment',jsonb_build_object('expectedVersion',old_version,'shortfallAction','balance','lines',short_lines),'40001');
    perform pg_temp.balance_reject(parent,'save_fulfilment',payload||'{"shortfallReason":"Different request"}'::jsonb,'22023','Idempotency key');
    select count(*) into old_decision_count from private.stockflow_order_pricing_decisions where order_id in (parent,child);
    select count(*) into old_snapshot_count from private.stockflow_billing_snapshots where order_id in (parent,child);
    result:=pg_temp.balance_command(parent,'save_fulfilment',jsonb_build_object('shortfallAction','balance','lines',short_lines),'balance-warehouse@test.local');
    perform pg_temp.balance_assert(not(result ? 'balanceOrder') and (select count(*)=1 from private.stockflow_orders where parent_order_id=parent)
      and (select count(*)=old_decision_count from private.stockflow_order_pricing_decisions where order_id in (parent,child))
      and (select count(*)=old_snapshot_count from private.stockflow_billing_snapshots where order_id in (parent,child)),'no short lines is a no-op for split and pricing');

    -- Packing B1 short creates a sibling B2, never a nested B1-B1.
    perform pg_temp.balance_assert((select bool_and(original_quantity is null)
      from private.stockflow_order_lines where order_id=child),'balance lines have no trim history before their first split');
    result:=pg_temp.balance_command(child,'save_fulfilment',jsonb_build_object('shortfallAction','balance',
      'shortfallReason','Still awaiting stock',
      'lines','[{"tallyKey":"BALANCE-A","fulfilledQuantity":1,"batchNumber":"B1-PACKED","expiryDate":"2030-12-31"},{"tallyKey":"BALANCE-B","fulfilledQuantity":2,"batchNumber":"B1-PACKED","expiryDate":"2030-12-31"}]'::jsonb),
      'balance-warehouse@test.local');
    second_child:=(result->'balanceOrder'->>'id')::uuid;
    perform pg_temp.balance_assert(result->'balanceOrder'->>'orderNumber'=old_number||'-B2'
      and (select b.parent_order_id=parent and b.balance_seq=2 and b.order_number=old_number||'-B2' and b.status='confirmed'
        and b.created_by_email=r.created_by_email and b.assigned_to_email=r.assigned_to_email
        from private.stockflow_orders b join private.stockflow_orders r on r.id=parent where b.id=second_child),
      'B1 short pack creates confirmed B2 under root with inherited ownership');
    perform pg_temp.balance_assert((select count(*)=2 and bool_and(quantity=3 and fulfilled_quantity=0
        and original_quantity is null and batch_number is null and expiry_date is null)
        from private.stockflow_order_lines where order_id=second_child)
      and exists(select 1 from private.stockflow_order_lines where order_id=second_child and tally_item_key='BALANCE-A' and quantity=3)
      and exists(select 1 from private.stockflow_order_lines where order_id=second_child and tally_item_key='BALANCE-B' and quantity=3),
      'B2 contains exactly B1 shortfalls with no batch or expiry');
    perform pg_temp.balance_assert((select quantity=1 and original_quantity=4 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-A')
      and (select quantity=2 and original_quantity=5 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-B')
      and not exists(select 1 from private.stockflow_orders where parent_order_id=child),
      'first trim of balance lines preserves ordered quantities and creates no nested child');
    perform pg_temp.balance_assert(exists(select 1 from private.stockflow_order_events where order_id=child and event_type='balance_order_created'
        and metadata->>'parentOrderId'=parent::text and metadata->>'splitFromOrderId'=child::text and metadata->>'balanceOrderId'=second_child::text)
      and exists(select 1 from private.stockflow_order_events where order_id=second_child and event_type='order_created'
        and metadata->>'parentOrderId'=parent::text and metadata->>'splitFromOrderId'=child::text)
      and exists(select 1 from private.stockflow_outbox o where o.aggregate_id=second_child and o.topic='order.created'
        and o.payload->>'parentOrderId'=parent::text and o.payload->>'splitFromOrderId'=child::text),
      'split events and outbox distinguish root from packed balance');
    perform pg_temp.balance_assert((select count(*)=3 and bool_and(e.metadata->>'parentOrderId'=parent::text
        and e.metadata->>'splitFromOrderId'=child::text)
      from private.stockflow_pricing_events e
      where e.event_type='reissued_at_balance_split' and (
        (e.entity_type='order_pricing' and e.entity_id in (select id from private.stockflow_order_pricing_decisions where order_id=second_child))
        or (e.entity_type='billing_snapshot' and e.entity_id=(select pricing_snapshot_id from private.stockflow_orders where id=second_child)))),
      'B2 decision and snapshot audits retain root and split source');
    foreach reader in array array['list_orders','bootstrap'] loop
      if reader='list_orders' then
        listing:=public.stockflow_order_list_gateway('balance-test-key','balance-sales@test.local',reader,
          jsonb_build_object('status','all','query',old_number));
      else
        listing:=public.stockflow_order_gateway('balance-test-key','balance-sales@test.local',reader,'{}');
      end if;
      select o into scoped_parent from jsonb_array_elements(listing->'orders') o where o->>'id'=parent::text;
      perform pg_temp.balance_assert(jsonb_array_length(scoped_parent->'balanceOrders')=2
        and scoped_parent#>>'{balanceOrders,0,id}'=child::text and scoped_parent#>>'{balanceOrders,1,id}'=second_child::text,
        reader||': root lists B1 and B2 in sequence order');
      perform pg_temp.balance_assert(exists(select 1 from jsonb_array_elements(listing->'orders') o
        where o->>'id'=second_child::text and o->>'parentOrderId'=parent::text and o->>'parentOrderNumber'=old_number),
        reader||': creator sees B2 linked to root number');
      if reader='list_orders' then
        listing:=public.stockflow_order_list_gateway('balance-test-key','balance-other-sales@test.local',reader,
          jsonb_build_object('status','all','query',old_number));
      else
        listing:=public.stockflow_order_gateway('balance-test-key','balance-other-sales@test.local',reader,'{}');
      end if;
      perform pg_temp.balance_assert(jsonb_typeof(listing->'orders')='array'
        and not exists(select 1 from jsonb_array_elements(listing->'orders') o where o->>'id'=second_child::text)
        and not exists(select 1 from jsonb_array_elements(listing->'orders') o
          cross join lateral jsonb_array_elements(o->'balanceOrders') b where b->>'id'=second_child::text),
        reader||': B2 and its nested link hidden from unrelated scoped user');
    end loop;
    begin
      insert into private.stockflow_orders(order_number,parent_order_id,balance_seq,customer_name,status,idempotency_key,created_by_email,updated_by_email)
      values('BALANCE-DUP-B2-'||shape,parent,2,'Balance Test Hospital','confirmed','balance-duplicate-b2-'||shape,'test','test');
      raise exception 'Duplicate balance sequence 2 accepted';
    exception when unique_violation then
      perform pg_temp.balance_assert(sqlerrm like '%stockflow_orders_parent_balance_seq_key%','root/sequence unique key rejects duplicate B2');
    end;

    -- A later root split shares the sequence and gets B3; demand stays 10, not 6.
    result:=pg_temp.balance_command(parent,'save_fulfilment',jsonb_build_object('shortfallAction','balance','shortfallReason','Awaiting more stock',
      'lines','[{"tallyKey":"BALANCE-A","fulfilledQuantity":5}]'::jsonb),'balance-warehouse@test.local');
    second_child:=(result->'balanceOrder'->>'id')::uuid;
    perform pg_temp.balance_assert(result->'balanceOrder'->>'orderNumber'=old_number||'-B3'
      and (select balance_seq=3 and parent_order_id=parent from private.stockflow_orders where id=second_child)
      and (select quantity=5 and original_quantity=10 from private.stockflow_order_lines where order_id=parent and tally_item_key='BALANCE-A'),'next sequence and original demand preserved');
    begin
      insert into private.stockflow_orders(order_number,parent_order_id,balance_seq,customer_name,status,idempotency_key,created_by_email,updated_by_email)
      values('BALANCE-DUP-'||shape,parent,1,'Balance Test Hospital','confirmed','balance-duplicate-'||shape,'test','test');
      raise exception 'Duplicate balance sequence accepted';
    exception when unique_violation then
      perform pg_temp.balance_assert(sqlerrm like '%stockflow_orders_parent_balance_seq_key%','parent/sequence unique key enforces duplicate');
    end;
    -- Confirm unchanged pricing evidence still permits the normal billing path.
    perform pg_temp.balance_command(parent,'transition_order','{"toStatus":"packed"}');
    perform pg_temp.balance_command(parent,'transition_order','{"toStatus":"awaiting_tally_billing"}');
  end loop;

  -- A fresh B1 can also short-close its first remainder without creating B2.
  cancelled_remainder:=pg_temp.balance_create(customer);
  result:=pg_temp.balance_command(cancelled_remainder,'save_fulfilment',
    jsonb_build_object('shortfallAction','balance','lines',short_lines),'balance-warehouse@test.local');
  child:=(result->'balanceOrder'->>'id')::uuid;
  result:=pg_temp.balance_command(child,'save_fulfilment',
    '{"shortfallAction":"cancel","shortfallReason":"  Customer declined balance remainder  ","lines":[{"tallyKey":"BALANCE-A","fulfilledQuantity":1},{"tallyKey":"BALANCE-B","fulfilledQuantity":2}]}',
    'balance-warehouse@test.local');
  perform pg_temp.balance_assert(not(result ? 'balanceOrder')
    and (select count(*)=1 and max(balance_seq)=1 from private.stockflow_orders where parent_order_id=cancelled_remainder)
    and not exists(select 1 from private.stockflow_orders where parent_order_id=child)
    and (select quantity=1 and original_quantity=4 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-A')
    and (select quantity=2 and original_quantity=5 from private.stockflow_order_lines where order_id=child and tally_item_key='BALANCE-B')
    and exists(select 1 from private.stockflow_order_events where order_id=child and event_type='short_closed'
      and reason='Customer declined balance remainder' and metadata->>'reason'='Customer declined balance remainder'
      and metadata->>'parentOrderId'=cancelled_remainder::text and metadata->>'splitFromOrderId'=child::text),
    'cancel on B1 trims first shortfall, records reason and creates no B2');

  cancelled_remainder:=pg_temp.balance_create(customer);
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction','cancel','lines',short_lines),'22023');
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction','cancel','shortfallReason','  ab  ','lines',short_lines),'22023');
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction','unknown','lines',short_lines),'22023');
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction',null,'lines',short_lines),'22023');
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction','balance','shortfallReason',repeat('x',301),'lines',short_lines),'22023');
  perform pg_temp.balance_reject(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallReason',42,'lines',short_lines),'22023');
  result:=pg_temp.balance_command(cancelled_remainder,'save_fulfilment',jsonb_build_object('shortfallAction','cancel','shortfallReason','  Customer declined remainder  ','lines',short_lines),'balance-warehouse@test.local');
  perform pg_temp.balance_assert(not(result ? 'balanceOrder') and not exists(select 1 from private.stockflow_orders where parent_order_id=cancelled_remainder)
    and (select pricing_state='approved' from private.stockflow_orders where id=cancelled_remainder)
    and exists(select 1 from private.stockflow_order_events where order_id=cancelled_remainder and event_type='short_closed'
      and reason='Customer declined remainder' and metadata->>'reason'='Customer declined remainder'),'cancel trims and reissues without a child');
  perform pg_temp.balance_assert((select quantity=6 and original_quantity=10 from private.stockflow_order_lines where order_id=cancelled_remainder and tally_item_key='BALANCE-A'),'cancel parent trim');

  -- Trigger failures must leave the split quantity and its demand history intact.
  begin
    update private.stockflow_order_lines set quantity=7 where order_id=cancelled_remainder and tally_item_key='BALANCE-A';
    raise exception 'Trimmed quantity increase accepted';
  exception when sqlstate '22023' then
    perform pg_temp.balance_assert(sqlerrm='Quantity on a split order cannot be raised; add it to the balance order','quantity increase rejection');
  end;
  begin
    update private.stockflow_order_lines set quantity=1,original_quantity=original_quantity
      where order_id=cancelled_remainder and tally_item_key='BALANCE-B';
    raise exception 'Zero trimmed quantity increase accepted';
  exception when sqlstate '22023' then
    perform pg_temp.balance_assert(sqlerrm='Quantity on a split order cannot be raised; add it to the balance order','unchanged history cannot bypass quantity guard');
  end;
  begin
    update private.stockflow_order_lines set original_quantity=null where order_id=cancelled_remainder and tally_item_key='BALANCE-A';
    raise exception 'Clearing original quantity accepted';
  exception when sqlstate '22023' then
    perform pg_temp.balance_assert(sqlerrm='Original quantity on a split order cannot be cleared or lowered','history-only clear rejection');
  end;
  begin
    update private.stockflow_order_lines set original_quantity=9 where order_id=cancelled_remainder and tally_item_key='BALANCE-A';
    raise exception 'Lowering original quantity accepted';
  exception when sqlstate '22023' then
    perform pg_temp.balance_assert(sqlerrm='Original quantity on a split order cannot be cleared or lowered','history-only decrease rejection');
  end;
  begin
    update private.stockflow_order_lines set quantity=7,original_quantity=null
      where order_id=cancelled_remainder and tally_item_key='BALANCE-A';
    raise exception 'Clearing history while raising quantity accepted';
  exception when sqlstate '22023' then
    perform pg_temp.balance_assert(sqlerrm='Original quantity on a split order cannot be cleared or lowered','combined history clear and increase rejection');
  end;
  old_version:=(select version from private.stockflow_orders where id=cancelled_remainder);
  perform pg_temp.balance_reject(cancelled_remainder,'edit_order',
    '{"customerName":"Balance Test Hospital","reason":"Try to restore split demand","lines":[{"tallyKey":"BALANCE-A","quantity":7,"originalQuantity":null}]}',
    '22023','Quantity on a split order cannot be raised; add it to the balance order','balance-admin@test.local');
  perform pg_temp.balance_assert((select quantity=6 and original_quantity=10 from private.stockflow_order_lines
      where order_id=cancelled_remainder and tally_item_key='BALANCE-A')
    and (select version=old_version from private.stockflow_orders where id=cancelled_remainder),
    'failed direct and edit_order increases preserve quantity, history and version');
  update private.stockflow_order_lines set quantity=5,fulfilled_quantity=5
    where order_id=cancelled_remainder and tally_item_key='BALANCE-A';
  perform pg_temp.balance_assert((select quantity=5 and original_quantity=10 from private.stockflow_order_lines
    where order_id=cancelled_remainder and tally_item_key='BALANCE-A'),'lowering trimmed quantity still works without erasing history');

  unpriced:=pg_temp.balance_create(customer,false);
  result:=pg_temp.balance_command(unpriced,'save_fulfilment','{"shortfallAction":"balance","lines":[{"tallyKey":"BALANCE-UNPRICED","fulfilledQuantity":0}]}','balance-warehouse@test.local');
  child:=(result->'balanceOrder'->>'id')::uuid;
  perform pg_temp.balance_assert((select pricing_state='review_required' and pricing_snapshot_id is null from private.stockflow_orders where id=child)
    and not exists(select 1 from private.stockflow_order_pricing_decisions where order_id in (unpriced,child))
    and not exists(select 1 from private.stockflow_billing_snapshots where order_id in (unpriced,child)),'unapproved split invents no pricing');

  -- No action retains the established short-pack behavior, including early states.
  early:=pg_temp.balance_create(customer,true,false);
  result:=pg_temp.balance_command(early,'save_fulfilment',jsonb_build_object('lines',short_lines),'balance-warehouse@test.local');
  perform pg_temp.balance_assert((select quantity=10 and original_quantity is null from private.stockflow_order_lines where order_id=early and tally_item_key='BALANCE-A')
    and not exists(select 1 from private.stockflow_orders where parent_order_id=early),'no action leaves quantities intact');
  perform pg_temp.balance_reject(early,'save_fulfilment',jsonb_build_object('shortfallAction','balance','lines',short_lines),'22023','Short pack can only be split after the order is confirmed');
  -- Test state fixtures directly, without bypassing transition triggers.
  foreach forbidden in array array['phone_order_received','awaiting_confirmation','awaiting_approval'] loop
    perform pg_temp.balance_assert(exists(select 1 from private.stockflow_order_states where status=forbidden),
      'forbidden fixture status exists');
    insert into private.stockflow_orders(order_number,customer_name,status,idempotency_key,created_by_email,updated_by_email)
      values('BALANCE-STATE-'||forbidden,'Balance State Test',forbidden,'balance-state-'||forbidden,'balance-admin@test.local','balance-admin@test.local') returning id into early;
    insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity) values(early,'BALANCE-A','Balance reagent A',10);
    perform pg_temp.balance_reject(early,'save_fulfilment','{"shortfallAction":"balance","lines":[{"tallyKey":"BALANCE-A","fulfilledQuantity":6}]}','22023',
      'Short pack can only be split after the order is confirmed');
    perform pg_temp.balance_assert((select quantity=10 and fulfilled_quantity=0 and original_quantity is null from private.stockflow_order_lines where order_id=early),'forbidden split rolls back packing');
  end loop;

  -- Challan-sent means ready_for_dispatch; it remains editable until delivered.
  challan:=pg_temp.balance_create(customer);
  perform pg_temp.balance_command(challan,'save_fulfilment',jsonb_build_object('lines',full_lines));
  perform pg_temp.balance_command(challan,'transition_order','{"toStatus":"packed"}');
  perform pg_temp.balance_command(challan,'send_on_challan','{"challanNumber":"BALANCE-DC-1"}','balance-operations@test.local');
  result:=pg_temp.balance_command(challan,'save_fulfilment',jsonb_build_object('shortfallAction','balance','lines',short_lines),'balance-warehouse@test.local');
  child:=(result->'balanceOrder'->>'id')::uuid;
  perform pg_temp.balance_assert(child is not null and (select status='ready_for_dispatch' and challan_number='BALANCE-DC-1'
    and pricing_state='approved' from private.stockflow_orders where id=challan),'challan-sent split');
  perform pg_temp.balance_command(challan,'bill_challan',jsonb_build_object('invoiceNumber',invoice),'balance-billing@test.local');
  sheet:=private.stockflow_order_billing_sheet(challan);
  perform pg_temp.balance_assert(sheet->>'ready'='true' and (sheet->>'total')::numeric=800
    and exists(select 1 from jsonb_array_elements(sheet->'lines') l where l->>'itemName'='Balance reagent A' and (l->>'billQuantity')::numeric=6)
    and (select tally_invoice_number=invoice and challan_billed_at is not null from private.stockflow_orders where id=challan)
    and (select tally_invoice_number is null from private.stockflow_orders where id=child),'parent challan bills packed quantities independently');

  -- A newer purchase cost must still require reapproval for the balance order.
  perform pg_temp.balance_command(child,'save_fulfilment','{"lines":[{"tallyKey":"BALANCE-A","fulfilledQuantity":4},{"tallyKey":"BALANCE-B","fulfilledQuantity":5}]}');
  perform pg_temp.balance_command(child,'transition_order','{"toStatus":"packed"}');
  insert into private.stockflow_tally_purchase_costs(tally_item_key,cost_amount,cost_kind,effective_at,source_reference,source_id,source_version)
    values('BALANCE-A',60,'purchase_price',today,'balance-new-cost','balance-new-cost','2');
  perform pg_temp.balance_reject(child,'transition_order','{"toStatus":"awaiting_tally_billing"}','PT409',
    'Authoritative purchase cost changed; pricing reapproval is required','balance-admin@test.local');
  perform pg_temp.balance_assert((select status='packed' from private.stockflow_orders where id=child),'cost failure leaves balance unbilled');
  perform pg_temp.balance_reject(child,'save_fulfilment','{"lines":[{"tallyKey":"BALANCE-A","fulfilledQuantity":4}]}','42501',null,'balance-viewer@test.local');
  update private.stockflow_role_order_scopes set scope='created_by' where role='warehouse';
  perform pg_temp.balance_reject(challan,'save_fulfilment',jsonb_build_object('lines',short_lines),'42501','Role cannot access');
  perform pg_temp.balance_assert(not has_function_privilege('authenticated','public.stockflow_fulfilment_gateway(text,text,text,jsonb)','execute')
    and not has_function_privilege('anon','public.stockflow_fulfilment_gateway(text,text,text,jsonb)','execute')
    and has_function_privilege('service_role','public.stockflow_fulfilment_gateway(text,text,text,jsonb)','execute'),'gateway grants preserved');
  raise notice 'PASS balance orders: both pricing shapes, zero lines, cancel, replay, stale versions, scope, no money, challan and cost guard';
end $test$;
rollback;
