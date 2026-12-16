-- Read-only input for scripts/order-kpi-pilot.mjs. Run psql with -XqAt.
begin transaction read only;
set local statement_timeout = '15s';

with settings as (
  select timestamp '2026-12-16 00:00' at time zone 'Asia/Kolkata' as starts_at,
         transaction_timestamp() as as_of
), cohort as materialized (
  select o.id,o.order_number,o.customer_name,o.created_at,o.status,o.tally_invoice_number,o.parent_order_id
  from private.stockflow_orders o cross join settings s
  where o.created_at >= s.starts_at and o.created_at <= s.as_of and o.archived_at is null
    and not exists (
      select 1 from private.stockflow_order_events e
      where e.order_id=o.id and e.event_type='archived_test_order'
    )
), source as (
  select payload->>'fetchedAtIso' fetched_at,
         case when jsonb_typeof(payload->'tallyInvoices')='array'
              then payload->'tallyInvoices' end as invoices
  from public.stockflow_snapshots where id='suprabha'
), order_input as (
  select jsonb_build_object(
    'orderNumber',o.order_number,'customerName',o.customer_name,
    'parentOrderId',o.parent_order_id,'createdAt',o.created_at,'status',o.status,'tallyInvoiceNumber',o.tally_invoice_number,
    'lines',coalesce((
      select jsonb_agg(jsonb_build_object('tallyKey',l.tally_item_key,'itemName',l.item_name,
        'originalQuantity',l.original_quantity,'quantity',l.quantity,'fulfilledQuantity',l.fulfilled_quantity) order by l.tally_item_key)
      from private.stockflow_order_lines l where l.order_id=o.id
    ),'[]'::jsonb),
    'events',coalesce((
      select jsonb_agg(jsonb_build_object('eventType',e.event_type,'createdAt',e.created_at,
        'fromStatus',e.from_status,'toStatus',e.to_status,
        'beforeLines',case when e.event_type='order_edited' then e.metadata#>'{before,lines}' end,
        'afterLines',case when e.event_type in ('order_edited','fulfilment_updated')
                         then e.metadata#>'{after,lines}' end,
        'linesUpdated',case when e.event_type='fulfilment_updated'
                            then e.metadata->'linesUpdated' end,
        'outcome',case when e.event_type='billing_reconciliation_reviewed'
                       then e.metadata->>'outcome' end) order by e.created_at,e.id)
      from private.stockflow_order_events e
      where e.order_id=o.id and (e.from_status is distinct from e.to_status or e.event_type in (
        'order_edited','fulfilment_updated','billing_reconciliation_reviewed',
        'order_pricing_approved','governed_order_pricing_applied','challan_billed'
      ))
    ),'[]'::jsonb)
  ) as value from cohort o
)
select jsonb_build_object(
  'balancesWaiting',(select jsonb_build_object('count',count(*),
      'oldestDays',floor(extract(epoch from (s.as_of-min(o.created_at)))/86400)::int)
      from cohort o where o.parent_order_id is not null and o.status='confirmed'
      and not exists(select 1 from private.stockflow_order_lines l
                     where l.order_id=o.id and l.fulfilled_quantity>0)),
    'pilotStart',s.starts_at,'asOf',s.as_of,
  'snapshotFetchedAt',(select fetched_at from source),
  'tallyInvoices',case when exists (select 1 from cohort where tally_invoice_number is not null)
                      then (select invoices from source) end,
  'orders',coalesce((select jsonb_agg(value order by value->>'orderNumber') from order_input),'[]'::jsonb)
) as report_input
from settings s;
commit;
