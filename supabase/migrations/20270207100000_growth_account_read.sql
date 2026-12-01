begin;
create function private.stockflow_growth_account_read(p_today date,p_customer uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,private,public,extensions as $$
with bounds as (
 select date_trunc('month',p_today)::date window_end,(date_trunc('month',p_today)-interval '12 months')::date window_start
), identities as materialized (
 select company_id,source_id from private.stockflow_economic_customer_identities where customer_id=p_customer
), item_kinds as materialized (select * from private.stockflow_growth_item_kinds()),
latest as materialized (
 select distinct on(v.company_id,v.source_id) v.* from private.stockflow_economic_source_vouchers v cross join bounds b
 where v.business_date>=b.window_start and v.business_date<b.window_end
 and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
 order by v.company_id,v.source_id,v.source_revision desc
), recent_latest as materialized (
 select distinct on(v.company_id,v.source_id) v.* from private.stockflow_economic_source_vouchers v
 where v.business_date between p_today-179 and p_today
 and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
 order by v.company_id,v.source_id,v.source_revision desc
), monthly as (
 select date_trunc('month',v.business_date)::date month_start,sum(l.net_sales_paise::numeric) net
 from latest v join private.stockflow_economic_source_lines l on l.voucher_id=v.id
 where not v.cancelled and v.kind in ('sale','return','credit')
 and exists(select 1 from identities i where i.company_id=v.company_id and i.source_id=v.customer_source_id)
 and not exists(select 1 from item_kinds k where k.company_id=v.company_id and k.product_id=l.product_id and k.kind='instrument')
 group by 1
), months as (
 select m::date month_start from bounds b cross join lateral generate_series(b.window_start::timestamp,b.window_end::timestamp-interval '1 month',interval '1 month') m
), lines as materialized (
 select v.business_date,l.net_sales_paise,l.evidence->>'label' item_key
 from recent_latest v join private.stockflow_economic_source_lines l on l.voucher_id=v.id
 where not v.cancelled and v.kind in ('sale','return','credit')
 and exists(select 1 from identities i where i.company_id=v.company_id and i.source_id=v.customer_source_id)
 and not exists(select 1 from item_kinds k where k.company_id=v.company_id and k.product_id=l.product_id and k.kind='instrument')
), items as (
 select item_key,coalesce(sum(net_sales_paise::numeric) filter(where business_date<=p_today-90),0) prev90,
 coalesce(sum(net_sales_paise::numeric) filter(where business_date>=p_today-89),0) last90
 from lines where item_key is not null group by item_key
), growing as (select * from items where last90>prev90 order by last90-prev90 desc,item_key collate "C" limit 5),
falling as (select * from items where last90<prev90 order by prev90-last90 desc,item_key collate "C" limit 5)
select jsonb_build_object(
 'linked',exists(select 1 from identities),
 'window',(select jsonb_build_object('from',window_start,'to',window_end) from bounds),
 'months',(select jsonb_agg(to_char(month_start,'YYYY-MM') order by month_start) from months),
 'monthsPaise',(select jsonb_agg(coalesce(n.net,0)::bigint order by m.month_start) from months m left join monthly n using(month_start)),
 'previousNinetyPaise',(select coalesce(sum(net_sales_paise::numeric) filter(where business_date<=p_today-90),0)::bigint from lines),
 'lastNinetyPaise',(select coalesce(sum(net_sales_paise::numeric) filter(where business_date>=p_today-89),0)::bigint from lines),
 'growing',coalesce((select jsonb_agg(jsonb_build_object('itemKey',s.item_key,'itemName',coalesce(p.name,s.item_key),'previousNinetyPaise',s.prev90::bigint,'lastNinetyPaise',s.last90::bigint) order by s.last90-s.prev90 desc,s.item_key collate "C") from growing s left join private.stockflow_products p on p.tally_item_key=s.item_key),'[]'::jsonb),
 'falling',coalesce((select jsonb_agg(jsonb_build_object('itemKey',s.item_key,'itemName',coalesce(p.name,s.item_key),'previousNinetyPaise',s.prev90::bigint,'lastNinetyPaise',s.last90::bigint) order by s.prev90-s.last90 desc,s.item_key collate "C") from falling s left join private.stockflow_products p on p.tally_item_key=s.item_key),'[]'::jsonb),
 'dataThrough',case when exists(select 1 from identities) then (select max(business_date) from private.stockflow_economic_source_vouchers where business_date<=p_today) end)
$$;
create function public.stockflow_growth_account_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer
set search_path=pg_catalog,private,public,extensions
set statement_timeout='20s' as $$
declare actor text:=lower(btrim(p_actor_email)); roles text[]; hash text; customer uuid;
begin
 select secret_sha256 into hash from private.stockflow_gateway_config where name='orders';
 if hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>hash then
  raise exception 'Unauthorized gateway' using errcode='42501';end if;
 begin
  roles:=private.stockflow_active_member_roles(actor);
 exception when sqlstate '42501' then
  raise exception 'Growth access required' using errcode='PT403';
 end;
 if not coalesce(roles&&array['administrator','management'],false) then
  raise exception 'Growth access required' using errcode='PT403';end if;
 if p_action is distinct from 'get_growth_account'
 or jsonb_typeof(p_payload) is distinct from 'object'
 then
  raise exception 'Invalid growth account request' using errcode='22023';end if;
 if p_payload-'customerId' is distinct from '{}'::jsonb
 or jsonb_typeof(p_payload->'customerId') is distinct from 'string'
 or (p_payload->>'customerId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  raise exception 'Invalid growth account request' using errcode='22023';end if;
 customer:=(p_payload->>'customerId')::uuid;
 if not exists(select 1 from private.stockflow_customers where id=customer) then
  raise exception 'Customer not found' using errcode='22023';end if;
 return private.stockflow_growth_account_read((now() at time zone 'Asia/Kolkata')::date,customer);
end$$;
revoke all on function private.stockflow_growth_account_read(date,uuid) from public,anon,authenticated,service_role;
revoke all on function public.stockflow_growth_account_gateway(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stockflow_growth_account_gateway(text,text,text,jsonb) to service_role;
commit;
