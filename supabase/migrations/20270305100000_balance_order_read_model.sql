-- Current paginated order projection, including all patches through
-- 20261029091000_order_list_priority_sort.sql. Detail/history readers do not
-- project orders or lines; operational queues use this same list gateway.
begin;

create or replace function public.stockflow_order_list_gateway(
  p_gateway_key text, p_actor_email text, p_action text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_actor_email,'')));
  v_role text; v_roles text[];
  v_hash text;
  v_status text := coalesce(nullif(p_payload->>'status',''),'open');
  v_query text := btrim(coalesce(p_payload->>'query',''));
  v_date date; v_date_to date;
  v_page integer := coalesce(nullif(p_payload->>'page','')::integer,1);
  v_page_size integer := coalesce(nullif(p_payload->>'pageSize','')::integer,20);
  v_total bigint;
  v_page_count integer;
  v_snapshot jsonb;
  v_orders jsonb;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name='orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex') <> v_hash then raise exception 'Unauthorized gateway' using errcode='42501'; end if;
  if p_action <> 'list_orders' then raise exception 'Unsupported order list action' using errcode='22023'; end if;
  select role, roles into v_role, v_roles from public.stockflow_members where email=v_email and status='active';
  if v_role is null or not private.stockflow_valid_roles(v_roles) then raise exception 'Account is not approved' using errcode='42501'; end if;
  if v_page < 1 or v_page > 10000 or v_page_size < 1 or v_page_size > 200 or char_length(v_query) > 264 then raise exception 'Invalid order list filters' using errcode='22023'; end if;
  if v_status not in ('challan_unbilled','all','open','history','billing','picking','dispatch_ready','billing_candidates','follow_up_due','follow_up_upcoming','delivery_attention','delivery_due_today','delivery_due_soon','back_ordered','delivery_exception','priority_high','priority_urgent','overdue','attention','phone_order_received','awaiting_confirmation','awaiting_approval','confirmed','packed','awaiting_tally_billing','billed_in_tally','ready_for_dispatch','dispatched','delivered','cancelled') then raise exception 'Invalid order list status' using errcode='22023'; end if;
  begin
    v_date := nullif(p_payload->>'date','')::date;
    v_date_to := nullif(p_payload->>'dateTo','')::date;
  exception when invalid_datetime_format then
    raise exception 'Invalid order date' using errcode='22023';
  end;
  if v_date_to is not null and (v_date is null or v_date_to < v_date) then
    raise exception 'Invalid order date range' using errcode='22023';
  end if;

  select count(*) into v_total from private.stockflow_orders o
  where o.archived_at is null and private.stockflow_role_can_read_order(v_email,v_roles,o.created_by_email)
    and private.stockflow_order_matches_filter_optimized(o,v_status,v_query,null) and private.stockflow_order_in_capture_range(o,v_date,v_date_to);
  v_page_count := greatest(1,ceil(v_total::numeric/v_page_size)::integer);
  v_page := least(v_page,v_page_count);

  select coalesce(jsonb_agg(order_json order by
      case when v_status = 'cancelled' then 0 else
        case priority when 'urgent' then 0 when 'high' then 1 else 2 end
      end,
      created_at desc, id desc),'[]'::jsonb) into v_orders from (
    select o.created_at, o.priority, o.id, jsonb_build_object(
      'id',o.id,'orderNumber',o.order_number,'customerName',o.customer_name,'customerPhone',o.customer_phone,
      'parentOrderId',o.parent_order_id,
      'parentOrderNumber',(select parent.order_number from private.stockflow_orders parent
        where parent.id=o.parent_order_id and parent.archived_at is null
          and private.stockflow_role_can_read_order(v_email,v_roles,parent.created_by_email)),
      'balanceSeq',o.balance_seq,
      'balanceOrders',coalesce((select jsonb_agg(jsonb_build_object(
        'id',balance.id,'orderNumber',balance.order_number,'status',balance.status
      ) order by balance.balance_seq) from private.stockflow_orders balance
        where balance.parent_order_id=o.id and balance.archived_at is null
          and private.stockflow_role_can_read_order(v_email,v_roles,balance.created_by_email)),'[]'::jsonb),
      'status',o.status,'priority',o.priority,'assignedToEmail',o.assigned_to_email,'pricingState',o.pricing_state,'followUpDate',o.follow_up_date,'followUpNote',o.follow_up_note,'source',o.source,'notes',o.notes,'version',o.version,'tallyInvoiceNumber',o.tally_invoice_number,
      'challanNumber',o.challan_number,'challanAt',o.challan_at,'challanBilledAt',o.challan_billed_at,
      'challanOverdue',coalesce(o.challan_number is not null and o.tally_invoice_number is null
        and date_trunc('month',o.challan_at at time zone 'Asia/Kolkata')<date_trunc('month',now() at time zone 'Asia/Kolkata'),false),
      'createdAt',o.created_at,'updatedAt',o.updated_at,'deliveryAddress',o.delivery_address,'expectedDeliveryDate',o.expected_delivery_date,
      'courierName',o.courier_name,'trackingNumber',o.tracking_number,'dispatchDate',o.dispatch_date,'vehicleNumber',o.vehicle_number,
      'deliveredAt',o.delivered_at,'receivedBy',o.received_by,'podReference',o.pod_reference,
      'lineCount',line_summary.line_count,
      'totalQuantity',line_summary.total_quantity,
      'reservedQuantity',line_summary.reserved_quantity,
      'lines',line_summary.lines,
      'events','[]'::jsonb,
      'exceptions',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'category',i.category,'status',i.status,'summary',i.summary,'ownerEmail',i.owner_email,'resolution',i.resolution,'createdBy',i.created_by_email,'resolvedBy',i.resolved_by_email,'createdAt',i.created_at,'resolvedAt',i.resolved_at) order by i.created_at,i.id) from private.stockflow_delivery_exceptions i where i.order_id=o.id and i.status='open'),'[]'::jsonb),
      'installations',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'tallyKey',i.tally_key,'itemName',i.item_name,'status',i.status,'scheduledDate',i.scheduled_date,'engineerEmail',i.engineer_email,'siteContact',i.site_contact,'serialNumber',i.serial_number,'commissioningNotes',i.commissioning_notes,'createdBy',i.created_by_email,'createdAt',i.created_at,'completedBy',i.completed_by_email,'completedAt',i.completed_at) order by i.scheduled_date,i.id) from private.stockflow_equipment_installations i where i.order_id=o.id and i.status='scheduled'),'[]'::jsonb)
    ) order_json
    from (
      select candidate.*
      from private.stockflow_orders candidate
      where candidate.archived_at is null
        and private.stockflow_role_can_read_order(v_email,v_roles,candidate.created_by_email)
        and private.stockflow_order_matches_filter_optimized(candidate,v_status,v_query,null)
        and private.stockflow_order_in_capture_range(candidate,v_date,v_date_to)
      order by
        case when v_status = 'cancelled' then 0 else
          case candidate.priority when 'urgent' then 0 when 'high' then 1 else 2 end
        end,
        candidate.created_at desc, candidate.id desc
      offset (v_page-1)*v_page_size limit v_page_size
    ) o
    cross join lateral (
      select
        count(*) as line_count,
        coalesce(sum(l.quantity),0) as total_quantity,
        coalesce(sum(l.reserved_quantity),0) as reserved_quantity,
        coalesce(jsonb_agg(
          jsonb_build_object(
            'tallyKey',l.tally_item_key,'itemName',l.item_name,'itemGroup',l.item_group,
            'baseUnit',l.base_unit,'quantity',l.quantity,'reservedQuantity',l.reserved_quantity,
            'fulfilledQuantity',l.fulfilled_quantity,'originalQuantity',l.original_quantity,'batchNumber',l.batch_number,'expiryDate',l.expiry_date
          ) order by l.item_name
        ),'[]'::jsonb) as lines
      from private.stockflow_order_lines l
      where l.order_id=o.id
    ) line_summary
  ) page;

  select payload into v_snapshot from public.stockflow_snapshots where id='suprabha';
  return jsonb_build_object(
    'actor',jsonb_build_object('email',v_email,'role',v_role,'roles',v_roles),
    'snapshot',jsonb_build_object(
      'company',coalesce(v_snapshot->>'company',''),'fetchedAt',coalesce(v_snapshot->>'fetchedAt',''),
      'catalogVersion',coalesce(nullif(v_snapshot->>'catalogVersion',''),v_snapshot->>'fetchedAt',''),'catalog','[]'::jsonb,
      'tallyInvoices',coalesce((select jsonb_agg(private.stockflow_operational_invoice(invoice)) from jsonb_array_elements(coalesce(v_snapshot->'tallyInvoices','[]'::jsonb)) invoice
        where exists(select 1 from jsonb_array_elements(v_orders) listed
          where nullif(listed->>'tallyInvoiceNumber','') is not null
            and lower(regexp_replace(btrim(invoice->>'party'),'\s+',' ','g'))=lower(regexp_replace(btrim(listed->>'customerName'),'\s+',' ','g'))
            and private.stockflow_invoice_matches_order_reference(invoice,listed))), '[]'::jsonb)
    ),
    'customerVersion',coalesce((select max(updated_at)::text||':'||count(*)::text from private.stockflow_customers where active),'0'),
    'customers','[]'::jsonb,'orders',v_orders,
    'operations',private.stockflow_operations_summary(v_email,v_roles),
    'pagination',jsonb_build_object('page',v_page,'pageCount',v_page_count,'pageSize',v_page_size,'total',v_total)
  );
end;
$$;

revoke all on function public.stockflow_order_list_gateway(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.stockflow_order_list_gateway(text,text,text,jsonb) to service_role;

-- Compatibility bootstrap projection. Its command paths and authorization are
-- reproduced unchanged, including the internal-only grant boundary.
create or replace function public.stockflow_order_gateway_before_auto_pricing(
  p_gateway_key text,
  p_actor_email text,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, extensions
as $$
declare
  v_actor_email text := lower(btrim(coalesce(p_actor_email, '')));
  v_role text; v_roles text[];
  v_expected_hash text;
  v_order_id uuid;
  v_existing_id uuid;
  v_customer_id uuid;
  v_order_seq bigint;
  v_order_number text;
  v_order private.stockflow_orders%rowtype;
  v_line jsonb;
  v_catalog_item jsonb;
  v_snapshot jsonb;
  v_line_id uuid;
  v_requested numeric(14,3);
  v_physical numeric(14,3);
  v_other_reserved numeric(14,3);
  v_allocate numeric(14,3);
  v_total_lines integer;
  v_fully_reserved integer;
  v_from_status text;
  v_to_status text;
  v_reason text;
  v_expected_version integer;
  v_invoice text;
  v_idempotency_key text;
  v_replayed_result jsonb;
  v_command_result jsonb;
begin
  select secret_sha256 into v_expected_hash
  from private.stockflow_gateway_config where name = 'orders';

  if v_expected_hash is null
     or encode(extensions.digest(coalesce(p_gateway_key, ''), 'sha256'), 'hex') <> v_expected_hash then
    raise exception 'Unauthorized gateway' using errcode = '42501';
  end if;

  select role, roles into v_role, v_roles
  from public.stockflow_members
  where email = v_actor_email and status = 'active';
  if v_role is null or not private.stockflow_valid_roles(v_roles) then
    raise exception 'StockFlow membership is not active' using errcode = '42501';
  end if;

  if p_action not in ('bootstrap', 'create_order', 'transition_order') then
    raise exception 'Unsupported order action' using errcode = '22023';
  end if;

  if p_action <> 'bootstrap' then
    if (select count(*) from private.stockflow_request_log
        where actor_email = v_actor_email
          and created_at >= now() - interval '1 minute') >= 30 then
      raise exception 'Too many order requests' using errcode = '54000';
    end if;
    insert into private.stockflow_request_log(actor_email, action)
    values (v_actor_email, p_action);
  end if;

  if p_action = 'bootstrap' then
    select payload into v_snapshot from public.stockflow_snapshots where id = 'suprabha';
    return jsonb_build_object(
      'actor', jsonb_build_object('email', v_actor_email, 'role', v_role, 'roles', v_roles),
      'snapshot', jsonb_build_object(
        'company', coalesce(v_snapshot->>'company', ''),
        'fetchedAt', coalesce(v_snapshot->>'fetchedAt', ''),
        'catalogVersion',coalesce(nullif(v_snapshot->>'catalogVersion',''),v_snapshot->>'fetchedAt',''),
        'catalog', '[]'::jsonb,
        'tallyInvoices', (select coalesce(jsonb_agg(private.stockflow_operational_invoice(invoice)),'[]'::jsonb) from jsonb_array_elements(coalesce(v_snapshot->'tallyInvoices','[]'::jsonb)) invoice)
      ),
      'customerVersion', coalesce((select max(updated_at)::text || ':' || count(*)::text from private.stockflow_customers where active), '0'),
      'customers', '[]'::jsonb,
      'orders', coalesce((
        select jsonb_agg(to_jsonb(o) order by o."createdAt" desc)
        from (
          select x.id, x.order_number as "orderNumber",
            x.parent_order_id as "parentOrderId",
            (select parent.order_number from private.stockflow_orders parent
              where parent.id=x.parent_order_id and parent.archived_at is null
                and private.stockflow_role_can_read_order(v_actor_email,v_roles,parent.created_by_email)) as "parentOrderNumber",
            x.balance_seq as "balanceSeq",
            coalesce((select jsonb_agg(jsonb_build_object(
              'id',balance.id,'orderNumber',balance.order_number,'status',balance.status
            ) order by balance.balance_seq) from private.stockflow_orders balance
              where balance.parent_order_id=x.id and balance.archived_at is null
                and private.stockflow_role_can_read_order(v_actor_email,v_roles,balance.created_by_email)),'[]'::jsonb) as "balanceOrders",
            x.customer_name as "customerName", x.customer_phone as "customerPhone",
            x.status, x.priority, x.assigned_to_email as "assignedToEmail", x.pricing_state as "pricingState", x.follow_up_date as "followUpDate", x.follow_up_note as "followUpNote", x.source, x.notes, x.version,
            x.tally_invoice_number as "tallyInvoiceNumber",
            x.delivery_address as "deliveryAddress", x.expected_delivery_date as "expectedDeliveryDate",
            x.courier_name as "courierName", x.tracking_number as "trackingNumber",
            x.dispatch_date as "dispatchDate", x.vehicle_number as "vehicleNumber",
            x.delivered_at as "deliveredAt", x.received_by as "receivedBy",
            x.pod_reference as "podReference",
            x.created_at as "createdAt", x.updated_at as "updatedAt",
            count(l.id)::integer as "lineCount",
            coalesce(sum(l.quantity), 0) as "totalQuantity",
            coalesce(sum(l.reserved_quantity), 0) as "reservedQuantity",
            coalesce((
              select jsonb_agg(jsonb_build_object(
                'tallyKey', detail.tally_item_key,
                'itemName', detail.item_name,
                'itemGroup', detail.item_group,
                'baseUnit', detail.base_unit,
                'quantity', detail.quantity,
                'reservedQuantity', detail.reserved_quantity,
                'fulfilledQuantity', detail.fulfilled_quantity, 'originalQuantity', detail.original_quantity, 'batchNumber', detail.batch_number,
                'expiryDate', detail.expiry_date
              ) order by detail.item_name)
              from private.stockflow_order_lines detail
              where detail.order_id = x.id
            ), '[]'::jsonb) as lines,
            '[]'::jsonb as events,
            coalesce((select jsonb_agg(jsonb_build_object(
              'id', issue.id, 'category', issue.category, 'status', issue.status,
              'summary', issue.summary, 'ownerEmail', issue.owner_email,
              'resolution', issue.resolution, 'createdBy', issue.created_by_email,
              'resolvedBy', issue.resolved_by_email, 'createdAt', issue.created_at,
              'resolvedAt', issue.resolved_at
            ) order by issue.created_at, issue.id)
            from private.stockflow_delivery_exceptions issue where issue.order_id=x.id), '[]'::jsonb) as exceptions,
            coalesce((select jsonb_agg(jsonb_build_object(
              'id', install.id, 'tallyKey', install.tally_key, 'itemName', install.item_name,
              'status', install.status, 'scheduledDate', install.scheduled_date,
              'engineerEmail', install.engineer_email, 'siteContact', install.site_contact,
              'serialNumber', install.serial_number, 'commissioningNotes', install.commissioning_notes,
              'createdBy', install.created_by_email, 'createdAt', install.created_at,
              'completedBy', install.completed_by_email, 'completedAt', install.completed_at
            ) order by install.scheduled_date, install.id)
            from private.stockflow_equipment_installations install where install.order_id=x.id), '[]'::jsonb) as installations
          from private.stockflow_orders x
          left join private.stockflow_order_lines l on l.order_id = x.id
          where private.stockflow_can_access_order(v_actor_email,v_roles,x.id)
          group by x.id order by x.created_at desc limit 500
        ) o
      ), '[]'::jsonb),
      'operations', private.stockflow_operations_summary(v_actor_email,v_roles)
    );
  end if;

  if p_action = 'create_order' then
    perform private.assert_stockflow_permission(v_roles, 'orders.create');
    if char_length(btrim(coalesce(p_payload->>'idempotencyKey', ''))) < 16 then
      raise exception 'A valid idempotency key is required' using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(p_payload->>'customerName', ''))) not between 2 and 160 then
      raise exception 'Customer name is required' using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload->'lines') <> 'array'
       or jsonb_array_length(p_payload->'lines') < 1
       or jsonb_array_length(p_payload->'lines') > 50 then
      raise exception 'Order must contain between 1 and 50 lines' using errcode = '22023';
    end if;

    select id into v_existing_id from private.stockflow_orders
    where created_by_email = v_actor_email and idempotency_key = p_payload->>'idempotencyKey';
    if v_existing_id is not null then
      return jsonb_build_object('ok', true, 'duplicate', true, 'orderId', v_existing_id);
    end if;

    if nullif(p_payload->>'customerId', '') is not null then
      select id into v_customer_id from private.stockflow_customers
      where id = (p_payload->>'customerId')::uuid and active;
      if v_customer_id is null then
        raise exception 'Customer was not found' using errcode = '22023';
      end if;
    else
      if nullif(btrim(coalesce(p_payload->>'customerPhone', '')), '') is not null then
        select id into v_customer_id from private.stockflow_customers
        where phone = btrim(p_payload->>'customerPhone') and active
        order by created_at limit 1;
      end if;
      if v_customer_id is null then
        insert into private.stockflow_customers(name, phone, city, created_by_email)
        values (
          btrim(p_payload->>'customerName'),
          nullif(btrim(coalesce(p_payload->>'customerPhone', '')), ''),
          nullif(btrim(coalesce(p_payload->>'customerCity', '')), ''),
          v_actor_email
        ) returning id into v_customer_id;
      end if;
    end if;

    insert into private.stockflow_orders(
      customer_id, customer_name, customer_phone, source, notes, priority, delivery_address, expected_delivery_date,
      idempotency_key, created_by_email, updated_by_email
    ) values (
      v_customer_id, btrim(p_payload->>'customerName'),
      nullif(btrim(coalesce(p_payload->>'customerPhone', '')), ''),
      coalesce(nullif(p_payload->>'source', ''), 'phone'),
      nullif(btrim(coalesce(p_payload->>'notes', '')), ''),
      coalesce(nullif(p_payload->>'priority',''),'normal'),
      nullif(btrim(coalesce(p_payload->>'deliveryAddress','')), ''),
      nullif(p_payload->>'expectedDeliveryDate','')::date,
      p_payload->>'idempotencyKey', v_actor_email, v_actor_email
    ) returning id, order_seq, status, version into v_order_id, v_order_seq, v_to_status, v_expected_version;

    v_order_number := private.stockflow_next_order_number(now());
    update private.stockflow_orders set order_number = v_order_number where id = v_order_id;
    select payload into v_snapshot from public.stockflow_snapshots where id = 'suprabha';

    for v_line in select value from jsonb_array_elements(p_payload->'lines')
    loop
      v_requested := nullif(v_line->>'quantity', '')::numeric;
      if v_requested is null or v_requested <= 0 or v_requested > 1000000 then
        raise exception 'Every line requires a positive quantity' using errcode = '22023';
      end if;
      select item into v_catalog_item
      from jsonb_array_elements(coalesce(v_snapshot->'catalog', '[]'::jsonb)) item
      where item->>'tallyKey' = v_line->>'tallyKey'
        and coalesce((item->>'active')::boolean, true)
      limit 1;
      if v_catalog_item is null then
        raise exception 'An order item is missing from the active Tally catalog' using errcode = '22023';
      end if;
      insert into private.stockflow_order_lines(
        order_id, tally_item_key, item_name, item_group, base_unit, quantity, snapshot_closing
      ) values (
        v_order_id, v_catalog_item->>'tallyKey', v_catalog_item->>'item',
        v_catalog_item->>'group', v_catalog_item->>'baseUnit', v_requested,
        coalesce(nullif(v_catalog_item->>'closing', '')::numeric, 0)
      );
      v_catalog_item := null;
    end loop;

    insert into private.stockflow_order_events(
      order_id, event_type, to_status, actor_email, actor_role, metadata
    ) values (
      v_order_id, 'order_created', v_to_status, v_actor_email, v_role,
      jsonb_build_object('source', coalesce(p_payload->>'source', 'phone'), 'assignedRoles', v_roles)
    );
    insert into private.stockflow_outbox(topic, aggregate_id, payload)
    values ('order.created', v_order_id, jsonb_build_object('orderNumber', v_order_number));
    return jsonb_build_object(
      'ok', true, 'duplicate', false, 'orderId', v_order_id,
      'orderNumber', v_order_number, 'status', v_to_status, 'version', v_expected_version
    );
  end if;

  v_idempotency_key := p_payload->>'idempotencyKey';
  perform private.assert_stockflow_order_access(
    v_actor_email,v_roles,(p_payload->>'orderId')::uuid
  );
  v_replayed_result := private.begin_stockflow_command(
    v_actor_email, p_action, v_idempotency_key, p_payload
  );
  if v_replayed_result is not null then
    return v_replayed_result;
  end if;

  v_order_id := (p_payload->>'orderId')::uuid;
  select * into v_order from private.stockflow_orders where id = v_order_id for update;
  if not found then raise exception 'Order was not found' using errcode = '22023'; end if;

  v_expected_version := nullif(p_payload->>'expectedVersion', '')::integer;
  if v_expected_version is null or v_expected_version <> v_order.version then
    raise exception 'Order has changed; refresh before trying again' using errcode = '40001';
  end if;

  if p_action = 'reserve_order' then
    if v_role not in ('administrator', 'operations', 'warehouse') then
      raise exception 'Role cannot reserve stock' using errcode = '42501';
    end if;
    if v_order.status not in ('confirmed', 'partially_reserved', 'fully_reserved') then
      raise exception 'Only confirmed orders can reserve stock' using errcode = '22023';
    end if;
    select payload into v_snapshot from public.stockflow_snapshots where id = 'suprabha';

    for v_line_id, v_catalog_item, v_requested in
      select l.id,
        coalesce((
          select item from jsonb_array_elements(coalesce(v_snapshot->'catalog', '[]'::jsonb)) item
          where item->>'tallyKey' = l.tally_item_key limit 1
        ), jsonb_build_object('tallyKey', l.tally_item_key, 'closing', 0)),
        l.quantity
      from private.stockflow_order_lines l
      where l.order_id = v_order_id order by l.tally_item_key
    loop
      perform pg_advisory_xact_lock(hashtextextended(v_catalog_item->>'tallyKey', 0));
      v_physical := coalesce(nullif(v_catalog_item->>'closing', '')::numeric, 0);
      select coalesce(sum(r.quantity), 0) into v_other_reserved
      from private.stockflow_reservations r
      where r.tally_item_key = v_catalog_item->>'tallyKey'
        and r.active and r.order_line_id <> v_line_id;
      v_allocate := greatest(least(v_requested, v_physical - v_other_reserved), 0);

      if v_allocate > 0 then
        insert into private.stockflow_reservations(
          order_line_id, order_id, tally_item_key, quantity, active
        ) values (
          v_line_id, v_order_id, v_catalog_item->>'tallyKey', v_allocate, true
        )
        on conflict (order_line_id) do update
        set quantity = excluded.quantity, active = true, released_at = null, released_reason = null;
      else
        update private.stockflow_reservations
        set active = false, released_at = now(), released_reason = 'No availability'
        where order_line_id = v_line_id and active;
      end if;
      update private.stockflow_order_lines set reserved_quantity = v_allocate where id = v_line_id;
    end loop;

    select count(*), count(*) filter (where reserved_quantity >= quantity)
    into v_total_lines, v_fully_reserved
    from private.stockflow_order_lines where order_id = v_order_id;
    v_to_status := case when v_total_lines = v_fully_reserved then 'fully_reserved' else 'partially_reserved' end;

    update private.stockflow_orders
    set status = v_to_status, version = version + 1,
        updated_by_email = v_actor_email, updated_at = now()
    where id = v_order_id;
    insert into private.stockflow_order_events(
      order_id, event_type, from_status, to_status, actor_email, actor_role
    ) values (v_order_id, 'stock_reserved', v_order.status, v_to_status, v_actor_email, v_role);
    return jsonb_build_object('ok', true, 'orderId', v_order_id, 'status', v_to_status, 'version', v_order.version + 1);
  end if;

  v_from_status := v_order.status;
  v_to_status := p_payload->>'toStatus';
  v_reason := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  v_invoice := nullif(btrim(coalesce(p_payload->>'tallyInvoiceNumber', '')), '');

  perform private.assert_stockflow_order_transition(
    v_roles, v_from_status, v_to_status, v_reason, v_invoice
  );

  if v_to_status = 'cancelled' then
    update private.stockflow_reservations
    set active = false, released_at = now(), released_reason = v_reason
    where order_id = v_order_id and active;
    update private.stockflow_order_lines set reserved_quantity = 0 where order_id = v_order_id;
  end if;

  update private.stockflow_orders
  set status = v_to_status,
      tally_invoice_number = case when v_to_status = 'billed_in_tally' then v_invoice else tally_invoice_number end,
      version = version + 1, updated_by_email = v_actor_email, updated_at = now()
  where id = v_order_id;
  insert into private.stockflow_order_events(
    order_id, event_type, from_status, to_status, reason, actor_email, actor_role, metadata
  ) values (
    v_order_id, 'status_changed', v_from_status, v_to_status, v_reason, v_actor_email, v_role,
    (case when v_invoice is null then '{}'::jsonb else jsonb_build_object('tallyInvoiceNumber', v_invoice) end)
      || jsonb_build_object('requestId', v_idempotency_key, 'assignedRoles', v_roles)
  );
  insert into private.stockflow_outbox(topic, aggregate_id, payload)
  values ('order.status_changed', v_order_id, jsonb_build_object(
    'from', v_from_status, 'to', v_to_status, 'requestId', v_idempotency_key
  ));
  v_command_result := jsonb_build_object(
    'ok', true, 'orderId', v_order_id, 'status', v_to_status, 'version', v_order.version + 1
  );
  perform private.finish_stockflow_command(
    v_actor_email, p_action, v_idempotency_key, p_payload, v_order_id, v_command_result
  );
  return v_command_result;
end;
$$;

revoke all on function public.stockflow_order_gateway_before_auto_pricing(text,text,text,jsonb) from public, anon, authenticated, service_role;

commit;

