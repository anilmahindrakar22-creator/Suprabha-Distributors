begin;
-- Accounts "This week": latest-visit choice, 7-day boundary, overdue, inactive, role scope, no money.
-- Fixture prefix e7b20000 is distinct from other test fixtures.

insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('week-visits-test-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status) values
 ('wv-manager@test.local','management',array['management'],'active'),
 ('wv-admin@test.local','administrator',array['administrator'],'active'),
 ('wv-sales@test.local','sales',array['sales'],'active'),
 ('wv-sales2@test.local','sales',array['sales'],'active'),
 ('wv-operations@test.local','operations',array['operations'],'active'),
 ('wv-billing@test.local','billing',array['billing'],'active'),
 ('wv-warehouse@test.local','warehouse',array['warehouse'],'active');

create function pg_temp.wv_customer(n int) returns uuid language sql immutable as $$
 select ('e7b20000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;

create function pg_temp.wv(p_actor text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
 v:=public.stockflow_week_gateway('week-visits-test-key',p_actor||'@test.local','get_week_visits','{}'::jsonb);
 if v::text ~* '(paise|wallet|price|margin|amount|rupee|revenue|value)' then
  raise exception 'WV money key in response: %',v;
 end if;
 return v;
end$$;

-- Fixture-only customer ids, in response order.
create function pg_temp.wv_ids(p jsonb) returns int[] language sql as $$
 select coalesce(array_agg(substr(r->>'customerId',25)::int order by o),array[]::int[])
 from jsonb_array_elements(p->'rows') with ordinality e(r,o)
 where r->>'customerId' like 'e7b20000-%' $$;

create function pg_temp.wv_err(p_actor text,p_action text,p_payload jsonb,p_expected text,
 p_key text default 'week-visits-test-key') returns void language plpgsql as $$
begin
 begin
  perform public.stockflow_week_gateway(p_key,p_actor||'@test.local',p_action,p_payload);
 exception when others then
  if sqlstate=p_expected then return;end if;
  raise exception 'WV expected % for % % as %, got % %',p_expected,p_action,p_payload,p_actor,sqlstate,sqlerrm;
 end;
 raise exception 'WV expected % for % % as %, got success',p_expected,p_action,p_payload,p_actor;
end$$;

-- Fixtures. Today is the gateway's IST date.
do $fixtures$
declare v_t uuid; v_i int; d date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 for v_i in 1..8 loop
  insert into private.stockflow_customers(id,name,city,tally_key,created_by_email,active)
  values(pg_temp.wv_customer(v_i),'WV Lab '||v_i,'WV City '||v_i,'wv-lab-'||v_i,'fixture',v_i<>4);
 end loop;
 insert into private.stockflow_territories(name,created_by) values('WV Territory','fixture') returning id into v_t;
 insert into private.stockflow_customer_assignments(customer_id,owner_email,territory_id,effective_from,version,created_by) values
  (pg_temp.wv_customer(1),'wv-sales@test.local',v_t,d,1,'fixture'),
  (pg_temp.wv_customer(6),'wv-sales2@test.local',v_t,d,1,'fixture'),
  (pg_temp.wv_customer(8),'wv-sales2@test.local',v_t,d,1,'fixture');
 insert into private.stockflow_customer_locations(customer_id,precision,town,source,verified_by)
 values(pg_temp.wv_customer(8),'town','WV Pin Town','town','fixture');
 insert into private.stockflow_customer_visits(customer_id,visited_on,visited_by,outcome,next_visit_on,request_id,created_at) values
  -- 1: owned by sales, logged by someone else, due exactly today+7 (included).
  (pg_temp.wv_customer(1),d-10,'wv-other@test.local','met',d+7,'wv-1',now()),
  -- 2: due today+8 (excluded).
  (pg_temp.wv_customer(2),d-10,'wv-other@test.local','met',d+8,'wv-2',now()),
  -- 3: overdue, logged by sales, not owned (included).
  (pg_temp.wv_customer(3),d-20,'wv-sales@test.local','met',d-3,'wv-3',now()),
  -- 4: inactive customer, due tomorrow (excluded).
  (pg_temp.wv_customer(4),d-5,'wv-sales@test.local','met',d+1,'wv-4',now()),
  -- 5: two visits the same day; the later one is not due this week (excluded).
  (pg_temp.wv_customer(5),d-2,'wv-sales@test.local','met',d+2,'wv-5a',now()-interval '2 hours'),
  (pg_temp.wv_customer(5),d-2,'wv-sales@test.local','met',d+30,'wv-5b',now()-interval '1 hour'),
  -- 6: two visits the same day; the later one is due today+3 (included).
  (pg_temp.wv_customer(6),d-2,'wv-sales2@test.local','met',d+30,'wv-6a',now()-interval '2 hours'),
  (pg_temp.wv_customer(6),d-2,'wv-sales2@test.local','met',d+3,'wv-6b',now()-interval '1 hour'),
  -- 7: sales logged an older visit; the latest is someone else's (sales does not see it).
  (pg_temp.wv_customer(7),d-30,'wv-sales@test.local','met',d+1,'wv-7a',now()),
  (pg_temp.wv_customer(7),d-3,'wv-other@test.local','met',d+5,'wv-7b',now()),
  -- 8: location town overrides city.
  (pg_temp.wv_customer(8),d-4,'wv-sales2@test.local','met',d+4,'wv-8',now());
end$fixtures$;

-- A. Management: latest visit, boundary, overdue, inactive, order, fields.
do $management$
declare v jsonb; r jsonb; d date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 v:=pg_temp.wv('wv-manager');
 if (v->>'today')::date<>d then raise exception 'WV-A today %',v->>'today';end if;
 if pg_temp.wv_ids(v)<>array[3,6,8,7,1] then raise exception 'WV-A rows %',pg_temp.wv_ids(v);end if;
 if (v->>'total')::int<5 then raise exception 'WV-A total %',v->>'total';end if;
 select e into r from jsonb_array_elements(v->'rows') e where e->>'customerId'=pg_temp.wv_customer(6)::text;
 if r->>'nextVisitOn'<>(d+3)::text or r->>'lastVisitOn'<>(d-2)::text or r->>'visitedBy'<>'wv-sales2@test.local'
  or r->>'customerName'<>'WV Lab 6' or r->>'town'<>'WV City 6' then raise exception 'WV-A row 6 %',r;end if;
 select e into r from jsonb_array_elements(v->'rows') e where e->>'customerId'=pg_temp.wv_customer(8)::text;
 if r->>'town'<>'WV Pin Town' then raise exception 'WV-A town %',r;end if;
 select e into r from jsonb_array_elements(v->'rows') e where e->>'customerId'=pg_temp.wv_customer(3)::text;
 if r->>'nextVisitOn'<>(d-3)::text then raise exception 'WV-A overdue %',r;end if;
 if (select count(*) from jsonb_object_keys(r))<>6 then raise exception 'WV-A keys %',r;end if;
 if pg_temp.wv_ids(pg_temp.wv('wv-admin'))<>array[3,6,8,7,1] then raise exception 'WV-A admin';end if;
 raise notice 'PASS WV-A: management and administrator see all due labs';
end$management$;

-- B. Sales scope.
do $sales$
begin
 if pg_temp.wv_ids(pg_temp.wv('wv-sales'))<>array[3,1] then raise exception 'WV-B sales %',pg_temp.wv_ids(pg_temp.wv('wv-sales'));end if;
 if pg_temp.wv_ids(pg_temp.wv('wv-sales2'))<>array[6,8] then raise exception 'WV-B sales2 %',pg_temp.wv_ids(pg_temp.wv('wv-sales2'));end if;
 raise notice 'PASS WV-B: sales sees own logged and owned labs only';
end$sales$;

-- C. Denials and validation.
do $denied$
begin
 perform pg_temp.wv_err('wv-operations','get_week_visits','{}','42501');
 perform pg_temp.wv_err('wv-billing','get_week_visits','{}','42501');
 perform pg_temp.wv_err('wv-warehouse','get_week_visits','{}','42501');
 perform pg_temp.wv_err('wv-nobody','get_week_visits','{}','42501');
 perform pg_temp.wv_err('wv-manager','get_week_visits','{}','42501','wrong-key');
 perform pg_temp.wv_err('wv-manager','get_week_visits','{"page":1}','22023');
 perform pg_temp.wv_err('wv-sales','get_week_visits','[]','22023');
 perform pg_temp.wv_err('wv-manager','week_save','{}','22023');
 raise notice 'PASS WV-C: denials and payload validation';
end$denied$;

-- D. Grants: service_role only.
do $grants$
begin
 if has_function_privilege('authenticated','public.stockflow_week_gateway(text,text,text,jsonb)','execute')
  or has_function_privilege('anon','public.stockflow_week_gateway(text,text,text,jsonb)','execute')
  or not has_function_privilege('service_role','public.stockflow_week_gateway(text,text,text,jsonb)','execute') then
  raise exception 'WV-D gateway grants';
 end if;
 raise notice 'PASS WV-D: grants';
end$grants$;
rollback;
