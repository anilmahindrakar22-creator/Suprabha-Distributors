-- Run after 20270303090000_account_tiers.sql, on a local test database only.
-- Every fixture, temporary baseline function and test-only seam rolls back.
begin;
set local statement_timeout='120s';
set local lock_timeout='10s';

create function pg_temp.at_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Account tiers: %',label;end if;end $$;

-- Remove only the migration's marked additions, leaving the complete prior
-- implementation, including legacy class, sorting, visibility and money logic.
-- The targeted local apply also supplies account_tiers_preapply: compare these
-- reconstructed definitions/ACLs with the actual pre-migration catalog bytes.
do $baseline$
declare item record; f text; old_f text; name_anchor text;
begin
 for item in select * from (values
  ('stockflow_accounts_gateway_before_money_mask','at_accounts_before',6),
  ('stockflow_customer_map_gateway','at_map_before',7)
 ) x(name,baseline,additions) loop
  f:=replace(pg_get_functiondef(('public.'||item.name||'(text,text,text,jsonb)')::regprocedure),chr(13),'');
  perform pg_temp.at_assert((length(f)-length(replace(f,'/* account_tiers:start */','')))/length('/* account_tiers:start */')=item.additions,
   'expected additive patch count: '||item.name);
  old_f:=regexp_replace(f,'/\* account_tiers:start \*/.*?/\* account_tiers:end \*/','','gs');
  if to_regclass('pg_temp.account_tiers_preapply') is not null then
   perform pg_temp.at_assert((select old_f=definition from pg_temp.account_tiers_preapply where name=item.name),
    'reconstructed baseline equals actual pre-migration definition: '||item.name);
  end if;
  name_anchor:='CREATE OR REPLACE FUNCTION public.'||item.name||'(';
  perform pg_temp.at_assert((length(old_f)-length(replace(old_f,name_anchor,'')))/length(name_anchor)=1,'baseline name anchor');
  execute replace(old_f,name_anchor,'CREATE OR REPLACE FUNCTION pg_temp.'||item.baseline||'(');
 end loop;
 if to_regclass('pg_temp.account_tiers_preapply') is not null then
  perform pg_temp.at_assert(not exists(select 1 from pg_temp.account_tiers_preapply b
   join pg_proc p on p.oid=b.oid where p.proacl is distinct from b.acl or p.proowner<>b.owner or p.proconfig is distinct from b.config),
   'existing ACLs, owners and function settings unchanged');
  perform pg_temp.at_assert(not exists(select 1 from pg_temp.account_tiers_preapply b
   where b.name in ('stockflow_accounts_gateway','stockflow_mask_account_money','stockflow_customer_tier_gateway')
    and replace(pg_get_functiondef(b.oid),chr(13),'')<>b.definition),'money wrapper, mask and order tier gateway unchanged');
 end if;
end $baseline$;

-- Strip precisely the new response fields for byte comparison against baseline.
create function pg_temp.at_without_tiers(doc jsonb) returns jsonb language plpgsql as $$
declare k text; rows jsonb;
begin
 doc:=doc-'tier'-'tierMonth';
 foreach k in array array['accounts','pins','rows'] loop
  if doc ? k then
   select coalesce(jsonb_agg(value-'tier' order by ordinality),'[]'::jsonb) into rows
   from jsonb_array_elements(doc->k) with ordinality;
   doc:=jsonb_set(doc,array[k],rows);
  end if;
 end loop;
 return doc;
end $$;

insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('account-tiers-test-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status)
select 'account-tiers-'||r||'@test.local',r,array[r],'active'
from unnest(array['administrator','management','sales','operations','warehouse']) r;
insert into public.stockflow_members(email,role,roles,status)
values('account-tiers-pair@test.local','operations',array['operations','sales'],'active');

create function pg_temp.at_id(n integer) returns uuid language sql immutable as $$
 select ('a71e0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create temporary table at_fixture(n integer primary key,id uuid,order_id uuid,tier text,active boolean);
create temporary table at_month as
 select greatest(coalesce((max(month)+interval '1 month')::date,'2040-01-01'::date),'2040-01-01'::date) as month
 from private.stockflow_lab_tier_snapshots;
insert into private.stockflow_territories(id,name,created_by) values
 (pg_temp.at_id(101),'Account tiers territory one','account-tiers-administrator@test.local'),
 (pg_temp.at_id(102),'Account tiers territory two','account-tiers-administrator@test.local');

do $fixtures$
declare n integer; cid uuid; oid uuid; band text; m date:=(select month from at_month);
begin
 for n in 1..70 loop
  cid:=pg_temp.at_id(n);
  band:=case when n>=10 then 'diamond' else (array['diamond','platinum','gold','silver','untiered','diamond',null,null,null])[n] end;
  insert into private.stockflow_customers(id,name,city,active,created_by_email,pin_code)
  values(cid,'Account tiers fixture '||lpad(n::text,3,'0'),case when n%2=0 then 'Tier even' else 'Tier odd' end,
   n<>70,'account-tiers-sales@test.local',case when n between 10 and 20 then '599903' end);
  oid:=null;
  if n<=9 then
   insert into private.stockflow_orders(customer_id,customer_name,created_by_email,updated_by_email,idempotency_key)
   values(cid,'Account tiers fixture '||n,'account-tiers-sales@test.local','account-tiers-sales@test.local','account-tiers-order-'||n)
   returning id into oid;
  end if;
  insert into at_fixture values(n,cid,oid,band,n<>70);
  if n<>7 then
   insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
   values('account-tiers-fixture','lab-'||n,cid,'fixture');
  end if;
  if band is not null then
   insert into private.stockflow_lab_tier_snapshots(month,company_id,customer_source_id,tier,has_instrument,consumables_paise,computed_at)
   values(m,'account-tiers-fixture','lab-'||n,case when n=6 then 'gold' else band end,false,123456789,now());
  end if;
  if n%3<>0 then
   insert into private.stockflow_customer_assignments(customer_id,owner_email,territory_id,effective_from,version,created_by)
   values(cid,case when n%2=0 then 'account-tiers-sales@test.local' else 'account-tiers-administrator@test.local' end,
    pg_temp.at_id(case when n%4<2 then 101 else 102 end),current_date,1,'account-tiers-administrator@test.local');
  end if;
  if n<=9 then
   insert into private.stockflow_customer_locations(customer_id,precision,latitude,longitude,source,verified_by)
   values(cid,'pin',17.1,77.1,'manual_pin','account-tiers-administrator@test.local');
  end if;
 end loop;
 -- Multiple identities across companies: lowest rank wins; untiered cannot mask it.
 insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by) values
 ('account-tiers-second','multi',pg_temp.at_id(6),'fixture'),
 ('account-tiers-third','multi',pg_temp.at_id(6),'fixture');
 insert into private.stockflow_lab_tier_snapshots values
 (m,'account-tiers-second','multi','diamond',987654321,true,now()),
 (m,'account-tiers-third','multi','untiered',0,false,now()),
 ((m-interval '1 month')::date,'account-tiers-fixture','lab-4','diamond',999999999,true,now()),
 ((m-interval '1 month')::date,'account-tiers-fixture','lab-8','diamond',999999999,true,now()),
 (m,'account-tiers-decoy','lab-4','diamond',999999999,true,now());
end $fixtures$;
insert into private.stockflow_pin_centroids(pin_code,latitude,longitude,state,office_count,source_version)
values('599903',17.2,77.2,'Karnataka',1,'account tiers test') on conflict do nothing;
-- Exercise a non-null monthlyPaise without changing real completeness semantics.
-- This seam and its effect on class disappear at rollback.
create or replace function private.stockflow_sales_window_complete(p_company text,p_from date,p_to date)
returns boolean language sql stable as $$ select p_company like 'account-tiers-%' $$;

do $checks$
declare r jsonb; old_r jsonb; expected jsonb; orders jsonb; f record; who text; payload jsonb; extra jsonb;
 p integer; band text; bad jsonb; action text; k text; role_name text;
 all_rows jsonb; expected_rows jsonb; seen jsonb; page_count integer; filtered_total integer;
 m text:=(select to_char(month,'YYYY-MM-DD') from at_month);
begin
 orders:=public.stockflow_customer_tier_gateway('account-tiers-test-key','account-tiers-operations@test.local','get_customer_tiers',
  jsonb_build_object('orderIds',(select jsonb_agg(order_id order by n) from at_fixture where order_id is not null)));
 perform pg_temp.at_assert(orders->>'month'=m,'same latest month as order gateway');
 for f in select * from at_fixture loop
  perform pg_temp.at_assert(private.stockflow_customer_tier(f.id) is not distinct from f.tier,'helper tier fixture '||f.n);
  if f.order_id is not null then
   -- Existing order contract omits both untiered and unlinked; ranked tiers equal.
   perform pg_temp.at_assert(orders#>>array['tiers',f.order_id::text] is not distinct from nullif(f.tier,'untiered'),
    'order gateway parity (including omission) fixture '||f.n);
  end if;
 end loop;
 raise notice 'PASS tier/order parity: all ranks, multiple identities, untiered, unlinked, stale month and cross-company decoy';

 foreach who in array array['administrator','management','sales','operations','pair'] loop
  for p in 1..3 loop
   payload:=jsonb_build_object('search','Account tiers fixture','page',p);
   r:=public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-'||who||'@test.local','get_accounts',payload);
   old_r:=pg_temp.at_accounts_before('account-tiers-test-key','account-tiers-'||who||'@test.local','get_accounts',payload);
   if who='operations' then old_r:=private.stockflow_mask_account_money(old_r);end if;
   perform pg_temp.at_assert(convert_to(pg_temp.at_without_tiers(r)::text,'UTF8')=convert_to(old_r::text,'UTF8'),
    'existing account fields byte-identical for '||who||' page '||p);
   perform pg_temp.at_assert(r->>'tierMonth'=m and r#>>'{page,total}'='69','month and active count');
   perform pg_temp.at_assert(not exists(select 1 from jsonb_array_elements(r->'accounts') a
    join at_fixture fx on fx.id=(a->>'id')::uuid where not (a ? 'tier') or a->>'tier' is distinct from fx.tier),
    'every account has tier including explicit null');
   if p=1 then
    perform pg_temp.at_assert((r#>'{accounts,0,class,monthlyPaise}'='null'::jsonb)=(who='operations'),
     'money visibility unchanged for '||who);
    perform pg_temp.at_assert((r->'classPolicy'='null'::jsonb)=(who='operations'),'policy mask for '||who);
   end if;
  end loop;
 end loop;
 raise notice 'PASS account byte parity and tier/month passthrough for financial roles, Operations and mixed roles';

 -- Derive the independently expected legacy-filter result from the original
 -- gateway, then intersect it with fixture tiers BEFORE applying the page limit.
 foreach who in array array['administrator','sales','operations'] loop
  for extra in select x from (values
   ('{}'::jsonb),('{"search":"Tier even"}'::jsonb),('{"scope":"mine"}'::jsonb),
   ('{"ownerEmail":"account-tiers-sales@test.local"}'::jsonb),
   (jsonb_build_object('territoryId',pg_temp.at_id(101))),('{"unassignedTerritory":true}'::jsonb),
   ('{"class":"below_b"}'::jsonb),('{"class":"not_linked"}'::jsonb),
   (jsonb_build_object('scope','mine','ownerEmail','account-tiers-sales@test.local','territoryId',pg_temp.at_id(101),'class','below_b')),
   (case when who='administrator' then '{"alert":"no_decision_maker"}'::jsonb else '{"search":"no matching tier fixture"}'::jsonb end)
  ) cases(x) loop
   payload:='{"search":"Account tiers fixture"}'::jsonb||extra;
   all_rows:='[]'::jsonb;
   for p in 1..2 loop
    old_r:=pg_temp.at_accounts_before('account-tiers-test-key','account-tiers-'||who||'@test.local','get_accounts',payload||jsonb_build_object('page',p));
    if who='operations' then old_r:=private.stockflow_mask_account_money(old_r);end if;
    all_rows:=all_rows||(old_r->'accounts');
   end loop;
   foreach band in array array['diamond','platinum','gold','silver','untiered'] loop
    select coalesce(jsonb_agg(a.value order by a.ordinality),'[]'::jsonb) into expected_rows
    from jsonb_array_elements(all_rows) with ordinality a join at_fixture fx on fx.id=(a.value->>'id')::uuid where fx.tier=band;
    filtered_total:=jsonb_array_length(expected_rows);seen:='[]'::jsonb;
    page_count:=greatest(1,(filtered_total+49)/50);
    for p in 1..page_count+1 loop
     r:=public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-'||who||'@test.local','get_accounts',
      payload||jsonb_build_object('tier',band,'page',p));
     perform pg_temp.at_assert((r#>>'{page,total}')::int=filtered_total and r#>>'{page,page}'=p::text
      and r#>>'{page,pageSize}'='50' and r->>'tierMonth'=m,'filtered count and month: '||who||' '||band||' '||payload);
     perform pg_temp.at_assert(jsonb_array_length(r->'accounts')=least(50,greatest(0,filtered_total-(p-1)*50)),
      'filter applied before pagination');
     perform pg_temp.at_assert(not exists(select 1 from jsonb_array_elements(r->'accounts') a where a->>'tier' is distinct from band),
      'only requested tier');
     seen:=seen||(pg_temp.at_without_tiers(r)->'accounts');
    end loop;
    perform pg_temp.at_assert(convert_to(seen::text,'UTF8')=convert_to(expected_rows::text,'UTF8'),
     'exact filtered rows, order and other fields: '||who||' '||band||' '||payload);
   end loop;
  end loop;
 end loop;
 raise notice 'PASS five tier filters before paging/counting, combined with search/scope/owner/territory/unassigned/class/alert';

 for bad in select x from (values ('null'::jsonb),('1'::jsonb),('true'::jsonb),('[]'::jsonb),('{}'::jsonb),
  ('""'::jsonb),('"Diamond"'::jsonb),('"A"'::jsonb),('"not_linked"'::jsonb),('"gold "'::jsonb)) invalid(x) loop
  begin
   perform public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-operations@test.local','get_accounts',jsonb_build_object('tier',bad));
   raise exception 'Accepted invalid tier %',bad;
  exception when sqlstate '22023' then
   perform pg_temp.at_assert(sqlerrm='Invalid account tier','tier validation error');
  end;
 end loop;

 foreach who in array array['administrator','sales','operations'] loop
  for f in select * from at_fixture where n<=9 loop
   payload:=jsonb_build_object('customerId',f.id);
   r:=public.stockflow_customer_map_gateway('account-tiers-test-key','account-tiers-'||who||'@test.local','get_customer_sheet',payload);
   old_r:=pg_temp.at_map_before('account-tiers-test-key','account-tiers-'||who||'@test.local','get_customer_sheet',payload);
   perform pg_temp.at_assert(r ? 'tier' and r->>'tier' is not distinct from f.tier and r->>'tierMonth'=m,'sheet tier and month');
   perform pg_temp.at_assert(convert_to(pg_temp.at_without_tiers(r)::text,'UTF8')=convert_to(old_r::text,'UTF8'),
    'sheet other fields byte-identical: '||who||' '||f.n);
  end loop;
  foreach action in array array['get_map_pins','get_pin_labs','get_not_on_map'] loop
   payload:=case action when 'get_map_pins' then '{"south":17,"west":77,"north":18,"east":78}'::jsonb
    when 'get_pin_labs' then '{"pinCode":"599903","page":1,"query":"Account tiers fixture"}'::jsonb
    else '{"page":1,"query":"Account tiers fixture"}'::jsonb end;
   r:=public.stockflow_customer_map_gateway('account-tiers-test-key','account-tiers-'||who||'@test.local',action,payload);
   old_r:=pg_temp.at_map_before('account-tiers-test-key','account-tiers-'||who||'@test.local',action,payload);
   perform pg_temp.at_assert(convert_to(pg_temp.at_without_tiers(r)::text,'UTF8')=convert_to(old_r::text,'UTF8'),
    'map other fields byte-identical: '||who||' '||action);
   k:=case when action='get_map_pins' then 'pins' else 'rows' end;
   perform pg_temp.at_assert(r->>'tierMonth'=m and jsonb_array_length(r->k)>0,'nonempty map fixture and month');
   perform pg_temp.at_assert(not exists(select 1 from jsonb_array_elements(r->k) a join at_fixture fx on fx.id=(a->>'customerId')::uuid
    where not (a ? 'tier') or a->>'tier' is distinct from fx.tier),'map point/list tiers');
  end loop;
 end loop;
 raise notice 'PASS map points, PIN/unplaced lists and customer sheets: tiers and byte-identical legacy fields';

 foreach role_name in array array['anon','authenticated','service_role'] loop
  perform pg_temp.at_assert(not has_function_privilege(role_name,'private.stockflow_customer_tier(uuid)','execute'),'private helper ACL '||role_name);
 end loop;
 perform pg_temp.at_assert(not exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='private.stockflow_customer_tier(uuid)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'),'no PUBLIC helper execute');
 foreach role_name in array array['anon','authenticated'] loop
  perform pg_temp.at_assert(not has_function_privilege(role_name,'public.stockflow_accounts_gateway(text,text,text,jsonb)','execute')
   and not has_function_privilege(role_name,'public.stockflow_customer_map_gateway(text,text,text,jsonb)','execute'),'gateway ACL '||role_name);
 end loop;
 perform pg_temp.at_assert(has_function_privilege('service_role','public.stockflow_accounts_gateway(text,text,text,jsonb)','execute')
  and has_function_privilege('service_role','public.stockflow_customer_map_gateway(text,text,text,jsonb)','execute')
  and not has_function_privilege('service_role','public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb)','execute'),'existing service gateway ACLs');
 begin
  perform public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-warehouse@test.local','get_accounts','{"tier":"diamond"}');
  raise exception 'Warehouse unexpectedly allowed';
 exception when sqlstate '42501' then null;end;
 raise notice 'PASS tier validation and ACLs';

 delete from private.stockflow_lab_tier_snapshots;
 r:=public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-operations@test.local','get_accounts','{"search":"Account tiers fixture"}');
 perform pg_temp.at_assert(r->'tierMonth'='null'::jsonb and not exists(select 1 from jsonb_array_elements(r->'accounts') a
  where a->'tier' is distinct from 'null'::jsonb),'no snapshots: null month and tiers');
 r:=public.stockflow_accounts_gateway('account-tiers-test-key','account-tiers-operations@test.local','get_accounts','{"search":"Account tiers fixture","tier":"untiered"}');
 perform pg_temp.at_assert(r#>>'{page,total}'='0' and r->'accounts'='[]'::jsonb,'unlinked is not untiered');
 orders:=public.stockflow_customer_tier_gateway('account-tiers-test-key','account-tiers-operations@test.local','get_customer_tiers',
  jsonb_build_object('orderIds',(select jsonb_agg(order_id) from at_fixture where order_id is not null)));
 perform pg_temp.at_assert(orders='{"month":null,"tiers":{}}'::jsonb and private.stockflow_customer_tier(pg_temp.at_id(1)) is null,'empty snapshot order parity');
 raise notice 'PASS empty snapshots; account tiers complete';
end $checks$;
rollback;
