-- Disposable daily go-live fixtures; fixed noon IST on Wednesday.
begin;
set local statement_timeout='120s';
create function pg_temp.gld_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Go-live daily: %',label; end if; end $$;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('gld-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,roles,status) values
 ('gld-manager@test.local','management',array['management'],'active'),
 ('gld-sales@test.local','sales',array['sales'],'active'),
 ('gld-suspended@test.local','sales',array['sales'],'suspended');

do $test$
declare
 fixed_now timestamptz:='2026-12-16 06:30:00+00';
 before_read jsonb; report jsonb; weekly jsonb; person jsonb; row_record record;
 customer uuid; previous_customer uuid; linked_id uuid; archived_id uuid; role_name text;
begin
 before_read:=private.stockflow_go_live_daily_read(fixed_now);
 insert into private.stockflow_customers(name,created_by_email)
 values('Daily lab','gld-manager@test.local') returning id into customer;
 insert into private.stockflow_customers(name,created_by_email)
 values('Previous week lab','gld-manager@test.local') returning id into previous_customer;
 insert into private.stockflow_command_results(actor_email,action,idempotency_key,request_hash,result,completed_at) values
 ('gld-sales@test.local','test','gld-before-midnight','test','{}','2026-12-15 18:29:00+00'),
 ('gld-manager@test.local','test','gld-after-midnight','test','{}','2026-12-15 18:31:00+00'),
 ('gld-suspended@test.local','test','gld-suspended-command','test','{}','2026-12-16 01:00:00+00');
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key,created_at)
 values('Daily lab','gld-manager@test.local','gld-manager@test.local','gld-linked','2026-12-15 18:31:00+00') returning id into linked_id;
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key,created_at)
 values('Daily lab','gld-manager@test.local','gld-manager@test.local','gld-unlinked','2026-12-16 01:00:00+00');
 insert into private.stockflow_orders(customer_name,created_by_email,updated_by_email,idempotency_key,created_at,archived_at)
 values('Daily lab','gld-manager@test.local','gld-manager@test.local','gld-archived','2026-12-16 01:00:00+00',fixed_now) returning id into archived_id;
 insert into private.stockflow_order_tally_invoices(voucher_reference,order_id)
 values('gld-invoice-1',linked_id),('gld-invoice-2',linked_id),('gld-archived',archived_id);
 insert into private.stockflow_customer_visits(customer_id,visited_on,visited_by,outcome,request_id,created_at) values
 (customer,'2026-12-16','gld-manager@test.local','met','gld-visit-today',fixed_now),
 (customer,'2026-12-15','gld-sales@test.local','met','gld-visit-yesterday',fixed_now);
 insert into private.stockflow_lab_size_reports(customer_id,tests_per_day,basis,reported_by,reported_at) values
 (customer,10,'observed','gld-manager@test.local','2026-12-14 00:00:00+05:30'),
 (customer,20,'observed','gld-manager@test.local','2026-12-16 00:00:00+05:30'),
 (previous_customer,30,'lab_said','gld-manager@test.local','2026-12-13 23:59:00+05:30');
 report:=private.stockflow_go_live_daily_read(fixed_now);

 perform pg_temp.gld_assert((report#>>'{days,0,activePeople}')::int=(before_read#>>'{days,0,activePeople}')::int+2
  and (report#>>'{days,1,activePeople}')::int=(before_read#>>'{days,1,activePeople}')::int+1,'IST midnight separates actors');
 perform pg_temp.gld_assert(exists(select 1 from jsonb_array_elements(report->'people') p where p->>'email'='gld-manager@test.local' and p->>'actionsToday'='1')
  and exists(select 1 from jsonb_array_elements(report->'people') p where p->>'email'='gld-sales@test.local' and p->>'actionsToday'='0'),'midnight actions');
 raise notice 'PASS D1';

 perform pg_temp.gld_assert(jsonb_array_length(report->'days')=14 and report#>>'{days,0,day}'='2026-12-16','14 days starting today');
 -- Independent inclusive bounds, grouped actors, and IN invoice membership.
 for row_record in
  with bounds as (
   select date '2026-12-16'-n as d,
    (date '2026-12-16'-n)::timestamp at time zone 'Asia/Kolkata' as lo,
    ((date '2026-12-16'-n+1)::timestamp at time zone 'Asia/Kolkata')-interval '1 microsecond' as hi,
    n from generate_series(0,13) n
  )
  select b.*, report->'days'->b.n as actual,
   (select count(*) from (select c.actor_email from private.stockflow_command_results c where c.completed_at between b.lo and b.hi and c.actor_email is not null group by c.actor_email) actors) as active,
   (select count(*) from private.stockflow_orders o where o.created_at between b.lo and b.hi and o.archived_at is null) as entered,
   (select count(*) from private.stockflow_orders o where o.created_at between b.lo and b.hi and o.archived_at is null and o.id in (select i.order_id from private.stockflow_order_tally_invoices i)) as linked,
   (select count(*) from private.stockflow_customer_visits v where v.visited_on between b.d and b.d) as visits
  from bounds b order by b.n
 loop
  perform pg_temp.gld_assert(row_record.actual->>'day'=row_record.d::text
   and (row_record.actual->>'activePeople')::bigint=row_record.active
   and (row_record.actual->>'ordersEntered')::bigint=row_record.entered
   and (row_record.actual->>'ordersLinkedToTally')::bigint=row_record.linked
   and (row_record.actual->>'visitsLogged')::bigint=row_record.visits,'independent counts day '||row_record.n);
 end loop;
 raise notice 'PASS D2';

 perform pg_temp.gld_assert((report#>>'{days,0,ordersEntered}')::int=(before_read#>>'{days,0,ordersEntered}')::int+2
  and (report#>>'{days,0,ordersLinkedToTally}')::int=(before_read#>>'{days,0,ordersLinkedToTally}')::int+1,'unlinked, duplicate links and archived order');
 raise notice 'PASS D3';

 for person in select value from jsonb_array_elements(report->'people') loop
  perform pg_temp.gld_assert((person->>'actionsToday')::bigint=(select count(*) from private.stockflow_command_results c where c.actor_email=person->>'email' and (c.completed_at at time zone 'Asia/Kolkata')::date=date '2026-12-16')
   and (person->>'visitsToday')::bigint=(select count(*) from private.stockflow_customer_visits v where v.visited_by=person->>'email' and v.visited_on=date '2026-12-16'),'independent person counts');
 end loop;
 perform pg_temp.gld_assert(not exists(select 1 from jsonb_array_elements(report->'people') p where p->>'email'='gld-suspended@test.local'),'suspended absent');
 perform pg_temp.gld_assert(jsonb_array_length(report->'people')<=50,'people bounded');
 raise notice 'PASS D4';

 perform pg_temp.gld_assert((report#>>'{labsSized,total}')::int=(before_read#>>'{labsSized,total}')::int+2
  and (report#>>'{labsSized,thisWeek}')::int=(before_read#>>'{labsSized,thisWeek}')::int+1,'distinct labs and IST week boundary');
 raise notice 'PASS D5';

 perform pg_temp.gld_assert(public.stockflow_go_live_gateway('gld-key',' GLD-MANAGER@test.local ','get_go_live_daily','{}')=private.stockflow_go_live_daily_read(),'management read');
 begin
  perform public.stockflow_go_live_gateway('gld-key','gld-sales@test.local','get_go_live_daily','{}');
  raise exception 'Sales accepted';
 exception when sqlstate '42501' then perform pg_temp.gld_assert(sqlerrm='Go-live view is restricted','sales denied'); end;
 begin
  perform public.stockflow_go_live_gateway('wrong','gld-manager@test.local','get_go_live_daily','{}');
  raise exception 'Wrong key accepted';
 exception when sqlstate '42501' then perform pg_temp.gld_assert(sqlerrm='Unauthorized gateway','wrong key denied'); end;
 begin
  perform public.stockflow_go_live_gateway('gld-key','gld-manager@test.local','get_go_live_daily','{"x":1}');
  raise exception 'Payload accepted';
 exception when sqlstate '22023' then perform pg_temp.gld_assert(sqlerrm='Invalid go-live request','payload denied'); end;
 begin
  perform public.stockflow_go_live_gateway('gld-key','gld-manager@test.local','get_go_live','{}');
  raise exception 'Weekly action accepted';
 exception when sqlstate '22023' then perform pg_temp.gld_assert(sqlerrm='Invalid go-live request','weekly action denied'); end;
 foreach role_name in array array['anon','authenticated','service_role'] loop
  perform pg_temp.gld_assert(not has_function_privilege(role_name,'private.stockflow_go_live_daily_read(timestamptz)','EXECUTE'),'private read revoked');
 end loop;
 perform pg_temp.gld_assert(not has_function_privilege('anon','public.stockflow_go_live_gateway(text,text,text,jsonb)','EXECUTE')
  and not has_function_privilege('authenticated','public.stockflow_go_live_gateway(text,text,text,jsonb)','EXECUTE')
  and has_function_privilege('service_role','public.stockflow_go_live_gateway(text,text,text,jsonb)','EXECUTE'),'gateway grants');
 raise notice 'PASS D6';

 weekly:=private.stockflow_go_live_read(fixed_now);
 perform pg_temp.gld_assert(weekly ? 'weeks' and (select array_agg(k order by k) from jsonb_object_keys(weekly) k)=array['generatedAt','membersByRole','people','weeks'],'weekly exact original keys');
 raise notice 'PASS D7';
 raise notice 'PASS go live daily';
end $test$;
rollback;
