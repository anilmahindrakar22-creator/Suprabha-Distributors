begin;

alter table private.stockflow_order_lines
  add column original_quantity numeric(14,3),
  add constraint stockflow_order_lines_original_quantity_check
    check (original_quantity is null or original_quantity >= quantity),
  -- Foundation line 62 is the ORDER LINE constraint; line 75 is reservations.
  drop constraint stockflow_order_lines_quantity_check,
  add constraint stockflow_order_lines_quantity_check
    check ((quantity > 0 or original_quantity is not null) and quantity >= 0 and quantity <= 1000000);

create function private.stockflow_split_line_no_increase()
returns trigger language plpgsql
set search_path = pg_catalog
as $$
begin
  if old.original_quantity is not null then
    if new.original_quantity is null or new.original_quantity < old.original_quantity then
      raise exception 'Original quantity on a split order cannot be cleared or lowered' using errcode = '22023';
    end if;
    if new.quantity > old.quantity and new.original_quantity is not distinct from old.original_quantity then
      raise exception 'Quantity on a split order cannot be raised; add it to the balance order' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

-- Watch history-only updates too. The split records original demand while
-- lowering quantity; ordinary edits (including edit_order) retain that history.
create trigger stockflow_split_line_no_increase
before update of quantity, original_quantity on private.stockflow_order_lines
for each row execute function private.stockflow_split_line_no_increase();
revoke all on function private.stockflow_split_line_no_increase() from public, anon, authenticated;

alter table private.stockflow_orders
  add column parent_order_id uuid references private.stockflow_orders(id) on delete restrict,
  add column balance_seq integer,
  add constraint stockflow_orders_balance_parent_check check ((parent_order_id is null) = (balance_seq is null)),
  add constraint stockflow_orders_balance_seq_check check (balance_seq is null or balance_seq > 0),
  add constraint stockflow_orders_parent_balance_seq_key unique (parent_order_id,balance_seq);
create index stockflow_orders_parent_order_idx on private.stockflow_orders(parent_order_id);

-- Latest fulfilment body includes the idempotency, scope, before/after audit and
-- 20261004073444 combined-role patches. Keep their order, locks and response contract.
create or replace function public.stockflow_fulfilment_gateway(
  p_gateway_key text, p_actor_email text, p_action text, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, private, extensions as $$
declare
  v_email text := lower(btrim(coalesce(p_actor_email, '')));
  v_role text; v_roles text[]; v_hash text; v_order private.stockflow_orders%rowtype; v_line jsonb; v_count integer := 0;
  v_idempotency_key text; v_replayed_result jsonb; v_command_result jsonb;
  v_before jsonb; v_after jsonb;
  v_action text; v_reason text;
  v_short_lines jsonb; v_source_decisions jsonb; v_source_snapshot private.stockflow_billing_snapshots%rowtype;
  v_was_approved boolean := false;
  v_short private.stockflow_order_lines%rowtype;
  v_balance private.stockflow_orders%rowtype; v_balance_line_id uuid; v_seq integer;
  v_root_id uuid; v_root_number text;
  v_parent_map jsonb; v_balance_map jsonb := '[]'::jsonb; v_split_lines jsonb := '[]'::jsonb;
  v_target record; v_mapping jsonb; v_source private.stockflow_order_pricing_decisions%rowtype;
  v_decision private.stockflow_order_pricing_decisions%rowtype;
  v_entry jsonb; v_snapshot_payload jsonb; v_snapshot_id uuid; v_snapshot_version integer;
  v_allocation record; v_keep numeric; v_release numeric;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name = 'orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key, ''), 'sha256'), 'hex') <> v_hash then raise exception 'Unauthorized gateway' using errcode = '42501'; end if;
  select role, roles into v_role, v_roles from public.stockflow_members where email = v_email and status = 'active';
  if not private.stockflow_valid_roles(v_roles) or not (v_roles && array['administrator','sales','operations','warehouse','accounts','management']::text[]) then raise exception 'Role cannot update fulfilment' using errcode = '42501'; end if;
  if p_action <> 'save_fulfilment' then raise exception 'Unsupported fulfilment action' using errcode = '22023'; end if;
  v_idempotency_key := p_payload->>'idempotencyKey';
  perform private.assert_stockflow_order_access(v_email,v_roles,(p_payload->>'orderId')::uuid);
  v_replayed_result := private.begin_stockflow_command(v_email,p_action,v_idempotency_key,p_payload);
  if v_replayed_result is not null then return v_replayed_result; end if;
  select * into v_order from private.stockflow_orders where id = (p_payload->>'orderId')::uuid for update;
  if not found or v_order.status in ('cancelled','delivered') then raise exception 'Order cannot be edited' using errcode = '22023'; end if;
  if v_order.version <> (p_payload->>'expectedVersion')::integer then raise exception 'Order has changed; refresh before trying again' using errcode = '40001'; end if;
  v_root_id := coalesce(v_order.parent_order_id, v_order.id);
  -- Always lock the packed order first, then its root. The root lock serializes
  -- chain splits before any child insert can acquire its foreign-key lock.
  if v_order.parent_order_id is not null then
    perform 1 from private.stockflow_orders where id=v_root_id for update;
  end if;
  select order_number into v_root_number from private.stockflow_orders where id=v_root_id;
  v_before := private.stockflow_fulfilment_snapshot(v_order.id);
  v_action := p_payload->>'shortfallAction';
  if p_payload ? 'shortfallAction' and (jsonb_typeof(p_payload->'shortfallAction') <> 'string' or v_action not in ('balance','cancel')) then
    raise exception 'Unknown shortfall action' using errcode = '22023';
  end if;
  if p_payload ? 'shortfallReason' and jsonb_typeof(p_payload->'shortfallReason') <> 'string' then
    raise exception 'Shortfall reason must be text' using errcode = '22023';
  end if;
  v_reason := nullif(btrim(coalesce(p_payload->>'shortfallReason','')), '');
  if char_length(coalesce(v_reason,'')) > 300
     or (v_action = 'cancel' and char_length(coalesce(v_reason,'')) < 3) then
    raise exception 'Shortfall reason must contain 3 to 300 characters for cancel, or at most 300 for balance' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' then raise exception 'Fulfilment lines are required' using errcode = '22023'; end if;
  for v_line in select value from jsonb_array_elements(p_payload->'lines') loop
    update private.stockflow_order_lines set
      fulfilled_quantity = (v_line->>'fulfilledQuantity')::numeric,
      batch_number = nullif(btrim(coalesce(v_line->>'batchNumber','')), ''),
      expiry_date = nullif(v_line->>'expiryDate','')::date
    where order_id = v_order.id and tally_item_key = v_line->>'tallyKey';
    if not found then raise exception 'Order line was not found' using errcode = '22023'; end if;
    v_count := v_count + 1;
  end loop;

  if v_action is not null then
    select coalesce(jsonb_agg(to_jsonb(l) order by l.tally_item_key),'[]'::jsonb)
      into v_short_lines from private.stockflow_order_lines l
      where l.order_id=v_order.id and l.fulfilled_quantity<l.quantity;
    if jsonb_array_length(v_short_lines)>0 then
      if v_order.status in ('draft','phone_order_received','awaiting_confirmation','awaiting_approval') then
        raise exception 'Short pack can only be split after the order is confirmed' using errcode = '22023';
      end if;

      -- Current means the order's selected, non-invalidated snapshot. Historical
      -- producers can seal order_version before their own version increment.
      select * into v_source_snapshot from private.stockflow_billing_snapshots
        where id=v_order.pricing_snapshot_id and order_id=v_order.id and invalidated_at is null;
      v_was_approved := v_order.pricing_state='approved' and v_source_snapshot.id is not null;
      select jsonb_agg(jsonb_build_object('sourceLineId',l.id,'lineId',l.id) order by l.tally_item_key)
        into v_parent_map from private.stockflow_order_lines l where l.order_id=v_order.id;
      if v_was_approved then
        -- Capture ALL decisions before the first quantity change invalidates them.
        select jsonb_object_agg(l.id::text,to_jsonb(d)) into v_source_decisions
        from private.stockflow_order_lines l join private.stockflow_order_pricing_decisions d
          on d.id=l.approved_pricing_decision_id and d.order_line_id=l.id and d.order_id=l.order_id
        where l.order_id=v_order.id and l.pricing_state='approved' and d.state='approved' and d.invalidated_at is null;
        if jsonb_typeof(v_source_snapshot.pricing_payload) is distinct from 'array' then
          raise exception 'Current approved pricing snapshot is incomplete' using errcode = '55000';
        end if;
        for v_mapping in select value from jsonb_array_elements(v_parent_map) loop
          v_source := jsonb_populate_record(null::private.stockflow_order_pricing_decisions,v_source_decisions->(v_mapping->>'sourceLineId'));
          if v_source.id is null or (select count(*) from private.stockflow_snapshot_approved_rates(v_order.id,v_source_snapshot.pricing_payload) r
              where r.order_line_id=v_source.order_line_id and r.approved_rate=v_source.approved_rate)<>1
            or (select count(*) from jsonb_array_elements(v_source_snapshot.pricing_payload) e
              where coalesce(e->>'order_line_id',e->>'lineId')=v_source.order_line_id::text)<>1 then
            raise exception 'Current approved pricing snapshot is incomplete' using errcode = '55000';
          end if;
        end loop;
      end if;

      for v_short in select * from jsonb_populate_recordset(null::private.stockflow_order_lines,v_short_lines) loop
        -- Release only excess reservations, retaining append-only inventory history.
        -- Balance demand is unreserved until stock is explicitly allocated to it.
        v_keep := v_short.fulfilled_quantity;
        for v_allocation in
          select m.product_id,m.batch_id,m.location_id,sum(m.reserved_delta) as quantity
          from private.stockflow_inventory_movements m
          where m.order_id=v_order.id and m.order_line_id=v_short.id
          group by m.product_id,m.batch_id,m.location_id having sum(m.reserved_delta)>0
          order by m.product_id,m.batch_id,m.location_id
        loop
          perform pg_advisory_xact_lock(hashtextextended(v_allocation.product_id::text,0));
          v_release := greatest(v_allocation.quantity-v_keep,0);
          v_keep := greatest(v_keep-v_allocation.quantity,0);
          if v_release>0 then
            insert into private.stockflow_inventory_movements(
              product_id,batch_id,location_id,order_id,order_line_id,movement_type,reserved_delta,
              reason,actor_email,actor_role,request_id,metadata
            ) values (
              v_allocation.product_id,v_allocation.batch_id,v_allocation.location_id,v_order.id,v_short.id,
              'reservation_release',-v_release,'Short pack remainder released',v_email,v_role,
              v_idempotency_key||':short:'||v_short.id::text,jsonb_build_object('released',v_release,'shortfallAction',v_action)
            );
          end if;
        end loop;
        update private.stockflow_reservations set
          quantity=case when v_short.fulfilled_quantity>0 then least(quantity,v_short.fulfilled_quantity) else quantity end,
          active=(v_short.fulfilled_quantity>0),
          released_at=case when v_short.fulfilled_quantity=0 then now() else released_at end,
          released_reason=case when v_short.fulfilled_quantity=0 then 'Short pack remainder released' else released_reason end
        where order_line_id=v_short.id and active and quantity>v_short.fulfilled_quantity;
        -- One row per statement: the existing AFTER trigger also updates sibling
        -- lines. Let it invalidate decisions and snapshots without exemptions.
        update private.stockflow_order_lines set
          original_quantity=coalesce(original_quantity,quantity),
          reserved_quantity=least(reserved_quantity,fulfilled_quantity), quantity=fulfilled_quantity
        where id=v_short.id;
        v_split_lines := v_split_lines||jsonb_build_array(jsonb_build_object(
          'lineId',v_short.id,'tallyKey',v_short.tally_item_key,'quantity',v_short.quantity,
          'fulfilledQuantity',v_short.fulfilled_quantity,'shortfallQuantity',v_short.quantity-v_short.fulfilled_quantity,
          'reservedQuantityBefore',v_short.reserved_quantity,'reservedQuantityAfter',least(v_short.reserved_quantity,v_short.fulfilled_quantity)));
      end loop;

      if v_action='balance' then
        -- The root FOR UPDATE lock serializes the sequence across the whole chain.
        select coalesce(max(balance_seq),0)+1 into v_seq from private.stockflow_orders where parent_order_id=v_root_id;
        insert into private.stockflow_orders(
          order_number,parent_order_id,balance_seq,customer_id,customer_name,customer_phone,
          source,priority,delivery_address,expected_delivery_date,notes,status,
          idempotency_key,created_by_email,assigned_to_email,updated_by_email
        ) values (
          v_root_number||'-B'||v_seq,v_root_id,v_seq,v_order.customer_id,v_order.customer_name,v_order.customer_phone,
          v_order.source,v_order.priority,
          case when p_payload ? 'deliveryAddress' then nullif(btrim(coalesce(p_payload->>'deliveryAddress','')),'') else v_order.delivery_address end,
          case when p_payload ? 'expectedDeliveryDate' then nullif(p_payload->>'expectedDeliveryDate','')::date else v_order.expected_delivery_date end,
          v_order.notes,'confirmed','balance:'||v_order.id::text||':'||v_seq,v_order.created_by_email,v_order.assigned_to_email,v_email
        ) returning * into v_balance;
        for v_short in select * from jsonb_populate_recordset(null::private.stockflow_order_lines,v_short_lines) loop
          insert into private.stockflow_order_lines(
            order_id,tally_item_key,item_name,item_group,base_unit,quantity,snapshot_closing,fulfilled_quantity,batch_number,expiry_date
          ) values (
            v_balance.id,v_short.tally_item_key,v_short.item_name,v_short.item_group,v_short.base_unit,
            v_short.quantity-v_short.fulfilled_quantity,v_short.snapshot_closing,0,null,null
          ) returning id into v_balance_line_id;
          v_balance_map := v_balance_map||jsonb_build_array(jsonb_build_object('sourceLineId',v_short.id,'lineId',v_balance_line_id));
        end loop;
      end if;

      if v_was_approved then
        -- Re-issue parent AND child from the captured approval, never from current
        -- recommendations or the warehouse actor. The billing cost/evidence guards
        -- remain responsible for later changes to the authoritative purchase cost.
        for v_target in
          select v_order.id as id,v_order.version+1 as version,v_parent_map as line_map
          union all
          select v_balance.id,v_balance.version,v_balance_map where v_balance.id is not null
        loop
          v_snapshot_payload := '[]'::jsonb;
          for v_mapping in select value from jsonb_array_elements(v_target.line_map) loop
            v_source := jsonb_populate_record(null::private.stockflow_order_pricing_decisions,v_source_decisions->(v_mapping->>'sourceLineId'));
            -- The whole row preserves source/cost/guardrail/policy/evidence fields,
            -- original requester, approver and approval time, including future columns.
            v_decision := v_source;
            v_decision.id := extensions.gen_random_uuid();
            v_decision.order_id := v_target.id;
            v_decision.order_line_id := (v_mapping->>'lineId')::uuid;
            select coalesce(max(d.decision_version),0)+1 into v_decision.decision_version
              from private.stockflow_order_pricing_decisions d where d.order_line_id=v_decision.order_line_id;
            v_decision.order_version := v_target.version;
            v_decision.state := 'approved';
            v_decision.request_id := extensions.gen_random_uuid()::text;
            v_decision.requested_at := now();
            v_decision.created_at := now();
            v_decision.invalidated_at := null;
            v_decision.invalidation_reason := null;
            insert into private.stockflow_order_pricing_decisions select (v_decision).*;
            update private.stockflow_order_lines set pricing_state='approved',approved_pricing_decision_id=v_decision.id
              where id=v_decision.order_line_id;
            insert into private.stockflow_pricing_events(entity_type,entity_id,event_type,actor_email,actor_role,request_id,metadata)
            values('order_pricing',v_decision.id,'reissued_at_balance_split',v_email,v_role,v_decision.request_id,
              jsonb_build_object('sourceDecisionId',v_source.id,'sourceSnapshotId',v_source_snapshot.id,
                'orderId',v_target.id,'parentOrderId',v_root_id,'splitFromOrderId',v_order.id,'requestId',v_idempotency_key,'shortfallAction',v_action));

            select e into v_entry from jsonb_array_elements(v_source_snapshot.pricing_payload) e
              where coalesce(e->>'order_line_id',e->>'lineId')=v_source.order_line_id::text;
            if v_entry ? 'order_line_id' then
              v_entry := v_entry||to_jsonb(v_decision);
            else
              v_entry := v_entry||jsonb_build_object('lineId',v_decision.order_line_id,'decisionId',v_decision.id,
                'enteredRate',v_decision.approved_rate,'requiresApproval',false);
              if jsonb_typeof(v_entry->'resolution')='object' then
                v_entry := jsonb_set(v_entry,'{resolution}',(v_entry->'resolution')||jsonb_build_object(
                  'lineId',v_decision.order_line_id,
                  'quantity',(select quantity from private.stockflow_order_lines where id=v_decision.order_line_id)));
              end if;
            end if;
            v_snapshot_payload := v_snapshot_payload||jsonb_build_array(v_entry);
          end loop;
          select coalesce(max(snapshot_version),0)+1 into v_snapshot_version
            from private.stockflow_billing_snapshots where order_id=v_target.id;
          insert into private.stockflow_billing_snapshots(order_id,snapshot_version,order_version,pricing_payload,snapshot_hash,created_by_email)
          values(v_target.id,v_snapshot_version,v_target.version,v_snapshot_payload,
            encode(extensions.digest(v_snapshot_payload::text,'sha256'),'hex'),v_email) returning id into v_snapshot_id;
          update private.stockflow_orders set pricing_state='approved',pricing_snapshot_id=v_snapshot_id where id=v_target.id;
          insert into private.stockflow_pricing_events(entity_type,entity_id,event_type,actor_email,actor_role,request_id,metadata)
          values('billing_snapshot',v_snapshot_id,'reissued_at_balance_split',v_email,v_role,v_idempotency_key,
            jsonb_build_object('sourceSnapshotId',v_source_snapshot.id,'orderId',v_target.id,'parentOrderId',v_root_id,'splitFromOrderId',v_order.id,
              'snapshotVersion',v_snapshot_version,'shortfallAction',v_action));
        end loop;
      end if;

      if v_balance.id is not null then
        insert into private.stockflow_order_events(order_id,event_type,to_status,actor_email,actor_role,metadata)
        values(v_balance.id,'order_created','confirmed',v_email,v_role,
          jsonb_build_object('source',v_order.source,'assignedRoles',v_roles,'actorEmail',v_email,'parentOrderId',v_root_id,'splitFromOrderId',v_order.id,'requestId',v_idempotency_key));
        insert into private.stockflow_outbox(topic,aggregate_id,payload)
        values('order.created',v_balance.id,jsonb_build_object('orderNumber',v_balance.order_number,'parentOrderId',v_root_id,'splitFromOrderId',v_order.id));
      end if;
    end if;
  end if;

  update private.stockflow_orders set
    delivery_address = nullif(btrim(coalesce(p_payload->>'deliveryAddress','')), ''),
    expected_delivery_date = nullif(p_payload->>'expectedDeliveryDate','')::date,
    courier_name = nullif(btrim(coalesce(p_payload->>'courierName','')), ''),
    tracking_number = nullif(btrim(coalesce(p_payload->>'trackingNumber','')), ''),
    version = version + 1, updated_by_email = v_email, updated_at = now()
  where id = v_order.id;
  v_after := private.stockflow_fulfilment_snapshot(v_order.id);
  if jsonb_array_length(v_split_lines)>0 then
    insert into private.stockflow_order_events(order_id,event_type,from_status,to_status,reason,actor_email,actor_role,metadata)
    values(v_order.id,case when v_action='balance' then 'balance_order_created' else 'short_closed' end,
      v_order.status,v_order.status,v_reason,v_email,v_role,jsonb_build_object(
        'assignedRoles',v_roles,'actorEmail',v_email,'requestId',v_idempotency_key,'balanceOrderId',v_balance.id,
        'parentOrderId',v_root_id,'splitFromOrderId',v_order.id,
        'balanceOrderNumber',v_balance.order_number,'lines',v_split_lines,'reason',v_reason,
        'before',v_before,'after',v_after));
  end if;
  insert into private.stockflow_order_events(order_id,event_type,from_status,to_status,actor_email,actor_role,metadata)
  values(v_order.id,'fulfilment_updated',v_order.status,v_order.status,v_email,v_role,jsonb_build_object('assignedRoles',v_roles,
    'before',v_before,'after',v_after,'linesUpdated',v_count,'requestId',v_idempotency_key
  ));
  v_command_result := jsonb_build_object('ok',true,'orderId',v_order.id,'version',v_order.version + 1);
  if v_balance.id is not null then
    v_command_result := v_command_result||jsonb_build_object('balanceOrder',jsonb_build_object('id',v_balance.id,'orderNumber',v_balance.order_number));
  end if;
  perform private.finish_stockflow_command(v_email,p_action,v_idempotency_key,p_payload,v_order.id,v_command_result);
  return v_command_result;
end $$;

revoke all on function public.stockflow_fulfilment_gateway(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.stockflow_fulfilment_gateway(text,text,text,jsonb) to service_role;
commit;
