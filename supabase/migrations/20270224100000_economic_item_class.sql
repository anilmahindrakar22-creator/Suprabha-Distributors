begin;
-- Instrument item checklist shows reagents only (owner, 11 Dec 2026): each catalog item
-- gains 'itemClass' = 'instrument' | 'part' | 'reagent'. No attribution, health or money
-- field changes. Patches are exact-substring and fail closed.

-- Same rule as stockflow_growth_item_kind for one product (latest override, else average
-- purchase cost of latest non-cancelled revisions >= Rs 25,000), computed for this product
-- only so a catalog of many items does not rebuild every item kind per row.
create function private.stockflow_economic_item_class(p_company text,p_product_id text,p_name text) returns text
language sql stable security definer set search_path=pg_catalog,private as $$
  with override as (
    select o.kind from private.stockflow_growth_item_kind_overrides o
    where o.company_id=p_company and o.product_id=p_product_id
    order by o.recorded_at desc,o.id desc limit 1
  ), cost as (
    select sum(l.net_sales_paise::numeric)/nullif(sum(l.quantity),0) average_cost_paise
    from private.stockflow_economic_source_lines l
    join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
    where l.product_id=p_product_id and v.company_id=p_company and v.kind='purchase' and not v.cancelled
      and l.quantity>0 and l.net_sales_paise>0
      and not exists(select 1 from private.stockflow_economic_source_vouchers n
        where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
  ), part as (
    select coalesce(p_name,'') ~* '(supply part|spare|barcode|scanner|printer|cable|spacer|assy|assembly|ups\M|computer|monitor)' is_part
  )
  select case
    when (select kind from override)='consumable' then 'reagent'
    when (select kind from override)='instrument' then case when (select is_part from part) then 'part' else 'instrument' end
    when (select average_cost_paise from cost)>=2500000 then 'instrument'
    when (select is_part from part) then 'part'
    else 'reagent' end
$$;
revoke all on function private.stockflow_economic_item_class(text,text,text) from public,anon,authenticated,service_role;

do $migration$
declare
  v_old constant text := '''products'',c.content->''products''';
  v_new constant text := '''products'',coalesce((select jsonb_agg(item||jsonb_build_object(''itemClass'',private.stockflow_economic_item_class(c.company_id,item->>''id'',item->>''name'')) order by item_order) from jsonb_array_elements(c.content->''products'') with ordinality catalog_item(item,item_order)),''[]''::jsonb)';
  v_name text;
  v_def text;
  v_count integer;
begin
  foreach v_name in array array[
    'private.stockflow_economic_workspace_read(text[],boolean)',
    'private.stockflow_economic_workspace_detail(text[])',
    'private.stockflow_economic_workspace_detail_slim(text[])'
  ] loop
    v_def := replace(pg_get_functiondef(v_name::regprocedure),chr(13),'');
    v_count := (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old);
    if v_count <> 1 then
      raise exception 'Expected exactly one catalog products expression in %, found %', v_name, v_count;
    end if;
    execute replace(v_def,v_old,v_new);
  end loop;
end $migration$;

revoke all on function private.stockflow_economic_workspace_read(text[],boolean) from public,anon,authenticated;
revoke all on function private.stockflow_economic_workspace_detail(text[]) from public,anon,authenticated;
revoke all on function private.stockflow_economic_workspace_detail_slim(text[]) from public,anon,authenticated;

commit;
