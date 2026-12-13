begin;

-- Batch the current reconciliation (sales_coverage + reconciliation_rounding).
-- Keep the single-month function unchanged for its other callers.
create function private.stockflow_sales_reconciliations(p_company text,p_months date[])
returns table(month date,reconciliation jsonb)
language plpgsql stable set search_path=pg_catalog,private as $$
declare result record; app numeric; tally numeric; difference numeric; rounding numeric;
begin
 if p_months is null or exists(select 1 from unnest(p_months) m
  where m is null or m<>date_trunc('month',m)::date) then
  raise exception 'Expected month start' using errcode='22023';
 end if;
 for result in
  with requested as materialized (
   select distinct m requested_month from unnest(p_months) m
  ), latest as (
   -- Pick revisions before ANY date/kind/cancellation filter, just as before.
   select distinct on(source_id) id,source_id,business_date,cancelled,kind from private.stockflow_economic_source_vouchers
   where company_id=p_company order by source_id,source_revision desc
  ), sales as (
   select date_trunc('month',v.business_date::timestamp)::date requested_month,
    coalesce(sum(l.net_sales_paise - coalesce((l.evidence->>'roundingPaise')::numeric,0)),0) app,
    coalesce(sum(coalesce((l.evidence->>'roundingPaise')::numeric,0)),0) rounding
   from latest v join private.stockflow_economic_source_lines l on l.voucher_id=v.id
   where not v.cancelled and v.kind in ('sale','return','credit')
    and v.business_date>=(select min(requested_month) from requested)
    and v.business_date<(select (max(requested_month)+interval '1 month')::date from requested)
   group by date_trunc('month',v.business_date::timestamp)::date
  ), amounts as materialized (
   select m.requested_month,coalesce(s.app,0::numeric) app,coalesce(s.rounding,0::numeric) rounding,
    case when generation.source_version is not null then (
     select coalesce(sum(t.net_paise),0) from private.stockflow_sales_control_totals t
     where t.company_id=p_company and t.month=m.requested_month
      and t.source_version=generation.source_version and t.kind='sales_ledger'
    ) end tally
   from requested m left join sales s on s.requested_month=m.requested_month
   left join lateral (
    select i.source_version from private.stockflow_sales_control_imports i
    where i.company_id=p_company and m.requested_month=any(i.valid_months)
    order by i.imported_at desc,i.id desc limit 1
   ) generation on true
  )
  -- Preserve one result per input element, including repeated requested months.
  select a.* from unnest(p_months) with ordinality input(requested_month,ordinal)
  join amounts a on a.requested_month=input.requested_month order by input.ordinal
 loop
  app:=result.app;tally:=result.tally;rounding:=result.rounding;
  difference:=app-tally;
  if greatest(abs(app),abs(tally),abs(difference))>9000000000000000 then raise exception 'Unsafe sales reconciliation amount' using errcode='22003';end if;
  month:=result.requested_month;
  reconciliation:=jsonb_build_object('month',to_char(month,'YYYY-MM'),'appNetPaise',app,'tallyNetPaise',tally,'roundOffPaise',rounding,
   'differencePaise',difference,'state',case when tally is null then 'no_control' when difference=0 then 'matches' else 'differs' end);
  return next;
 end loop;
end$$;
revoke all on function private.stockflow_sales_reconciliations(text,date[]) from public,anon,authenticated;

-- Guarded edits of the replayed definitions retain ownership, ACLs and all later
-- patches (notably wallet_verification). Coverage calls remain unchanged.
do $patch$
declare definition text; old_text text; new_text text;
begin
 definition:=replace(pg_get_functiondef('private.stockflow_wallet_read(date)'::regprocedure),chr(13),'');
 for old_text,new_text in select * from (values
 ($old$company text; month_index integer;$old$,$new$company text;$new$),
 ($old$  for month_index in 0..2 loop
   status:=private.stockflow_sales_reconciliation(company,(window_start+month_index*interval '1 month')::date);$old$,
  $new$  for status in
   select r.reconciliation from private.stockflow_sales_reconciliations(company,
    array(select (window_start+n*interval '1 month')::date from generate_series(0,2) n order by n)) r
   order by r.month
  loop$new$)
 ) patches(old_text,new_text) loop
  if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
   raise exception 'Unexpected single-pass wallet anchor: %',old_text;
  end if;
  definition:=replace(definition,old_text,new_text);
 end loop;
 execute definition;

 definition:=replace(pg_get_functiondef('private.stockflow_recover_read(date)'::regprocedure),chr(13),'');
 old_text:=$old$ ), company_months as materialized (
  -- Evaluate both sources once per company/month, regardless of its lab count.
  select c.company_id,m.month_start,
   private.stockflow_sales_coverage_status(c.company_id,m.month_start,(m.month_start+interval '1 month')::date-1) coverage,
   private.stockflow_sales_reconciliation(c.company_id,m.month_start) reconciliation
  from companies c cross join months m
 ), certified_companies as materialized ($old$;
 new_text:=$new$ ), reconciliations as materialized (
  -- One revision selection per company for the entire policy window.
  select c.company_id,r.month,r.reconciliation from companies c
  cross join lateral private.stockflow_sales_reconciliations(c.company_id,
   array(select m.month_start from months m order by m.month_start)) r
 ), company_months as materialized (
  select c.company_id,m.month_start,
   private.stockflow_sales_coverage_status(c.company_id,m.month_start,(m.month_start+interval '1 month')::date-1) coverage,
   c.reconciliation
  from reconciliations c join months m on m.month_start=c.month
 ), certified_companies as materialized ($new$;
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
  raise exception 'Unexpected single-pass recover anchor';
 end if;
 definition:=replace(definition,old_text,new_text);
 execute definition;
end $patch$;

commit;
