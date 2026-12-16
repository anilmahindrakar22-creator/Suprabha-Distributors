begin;
create or replace function private.stockflow_order_kpi_cohort_start() returns timestamptz
language sql immutable set search_path=pg_catalog as $$
 select timestamp '2026-12-16 00:00' at time zone 'Asia/Kolkata'
$$;
revoke all on function private.stockflow_order_kpi_cohort_start() from public,anon,authenticated,service_role;

-- Read only: raw order and invoice data never leave the server. customerName,
-- orderNumber and tallyInvoiceNumber (from tally_invoice_number) are required for
-- reconciliation; they travel gateway -> our server route, which returns aggregates only.
create or replace function public.stockflow_order_kpi_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,private,extensions
set statement_timeout='15s' as $$
declare
  -- Match JavaScript trim(), including tabs and Unicode whitespace, so the
  -- prefilter cannot omit references that TypeScript would reconcile.
  c_invoice_whitespace constant text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_actor text:=lower(btrim(coalesce(p_actor_email,'')));
  v_roles text[]; v_hash text; v_result jsonb;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name='orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>v_hash then
    raise exception 'Unauthorized gateway' using errcode='42501';
  end if;
  v_roles:=private.stockflow_active_member_roles(v_actor);
  if not coalesce(v_roles&&array['administrator','management','operations'],false) then
    raise exception 'Order KPI access required' using errcode='42501';
  end if;
  if p_action is null or p_action<>'get_order_kpi_report' then
    raise exception 'Unsupported order KPI action: expected get_order_kpi_report' using errcode='22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or p_payload<>'{}'::jsonb then
    raise exception 'Invalid order KPI payload' using errcode='22023';
  end if;

  with settings as (
    select private.stockflow_order_kpi_cohort_start() as starts_at,transaction_timestamp() as as_of
  ), cohort as materialized (
    select o.id,o.order_number,o.customer_name,o.created_at,o.status,o.tally_invoice_number,o.parent_order_id
    from private.stockflow_orders o cross join settings s
    where o.created_at>=s.starts_at and o.created_at<=s.as_of and o.archived_at is null
      and not exists (
        select 1 from private.stockflow_order_events e
        where e.order_id=o.id and e.event_type='archived_test_order'
      )
  ), source as (
    select payload->>'fetchedAtIso' fetched_at,
      case when jsonb_typeof(payload->'tallyInvoices')='array' then payload->'tallyInvoices' end invoices
    from public.stockflow_snapshots where id='suprabha'
  ), invoice_refs as materialized (
    select distinct btrim(r,c_invoice_whitespace) ref
    from cohort o cross join lateral unnest(string_to_array(o.tally_invoice_number,',')) r
    where btrim(r,c_invoice_whitespace)<>''
  ), invoice_input as (
    -- A superset of TypeScript reconciliation: no year, customer or reference-field
    -- filter and no DISTINCT on invoices, so duplicate vouchers remain ambiguous.
    select case when s.invoices is not null then coalesce((
      select jsonb_agg(private.stockflow_operational_invoice(i.invoice) order by i.ordinality)
      from jsonb_array_elements(s.invoices) with ordinality i(invoice,ordinality)
      where exists (
        select 1 from invoice_refs r
        where lower(btrim(i.invoice->>'voucherNumber',c_invoice_whitespace))=lower(r.ref)
          or (r.ref ~ '^[0-9]+$' and upper(btrim(i.invoice->>'voucherNumber',c_invoice_whitespace)) ~
            ('^SD/[0-9]{2}-[0-9]{2}/0*'||coalesce(nullif(ltrim(r.ref,'0'),''),'0')||'$'))
      )
    ),'[]'::jsonb) end invoices from source s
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
          'linesUpdated',case when e.event_type='fulfilment_updated' then e.metadata->'linesUpdated' end,
          'outcome',case when e.event_type='billing_reconciliation_reviewed' then e.metadata->>'outcome' end)
          order by e.created_at,e.id)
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
    'tallyInvoices',case when exists(select 1 from cohort where tally_invoice_number is not null)
                        then (select invoices from invoice_input) end,
    'orders',coalesce((select jsonb_agg(value order by value->>'orderNumber') from order_input),'[]'::jsonb)
  ) into v_result from settings s;
  return v_result;
end$$;

revoke all on function public.stockflow_order_kpi_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stockflow_order_kpi_gateway(text,text,text,jsonb) to service_role;
commit;
notify pgrst,'reload schema';
