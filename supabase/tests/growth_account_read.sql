begin;
set local statement_timeout='300s';
create function pg_temp.ga_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Growth account assertion: %',label;end if;end$$;
create function pg_temp.ga_voucher(co text,src text,d date,net bigint,item text,
 revision integer default 1,cancelled boolean default false,kind text default 'sale') returns void language plpgsql as $$
declare voucher uuid;
begin
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values(co,src,revision,d,'ga-ledger',kind,cancelled,'{}') returning id into voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(voucher,'1',coalesce(item,'ga-null'),1,'pack',net,jsonb_build_object('label',item));
end$$;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('ga-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status)
select 'ga-'||r||'@test.local',r,array[r],'active' from unnest(array['management','administrator','sales','operations']) r;
insert into private.stockflow_customers(id,name,created_by_email) values
 ('a7020700-0000-4000-8000-000000000001','GA A','fixture'),('a7020700-0000-4000-8000-000000000002','GA B','fixture');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
values('ga-co1','ga-ledger','a7020700-0000-4000-8000-000000000001','fixture'),
 ('ga-co2','ga-ledger','a7020700-0000-4000-8000-000000000001','fixture');
insert into private.stockflow_products(tally_item_key,name) values('ga-grow','Growing reagent');
select pg_temp.ga_voucher('ga-co1','prev','2026-11-15'::date-90,100,'ga-grow');
select pg_temp.ga_voucher('ga-co2','last','2026-11-15'::date-89,900000,'ga-grow');
select pg_temp.ga_voucher('ga-co2','last','2026-11-15'::date-89,600,'ga-grow',revision=>2);
select pg_temp.ga_voucher('ga-co1','return','2026-09-01',-50,'ga-grow',kind=>'return');
select pg_temp.ga_voucher('ga-co1','fall-prev','2026-06-01',800,'ga-fall');
select pg_temp.ga_voucher('ga-co2','fall-last','2026-10-01',200,'ga-fall');
select pg_temp.ga_voucher('ga-co1','cancelled','2026-07-01',700000,'ga-cancelled',cancelled=>true);
select pg_temp.ga_voucher('ga-co1','instrument','2026-08-01',800000,'ga-instrument');
select pg_temp.ga_voucher('ga-co1','null-label','2026-11-15',25,null);
insert into private.stockflow_growth_item_kind_overrides(company_id,product_id,kind,reason,actor)
values('ga-co1','ga-instrument','instrument','Fixture instrument','fixture');
create function pg_temp.ga_call(payload jsonb,actor text default 'management',action text default 'get_growth_account') returns jsonb language sql as $$
 select public.stockflow_growth_account_gateway('ga-key','ga-'||actor||'@test.local',action,payload)
$$;
-- Only the new gateway is pinned, transactionally, for deterministic dispatch checks.
do $clock$
declare f text;
begin
 select pg_get_functiondef('public.stockflow_growth_account_gateway(text,text,text,jsonb)'::regprocedure) into f;
 execute replace(f,'(now() at time zone ''Asia/Kolkata'')::date','''2026-11-15''::date');
end$clock$;
do $checks$
declare r jsonb; b jsonb; prev numeric; last_net numeric; annual numeric; payload jsonb;
 customer uuid:='a7020700-0000-4000-8000-000000000001'; role_name text;
begin
 r:=private.stockflow_growth_account_read('2026-11-15',customer);
 -- Independent plain sums: no read CTEs or read-derived expected amounts.
 select coalesce(sum(l.net_sales_paise) filter(where v.business_date between '2026-11-15'::date-179 and '2026-11-15'::date-90),0),
 coalesce(sum(l.net_sales_paise) filter(where v.business_date between '2026-11-15'::date-89 and '2026-11-15'::date),0),
 coalesce(sum(l.net_sales_paise) filter(where v.business_date>='2025-11-01' and v.business_date<'2026-11-01'),0)
 into prev,last_net,annual
 from private.stockflow_economic_source_vouchers v join private.stockflow_economic_source_lines l on l.voucher_id=v.id
 where not v.cancelled and v.kind in ('sale','return','credit')
 and exists(select 1 from private.stockflow_economic_customer_identities i where i.customer_id=customer and i.company_id=v.company_id and i.source_id=v.customer_source_id)
 and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
 and not exists(select 1 from private.stockflow_growth_item_kinds() k where k.company_id=v.company_id and k.product_id=l.product_id and k.kind='instrument');
 perform pg_temp.ga_assert((r->>'previousNinetyPaise')::bigint=prev and (r->>'lastNinetyPaise')::bigint=last_net,'G1 independent 90-day totals');
 raise notice 'PASS G1';
 perform pg_temp.ga_assert((select sum(value::bigint) from jsonb_array_elements_text(r->'monthsPaise'))=annual,'G2 independent monthly total');
 perform pg_temp.ga_assert(jsonb_array_length(r->'months')=12 and r->'window'='{"from":"2025-11-01","to":"2026-11-01"}','G2 bounds');
 raise notice 'PASS G2';
 perform pg_temp.ga_assert(r->'growing'='[{"itemKey":"ga-grow","itemName":"Growing reagent","previousNinetyPaise":100,"lastNinetyPaise":550}]'
 and r->'falling'='[{"itemKey":"ga-fall","itemName":"ga-fall","previousNinetyPaise":800,"lastNinetyPaise":200}]'
 and prev=900 and last_net=775 and annual=1650 and r->'linked'='true','G3 exact items, both companies, exclusions, edges, returns and null label');
 perform pg_temp.ga_assert(r->>'dataThrough'=(select max(business_date)::text from private.stockflow_economic_source_vouchers where business_date<='2026-11-15'),'G3 global freshness');
 raise notice 'PASS G3';
 b:=private.stockflow_growth_account_read('2026-11-15','a7020700-0000-4000-8000-000000000002');
 perform pg_temp.ga_assert(b->'linked'='false' and b->'growing'='[]' and b->'falling'='[]' and b->'dataThrough'='null'
 and b->'previousNinetyPaise'='0' and b->'lastNinetyPaise'='0' and jsonb_array_length(b->'monthsPaise')=12
 and not exists(select 1 from jsonb_array_elements(b->'monthsPaise') x where x<>'0'::jsonb),'G4 unlinked zero shape');
 raise notice 'PASS G4';
 payload:=jsonb_build_object('customerId',customer);
 perform pg_temp.ga_assert(pg_temp.ga_call(payload)=r and pg_temp.ga_call(payload,'administrator')=r,'G5 management and admin');
 foreach role_name in array array['sales','operations'] loop
  begin perform pg_temp.ga_call(payload,role_name);raise exception 'Accepted role';exception when sqlstate 'PT403' then null;end;
 end loop;
 begin perform pg_temp.ga_call(payload,'management','wrong');raise exception 'Accepted action';exception when sqlstate '22023' then null;end;
 for payload in select value from jsonb_array_elements('[{"customerId":"bad"},{"customerId":"a7020700-0000-4000-8000-000000000001","extra":true},{},null,[],{"customerId":5}]') loop
  begin perform pg_temp.ga_call(payload);raise exception 'Accepted payload';exception when sqlstate '22023' then
   perform pg_temp.ga_assert(sqlerrm='Invalid growth account request','G5 validation message');end;
 end loop;
 begin perform pg_temp.ga_call('{"customerId":"a7020700-0000-4000-8000-000000000099"}');raise exception 'Accepted unknown customer';
 exception when sqlstate '22023' then perform pg_temp.ga_assert(sqlerrm='Customer not found','G5 unknown customer');end;
 raise notice 'PASS G5';
end$checks$;
rollback;
