begin;

create or replace function private.stockflow_order_matches_filter(
  p_order private.stockflow_orders, p_status text, p_query text, p_capture_date date
) returns boolean
language plpgsql
stable
set search_path = pg_catalog, private
as $$
declare
  q text := lower(btrim(coalesce(p_query, '')));
  assignee text := case when q like 'assignee:%' then nullif(btrim(substr(q,10)),'') else null end;
  business_date date := (now() at time zone 'Asia/Kolkata')::date;
  status_match boolean;
begin
  status_match := case p_status
    when 'challan_unbilled' then p_order.challan_number is not null and p_order.tally_invoice_number is null and p_order.status<>'cancelled'
    when 'all' then true
    when 'open' then p_order.status not in ('delivered','cancelled')
    when 'history' then p_order.status in ('delivered','cancelled')
    when 'billing' then p_order.status = 'awaiting_tally_billing'
    when 'picking' then p_order.status in ('confirmed','partially_reserved','fully_reserved','ready_for_picking','picked')
    when 'dispatch_ready' then p_order.status in ('billed_in_tally','ready_for_dispatch')
    when 'billing_candidates' then p_order.status in ('billed_in_tally','ready_for_dispatch','dispatched','delivered','cancelled')
    when 'follow_up_due' then p_order.status not in ('delivered','cancelled') and p_order.follow_up_date <= (now() at time zone 'Asia/Kolkata')::date
    when 'follow_up_upcoming' then p_order.status not in ('delivered','cancelled') and p_order.follow_up_date > (now() at time zone 'Asia/Kolkata')::date
    when 'delivery_due_today' then p_order.status not in ('delivered','cancelled') and p_order.expected_delivery_date = business_date
    when 'delivery_due_soon' then p_order.status not in ('delivered','cancelled') and p_order.expected_delivery_date between business_date and business_date + 6
    when 'delivery_attention' then p_order.status not in ('delivered','cancelled') and (
      p_order.expected_delivery_date <= business_date
      or exists(select 1 from private.stockflow_delivery_exceptions issue where issue.order_id=p_order.id and issue.status='open' and issue.category in ('delayed','failed_delivery'))
    )
    when 'backlog' then p_order.parent_order_id is not null and p_order.status not in ('delivered','cancelled')
    when 'back_ordered' then p_order.status not in ('delivered','cancelled') and exists(
      select 1 from private.stockflow_order_lines line
      where line.order_id=p_order.id and line.fulfilled_quantity < line.quantity
        and (line.fulfilled_quantity > 0 or p_order.status in ('packed','awaiting_tally_billing','billed_in_tally','ready_for_dispatch','dispatched'))
    )
    when 'delivery_exception' then exists(
      select 1 from private.stockflow_delivery_exceptions issue where issue.order_id=p_order.id and issue.status='open'
    )
    when 'priority_urgent' then p_order.status not in ('delivered','cancelled') and p_order.priority='urgent'
    when 'priority_high' then p_order.status not in ('delivered','cancelled') and p_order.priority in ('high','urgent')
    when 'overdue' then p_order.status not in ('delivered','cancelled') and p_order.expected_delivery_date < business_date
    when 'attention' then
      p_order.status not in ('delivered','cancelled') and (
        case when p_order.parent_order_id is not null and p_order.status='confirmed' and not exists (select 1 from private.stockflow_order_lines l where l.order_id=p_order.id and l.fulfilled_quantity>0)
          then now() - p_order.created_at > interval '7 days'
          else p_order.updated_at < now() - case when p_order.status in ('phone_order_received','awaiting_confirmation','awaiting_approval') then interval '4 hours' when p_order.status in ('confirmed','packed') then interval '24 hours' else interval '48 hours' end end
        or (p_order.expected_delivery_date is not null and p_order.expected_delivery_date < business_date)
        or exists(select 1 from private.stockflow_delivery_exceptions issue where issue.order_id=p_order.id and issue.status='open')
        or exists(select 1 from private.stockflow_equipment_installations install where install.order_id=p_order.id and install.status='scheduled' and install.scheduled_date < business_date)
        or exists(select 1 from private.stockflow_order_lines line where line.order_id=p_order.id and line.fulfilled_quantity < line.quantity and (line.fulfilled_quantity > 0 or p_order.status in ('packed','awaiting_tally_billing','billed_in_tally','ready_for_dispatch','dispatched')))
        or (p_order.status='ready_for_dispatch' and (p_order.courier_name is null or p_order.tracking_number is null or p_order.dispatch_date is null))
        or (p_order.status='dispatched' and (p_order.received_by is null or p_order.delivered_at is null))
      )
    else p_order.status = p_status
  end;
  return status_match
    and (p_capture_date is null or (p_order.created_at at time zone 'Asia/Kolkata')::date = p_capture_date)
    and (assignee is null or (assignee='unassigned' and p_order.assigned_to_email is null) or p_order.assigned_to_email=assignee)
    and (q = '' or assignee is not null or strpos(lower(concat_ws(' ',p_order.order_number,p_order.customer_name,p_order.customer_phone,p_order.tally_invoice_number,p_order.assigned_to_email)),q) > 0
      or exists(select 1 from private.stockflow_order_lines line where line.order_id=p_order.id and strpos(lower(line.item_name),q) > 0));
end;
$$;

revoke all on function private.stockflow_order_matches_filter(private.stockflow_orders,text,text,date) from public, anon, authenticated;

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
  if v_status not in ('challan_unbilled','all','open','history','billing','picking','dispatch_ready','billing_candidates','follow_up_due','follow_up_upcoming','delivery_attention','delivery_due_today','delivery_due_soon','back_ordered','backlog','delivery_exception','priority_high','priority_urgent','overdue','attention','phone_order_received','awaiting_confirmation','awaiting_approval','confirmed','packed','awaiting_tally_billing','billed_in_tally','ready_for_dispatch','dispatched','delivered','cancelled') then raise exception 'Invalid order list status' using errcode='22023'; end if;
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

commit;

