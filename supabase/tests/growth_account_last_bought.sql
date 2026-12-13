begin;
set local statement_timeout='300s';
create function pg_temp.lb_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Last bought assertion: %',label;end if;end$$;
create function pg_temp.lb_voucher(co text,src text,d date,net bigint,item text,
 revision integer default 1,cancelled boolean default false,kind text default 'sale',
 customer_src text default 'lb-ledger') returns void language plpgsql as $$
declare voucher uuid;
begin
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values(co,src,revision,d,customer_src,kind,cancelled,'{}') returning id into voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(voucher,'1',item,1,'pack',net,jsonb_build_object('label',item));
end$$;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('lb-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status)
select 'lb-'||r||'@test.local',r,array[r],'active' from unnest(array['management','administrator','sales','operations']) r;
insert into private.stockflow_customers(id,name,created_by_email) values
 ('a7022600-0000-4000-8000-000000000001','LB A','fixture');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
values('lb-co1','lb-ledger','a7022600-0000-4000-8000-000000000001','fixture'),
 ('lb-co2','lb-ledger','a7022600-0000-4000-8000-000000000001','fixture');
insert into private.stockflow_products(tally_item_key,name) values('lb-fall','Falling reagent');
select pg_temp.lb_voucher('lb-co1','prev','2026-06-01',1000,'lb-fall');
select pg_temp.lb_voucher('lb-co2','last','2026-09-20',200,'lb-fall');
select pg_temp.lb_voucher('lb-co1','grow','2026-09-05',300,'lb-grow');
select pg_temp.lb_voucher('lb-co1','zero','2026-10-05',0,'lb-grow');
select pg_temp.lb_voucher('lb-co1','cancelled','2026-11-01',999999,'lb-fall',cancelled=>true);
select pg_temp.lb_voucher('lb-co2','revised','2026-11-02',999999,'lb-fall');
select pg_temp.lb_voucher('lb-co2','revised','2026-11-02',999999,'lb-fall',revision=>2,cancelled=>true);
-- An unlinked company and a future sale must not move this lab's purchase date.
select pg_temp.lb_voucher('lb-other','other','2026-11-14',999999,'lb-fall');
select pg_temp.lb_voucher('lb-co1','future','2026-11-16',999999,'lb-fall');
do $checks$
declare r jsonb;
begin
 r:=private.stockflow_growth_account_read('2026-11-15','a7022600-0000-4000-8000-000000000001');
 perform pg_temp.lb_assert(r->'falling'->0->>'lastBoughtOn'='2026-09-20','LB-1 last positive sale, latest revisions and lab scope');
 perform pg_temp.lb_assert(r->'growing'->0->>'lastBoughtOn'='2026-09-05','LB-1 zero sale does not move purchase date');
 raise notice 'PASS LB-1';
end$checks$;
select pg_temp.lb_voucher('lb-co1','return','2026-10-01',-100,'lb-fall',kind=>'return');
select pg_temp.lb_voucher('lb-co2','credit','2026-10-02',-50,'lb-fall',kind=>'credit');
select pg_temp.lb_voucher('lb-co1','credit-only','2026-10-03',-25,'lb-credit',kind=>'credit');
-- Pin only the gateway clock within this rolled-back fixture.
do $clock$
declare f text;
begin
 select pg_get_functiondef('public.stockflow_growth_account_gateway(text,text,text,jsonb)'::regprocedure) into f;
 execute replace(f,'(now() at time zone ''Asia/Kolkata'')::date','''2026-11-15''::date');
end$clock$;
do $checks$
declare r jsonb; legacy jsonb; expected jsonb; role_name text; payload jsonb;
begin
 r:=private.stockflow_growth_account_read('2026-11-15','a7022600-0000-4000-8000-000000000001');
 perform pg_temp.lb_assert(r->'falling'->0->>'lastBoughtOn'='2026-09-20','LB-2 later returns and credits do not move purchase date');
 perform pg_temp.lb_assert(r->'falling'->1->'lastBoughtOn'='null'::jsonb,'LB-2 no positive sale yields null');
 raise notice 'PASS LB-2';
 legacy:=jsonb_set(jsonb_set(r,'{growing}',(select jsonb_agg(item-'lastBoughtOn' order by ord) from jsonb_array_elements(r->'growing') with ordinality x(item,ord))),
  '{falling}',(select jsonb_agg(item-'lastBoughtOn' order by ord) from jsonb_array_elements(r->'falling') with ordinality x(item,ord)));
 -- Full original contract, independently calculated from the fixture amounts above.
 expected:='{"linked":true,"window":{"from":"2025-11-01","to":"2026-11-01"},
 "months":["2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07","2026-08","2026-09","2026-10"],
 "monthsPaise":[0,0,0,0,0,0,0,1000,0,0,500,-175],"previousNinetyPaise":1000,"lastNinetyPaise":325,
 "growing":[{"itemKey":"lb-grow","itemName":"lb-grow","previousNinetyPaise":0,"lastNinetyPaise":300}],
 "falling":[{"itemKey":"lb-fall","itemName":"Falling reagent","previousNinetyPaise":1000,"lastNinetyPaise":50},
 {"itemKey":"lb-credit","itemName":"lb-credit","previousNinetyPaise":0,"lastNinetyPaise":-25}]}'::jsonb
 ||jsonb_build_object('dataThrough',(select max(business_date) from private.stockflow_economic_source_vouchers where business_date<='2026-11-15'));
 perform pg_temp.lb_assert(legacy=expected,'LB-3 all other payload keys, values, ordering and freshness unchanged');
 raise notice 'PASS LB-3';
 payload:=jsonb_build_object('customerId','a7022600-0000-4000-8000-000000000001');
 foreach role_name in array array['management','administrator'] loop
  perform pg_temp.lb_assert(public.stockflow_growth_account_gateway('lb-key','lb-'||role_name||'@test.local','get_growth_account',payload)=r,'LB-4 authorized gateway');
 end loop;
 foreach role_name in array array['sales','operations'] loop
  begin
   perform public.stockflow_growth_account_gateway('lb-key','lb-'||role_name||'@test.local','get_growth_account',payload);
   raise exception 'Accepted role %',role_name;
  exception when sqlstate 'PT403' then null;end;
 end loop;
 raise notice 'PASS LB-4';
end$checks$;
-- A newer revision moved to another customer must suppress the old lab's sale.
insert into private.stockflow_customers(id,name,created_by_email) values
 ('a7022600-0000-4000-8000-000000000002','LB B','fixture');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
values('lb-co1','lb-other-ledger','a7022600-0000-4000-8000-000000000002','fixture');
do $checks$
declare before_move jsonb; r jsonb;
begin
 before_move:=private.stockflow_growth_account_read('2026-11-15','a7022600-0000-4000-8000-000000000001');
 perform pg_temp.lb_voucher('lb-co1','moved','2026-10-20',700,'lb-fall');
 r:=private.stockflow_growth_account_read('2026-11-15','a7022600-0000-4000-8000-000000000001');
 perform pg_temp.lb_assert((r->>'lastNinetyPaise')::bigint=1025 and (r->'monthsPaise'->>11)::bigint=525,
  'LB-5 original revision contributes to recent and monthly totals');
 perform pg_temp.lb_assert(r->'falling'->0->>'lastBoughtOn'='2026-10-20','LB-5 original revision moves purchase date');
 perform pg_temp.lb_voucher('lb-co1','moved','2026-10-20',700,'lb-fall',revision=>2,customer_src=>'lb-other-ledger');
 r:=private.stockflow_growth_account_read('2026-11-15','a7022600-0000-4000-8000-000000000001');
 perform pg_temp.lb_assert(r->'monthsPaise'=before_move->'monthsPaise'
  and r->'previousNinetyPaise'=before_move->'previousNinetyPaise'
  and r->'lastNinetyPaise'=before_move->'lastNinetyPaise','LB-5 moved sale excluded from old customer totals');
 perform pg_temp.lb_assert(r->'falling'->0->>'lastBoughtOn'='2026-09-20','LB-5 moved sale excluded from old customer lastBoughtOn');
 perform pg_temp.lb_assert(r=before_move,'LB-5 old customer payload unchanged after sale moves');
 raise notice 'PASS LB-5';
 raise notice 'PASS: growth account last bought LB-1-LB-5';
end$checks$;
rollback;
