begin;
-- Instrument upgrade watch: due dates, windows, signals, permissions, no money.
-- Fixture prefix e7a10000 is distinct from other test fixtures.

insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('instrument-watch-test-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status) values
 ('iw-manager@test.local','management',array['management'],'active'),
 ('iw-admin@test.local','administrator',array['administrator'],'active'),
 ('iw-sales@test.local','sales',array['sales'],'active'),
 ('iw-sales2@test.local','sales',array['sales'],'active'),
 ('iw-operations@test.local','operations',array['operations'],'active'),
 ('iw-billing@test.local','billing',array['billing'],'active'),
 ('iw-warehouse@test.local','warehouse',array['warehouse'],'active');

create function pg_temp.iw_customer(n int) returns uuid language sql immutable as $$
 select ('e7a10000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;

create function pg_temp.iw(p_actor text,p_action text,p_payload jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
 v:=public.stockflow_instrument_watch_gateway('instrument-watch-test-key',p_actor||'@test.local',p_action,p_payload);
 if v::text ~* '(paise|wallet|price|margin|amount|rupee|revenue)' then
  raise exception 'IW money key in % response: %',p_action,v;
 end if;
 return v;
end$$;

create function pg_temp.iw_err(p_actor text,p_action text,p_payload jsonb,p_expected text,
 p_key text default 'instrument-watch-test-key') returns void language plpgsql as $$
begin
 begin
  perform public.stockflow_instrument_watch_gateway(p_key,p_actor||'@test.local',p_action,p_payload);
 exception when others then
  if sqlstate=p_expected then return;end if;
  raise exception 'IW expected % for % % as %, got % %',p_expected,p_action,p_payload,p_actor,sqlstate,sqlerrm;
 end;
 raise exception 'IW expected % for % % as %, got success',p_expected,p_action,p_payload,p_actor;
end$$;

create function pg_temp.iw_sale(p_customer int,p_on date,p_item text,p_qty numeric) returns void language plpgsql as $$
declare v_voucher uuid;
begin
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('iw-co','iw-v-'||extensions.gen_random_uuid(),1,p_on,'iw-src-'||p_customer,'sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1',p_item,p_qty,'pack',100,jsonb_build_object('label',p_item));
end$$;

-- Fixtures: customers, assignments, products.
do $fixtures$
declare v_t1 uuid; v_t2 uuid; v_i int;
begin
 for v_i in 1..30 loop
  insert into private.stockflow_customers(id,name,city,tally_key,created_by_email)
  values(pg_temp.iw_customer(v_i),'IW Lab '||lpad(v_i::text,2,'0'),case when v_i%2=0 then 'IW Town' end,'iw-lab-'||v_i,'fixture');
  insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
  values('iw-co','iw-src-'||v_i,pg_temp.iw_customer(v_i),'fixture');
 end loop;
 insert into private.stockflow_territories(name,created_by) values('IW Territory One','fixture') returning id into v_t1;
 insert into private.stockflow_territories(name,created_by) values('IW Territory Two','fixture') returning id into v_t2;
 insert into private.stockflow_customer_assignments(customer_id,owner_email,territory_id,effective_from,version,created_by) values
  (pg_temp.iw_customer(1),'iw-sales@test.local',v_t1,current_date,1,'fixture'),
  (pg_temp.iw_customer(2),'iw-sales2@test.local',v_t1,current_date,1,'fixture'),
  (pg_temp.iw_customer(3),'iw-sales2@test.local',v_t2,current_date,1,'fixture'),
  (pg_temp.iw_customer(15),'iw-sales@test.local',v_t1,current_date,1,'fixture');
 insert into private.stockflow_products(tally_item_key,name,item_group,base_unit) values
  ('IW-HAEM','IW CBC Diluent','Sysmex','Nos'),
  ('IW-MICRO','IW Chrome Plate','Tulip Microexpress','Nos'),
  ('IW-UNMAPPED','IW Glove Box','Primary','Nos'),
  ('IW-TSH','IW TSH kit','Primary','Nos'),
  ('IW-PCR','IW RT-PCR mix','Primary','Nos'),
  ('IW-AGAR','IW MacConkey agar','Primary','Nos'),
  ('IW-AMBIG','IW TSH agar','Primary','Nos'),
  ('IW-T300','IW T300 cap','Primary','Nos'),
  ('IW-VIDAS','VIDAS Ferritin','BioMerieux','Nos'),
  ('IW-VITEK','Vitek 2 GN card','BioMerieux','Nos'),
  ('IW-BIOOTHER','IW Spare part','BioMerieux','Nos'),
  ('IW-DIASYS','IW TSH CLIA','Diasys Diagnostic India Pvt Ltd','Nos'),
  ('IW-NIHON','IW Lyse','Nihon Kohden (I) Pvt. Ltd.','Nos'),
  ('IW-DENGUE','Dengue Day1 30 Test','Primary','Nos'),
  ('IW-WARMER','Card Warmer CW 2400','Primary','Nos'),
  ('IW-READER','CR-6800 Matrix Card Reader','Primary','Nos');
end$fixtures$;

-- A. Item areas: brand group first, then single-area name rules; everything else unmapped.
do $areas$
declare v_actual jsonb; v_expected jsonb;
begin
 perform private.stockflow_item_area_seed();
 select jsonb_object_agg(p.tally_item_key,coalesce(a.area,'-')||'/'||coalesce(a.source,'-')) into v_actual
 from private.stockflow_products p left join private.stockflow_item_areas a on a.tally_item_key=p.tally_item_key
 where p.tally_item_key like 'IW-%';
 v_expected:=jsonb_build_object('IW-HAEM','haematology/brand_group','IW-MICRO','microbiology/brand_group',
  'IW-UNMAPPED','-/-','IW-TSH','immunoassay/name_rule','IW-PCR','molecular/name_rule','IW-AGAR','microbiology/name_rule',
  'IW-AMBIG','-/-','IW-T300','-/-','IW-VIDAS','immunoassay/brand_group','IW-VITEK','microbiology/brand_group',
  'IW-BIOOTHER','-/-','IW-DIASYS','biochemistry/brand_group','IW-NIHON','haematology/brand_group',
  -- Rapid serology cards map to immunoassay; card equipment stays unmapped.
  'IW-DENGUE','immunoassay/name_rule','IW-WARMER','-/-','IW-READER','-/-');
 if v_actual<>v_expected then raise exception 'IW-A seed mismatch: %',v_actual;end if;
 if private.stockflow_item_area_seed()<>0 then raise exception 'IW-A seed is not idempotent';end if;
 raise notice 'PASS IW-A: item area seed rules';
end$areas$;

-- B. Upgrade date precedence and step boundaries.
do $due$
declare v record;
begin
 select * into v from private.stockflow_instrument_due(date '2027-03-01',date '2027-06-01',2018,date '2026-12-01');
 if v.due_on<>date '2027-03-01' or v.due_source<>'planned' then raise exception 'IW-B planned precedence %',v;end if;
 select * into v from private.stockflow_instrument_due(null,date '2027-06-01',2018,date '2026-12-01');
 if v.due_on<>date '2027-06-01' or v.due_source<>'contract' then raise exception 'IW-B contract precedence %',v;end if;
 select * into v from private.stockflow_instrument_due(null,null,2018,date '2026-12-01');
 if v.due_on<>date '2024-07-01' or v.due_source<>'age' then raise exception 'IW-B age rule %',v;end if;
 select * into v from private.stockflow_instrument_due(null,null,null,date '2026-12-01');
 if v.due_on<>date '2026-12-31' or v.due_source<>'ask' then raise exception 'IW-B ask rule %',v;end if;
 if private.stockflow_instrument_expected_step(366)<>'none' or private.stockflow_instrument_expected_step(365)<>'met_decision_maker'
  or private.stockflow_instrument_expected_step(271)<>'met_decision_maker' or private.stockflow_instrument_expected_step(270)<>'demo_done'
  or private.stockflow_instrument_expected_step(181)<>'demo_done' or private.stockflow_instrument_expected_step(180)<>'quote_sent'
  or private.stockflow_instrument_expected_step(151)<>'quote_sent' or private.stockflow_instrument_expected_step(150)<>'registered'
  or private.stockflow_instrument_expected_step(-10)<>'registered' then
  raise exception 'IW-B expected step boundaries';
 end if;
 raise notice 'PASS IW-B: due precedence and expected-step boundaries';
end$due$;

do $state$
declare t date:=date '2026-12-11'; r record;
begin
 select * into r from private.stockflow_instrument_window_state('active','none',t+365,'planned',t);
 if not r.window_open or r.expected_step<>'met_decision_maker' or not r.overdue then raise exception 'IW-B2 365 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','none',t+366,'planned',t);
 if r.window_open or r.overdue then raise exception 'IW-B2 366 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','met_decision_maker',t+270,'contract',t);
 if r.expected_step<>'demo_done' or not r.overdue then raise exception 'IW-B2 270 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','met_decision_maker',t+271,'contract',t);
 if r.overdue then raise exception 'IW-B2 271 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','demo_done',t+180,'age',t);
 if r.expected_step<>'quote_sent' or not r.overdue then raise exception 'IW-B2 180 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','demo_done',t+181,'age',t);
 if r.overdue then raise exception 'IW-B2 181 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','quote_sent',t+150,'age',t);
 if r.expected_step<>'registered' or not r.overdue then raise exception 'IW-B2 150 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','quote_sent',t+151,'age',t);
 if r.overdue then raise exception 'IW-B2 151 days %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','registered',t+10,'age',t);
 if r.overdue then raise exception 'IW-B2 registered %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','won',t+10,'age',t);
 if r.window_open or r.overdue then raise exception 'IW-B2 won closes %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','lost',t-10,'age',t);
 if r.window_open or r.overdue then raise exception 'IW-B2 lost closes %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','none',t+30,'ask',t);
 if not r.window_open or r.overdue or r.expected_step is not null then raise exception 'IW-B2 ask %',r;end if;
 select * into r from private.stockflow_instrument_window_state('active','none',t-1,'ask',t);
 if not r.overdue then raise exception 'IW-B2 ask overdue %',r;end if;
 select * into r from private.stockflow_instrument_window_state('replaced','none',t+10,'age',t);
 if r.window_open then raise exception 'IW-B2 replaced %',r;end if;
 raise notice 'PASS IW-B2: window open, overdue at 365/270/180/150, won and lost close';
end$state$;

-- C. Instruments through the gateway: windows, versions, events, permissions.
do $instruments$
declare
 v_today date:=(now() at time zone 'Asia/Kolkata')::date;
 v jsonb; v_a uuid; v_b uuid; v_c uuid; v_d uuid; v_e uuid; v_ask uuid; v_other uuid; v_unassigned uuid;
 v_rows jsonb; v_ids text[]; v_version int; v_count int;
begin
 -- Sales creates on its own customer (owner) and on a same-territory customer.
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','immunoassay',
  'brand','Competitor A','model','X1','ownership','owned','source','seen','plannedOn',v_today+365));
 v_a:=(v->'instrument'->>'id')::uuid;
 if v->'instrument'->>'dueSource'<>'planned' or (v->'instrument'->>'daysLeft')::int<>365 or (v->'instrument'->>'version')::int<>1 then
  raise exception 'IW-C create %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(2),'area','haematology',
  'brand','Competitor B','source','lab_said','contractEndsOn',v_today+366));
 v_b:=(v->'instrument'->>'id')::uuid;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','microbiology',
  'brand','Competitor C','source','our_view','installedYear',extract(year from v_today)::int-6,'installedApprox',true));
 v_c:=(v->'instrument'->>'id')::uuid;
 if v->'instrument'->>'dueSource'<>'age' then raise exception 'IW-C age source %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular',
  'brand','Competitor D','source','seen','plannedOn',v_today+100));
 v_d:=(v->'instrument'->>'id')::uuid;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','biochemistry',
  'brand','Competitor E','source','seen','plannedOn',v_today+50));
 v_e:=(v->'instrument'->>'id')::uuid;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(2),'area','biochemistry',
  'brand','Unknown Age','source','seen'));
 v_ask:=(v->'instrument'->>'id')::uuid;
 if v->'instrument'->>'dueSource'<>'ask' or (v->'instrument'->>'dueOn')::date<>v_today+30 then raise exception 'IW-C ask %',v;end if;
 -- Management creates on another territory and on an unassigned customer.
 v:=pg_temp.iw('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(3),'area','immunoassay',
  'brand','Other Territory','source','seen','plannedOn',v_today+20));
 v_other:=(v->'instrument'->>'id')::uuid;
 v:=pg_temp.iw('iw-admin','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(4),'area','immunoassay',
  'brand','Unassigned Lab','source','seen','plannedOn',v_today+20));
 v_unassigned:=(v->'instrument'->>'id')::uuid;

 -- Steps: D won and E lost close their windows; A stays at none (overdue).
 v:=pg_temp.iw('iw-sales','instrument_set_step',jsonb_build_object('id',v_d,'version',1,'step','won'));
 if v->'instrument'->>'step'<>'won' or (v->'instrument'->>'version')::int<>2 or (v->'instrument'->>'stepOn')::date<>v_today then
  raise exception 'IW-C set_step %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_set_step',jsonb_build_object('id',v_e,'version',1,'step','lost','stepOn',v_today-1));

 v:=pg_temp.iw('iw-manager','instrument_windows','{"page":1}');
 select array_agg(r->>'instrumentId' order by o) into v_ids from jsonb_array_elements(v->'rows') with ordinality x(r,o);
 if not (v_a::text=any(v_ids)) or not (v_c::text=any(v_ids)) or not (v_ask::text=any(v_ids)) or not (v_other::text=any(v_ids))
  or not (v_unassigned::text=any(v_ids)) then raise exception 'IW-C manager windows missing rows %',v;end if;
 if v_b::text=any(v_ids) or v_d::text=any(v_ids) or v_e::text=any(v_ids) then raise exception 'IW-C closed or far windows listed %',v;end if;
 -- Overdue rows come first.
 if exists(select 1 from jsonb_array_elements(v->'rows') with ordinality x(r,o)
  where not (r->>'overdue')::boolean and exists(select 1 from jsonb_array_elements(v->'rows') with ordinality y(r2,o2)
   where o2>o and (r2->>'overdue')::boolean)) then raise exception 'IW-C overdue rows not first %',v;end if;
 select r into v_rows from jsonb_array_elements(v->'rows') r where r->>'instrumentId'=v_a::text;
 if v_rows->>'expectedStep'<>'met_decision_maker' or not (v_rows->>'overdue')::boolean or v_rows->>'customerName'<>'IW Lab 01'
  or v_rows->>'dueSource'<>'planned' then raise exception 'IW-C row A %',v_rows;end if;
 if (v->>'total')::int<>5 or (v->>'pageSize')::int<>20 then raise exception 'IW-C total %',v->>'total';end if;

 -- Owner, 11 Dec 2026: Sales sees all labs, as Accounts.
 -- Sales sees and edits labs in another territory and labs with no assignment.
 v:=pg_temp.iw('iw-sales','instrument_windows','{"page":1}');
 if (v->>'total')::int<>5 then raise exception 'IW-C sales sees all labs %',v;end if;
 v:=pg_temp.iw('iw-sales2','instrument_windows','{"page":1}');
 if (v->>'total')::int<>5 then raise exception 'IW-C sales2 sees all labs %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_lab',jsonb_build_object('customerId',pg_temp.iw_customer(3)));
 if jsonb_array_length(v->'instruments')<>1 then raise exception 'IW-C sales lab other territory %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_lab',jsonb_build_object('customerId',pg_temp.iw_customer(4)));
 if jsonb_array_length(v->'instruments')<>1 then raise exception 'IW-C sales lab unassigned %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('id',v_other,'version',1,'customerId',pg_temp.iw_customer(3),
  'area','immunoassay','brand','Other Territory','model','Y','source','seen','plannedOn',v_today+20));
 if (v->'instrument'->>'version')::int<>2 then raise exception 'IW-C sales edits other territory %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_set_step',jsonb_build_object('id',v_unassigned,'version',1,'step','met_decision_maker'));
 if (v->'instrument'->>'version')::int<>2 then raise exception 'IW-C sales steps unassigned lab %',v;end if;
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(5),'area','molecular',
  'brand','No Assignment','source','seen'));
 if (v->'instrument'->>'customerId')::uuid<>pg_temp.iw_customer(5) then raise exception 'IW-C sales creates on unassigned lab %',v;end if;
 -- Old unprefixed action names are rejected (actions are unique across gateways).
 perform pg_temp.iw_err('iw-manager','windows','{"page":1}','22023');
 perform pg_temp.iw_err('iw-sales','instrument_item_areas','{"page":1}','42501');
 perform pg_temp.iw_err('iw-sales','instrument_set_item_area','{"tallyItemKey":"IW-UNMAPPED","area":"molecular"}','42501');
 foreach v_version in array array[1,2,3] loop
  perform pg_temp.iw_err((array['iw-operations','iw-billing','iw-warehouse'])[v_version],'instrument_windows','{"page":1}','42501');
  perform pg_temp.iw_err((array['iw-operations','iw-billing','iw-warehouse'])[v_version],'instrument_lab',jsonb_build_object('customerId',pg_temp.iw_customer(1)),'42501');
  perform pg_temp.iw_err((array['iw-operations','iw-billing','iw-warehouse'])[v_version],'instrument_signals','{"page":1}','42501');
 end loop;
 perform pg_temp.iw_err('iw-manager','instrument_windows','{"page":1}','42501','wrong-key');
 perform pg_temp.iw_err('iw-nobody','instrument_windows','{"page":1}','42501');
 v:=pg_temp.iw('iw-sales','instrument_lab',jsonb_build_object('customerId',pg_temp.iw_customer(1)));
 if jsonb_array_length(v->'instruments')<>4 or v->'customer'->>'name'<>'IW Lab 01' then raise exception 'IW-C lab read %',v;end if;

 -- Version conflict and update.
 perform pg_temp.iw_err('iw-sales','instrument_save',jsonb_build_object('id',v_a,'version',9,'customerId',pg_temp.iw_customer(1),
  'area','immunoassay','brand','Competitor A','source','seen'),'40001');
 perform pg_temp.iw_err('iw-sales','instrument_set_step',jsonb_build_object('id',v_d,'version',1,'step','lost'),'40001');
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('id',v_a,'version',1,'customerId',pg_temp.iw_customer(1),
  'area','immunoassay','brand','Competitor A','model','X2','source','seen','plannedOn',v_today+365,'plannedNote','Planning to buy'));
 if (v->'instrument'->>'version')::int<>2 or v->'instrument'->>'model'<>'X2' then raise exception 'IW-C update %',v;end if;
 perform pg_temp.iw_err('iw-sales','instrument_save',jsonb_build_object('id',v_a,'version',2,'customerId',pg_temp.iw_customer(2),
  'area','immunoassay','brand','Competitor A','source','seen'),'22023');
 v:=pg_temp.iw('iw-sales','instrument_set_step',jsonb_build_object('id',v_a,'version',2,'step','met_decision_maker'));
 if (v->'instrument'->>'overdue')::boolean then raise exception 'IW-C step clears overdue %',v;end if;

 -- Events: created, updated, step_set; immutable and undeletable.
 select count(*) into v_count from private.stockflow_lab_instrument_events where instrument_id=v_a;
 if v_count<>3 or exists(select 1 from private.stockflow_lab_instrument_events where instrument_id=v_a and actor<>'iw-sales@test.local') then
  raise exception 'IW-C event count %',v_count;end if;
 if (select string_agg(action,',' order by action) from private.stockflow_lab_instrument_events where instrument_id=v_a)
  is distinct from 'created,step_set,updated' then raise exception 'IW-C event actions';end if;
 begin
  update private.stockflow_lab_instrument_events set actor='x' where instrument_id=v_a;
  raise exception 'IW-C event update allowed';
 exception when sqlstate '55000' then null;
 end;
 begin
  delete from private.stockflow_lab_instrument_events where instrument_id=v_a;
  raise exception 'IW-C event delete allowed';
 exception when sqlstate '42501' then null;
 end;
 begin
  delete from private.stockflow_lab_instruments where id=v_a;
  raise exception 'IW-C instrument delete allowed';
 exception when sqlstate '42501' then null;
 end;

 -- Payload validation.
 perform pg_temp.iw_err('iw-manager','instrument_windows','{"page":0}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_windows','{"page":"1"}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_windows','{"page":1.5}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_windows','{"page":1,"extra":true}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_windows','[]','22023');
 perform pg_temp.iw_err('iw-manager','nope','{}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_lab','{"customerId":"not-a-uuid"}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_lab','{"customerId":"e7a10000-0000-4000-8000-999999999999"}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','cardiology','brand','X','source','seen'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand',repeat('x',81),'source','seen'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','','source','seen'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','guess'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','installedYear',1989),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','installedYear',extract(year from v_today)::int+2),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','plannedOn','2027-02-30'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','plannedNote',repeat('x',301)),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','version',1),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(1),'area','molecular','brand','X','source','seen','installedApprox','yes'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_set_step',jsonb_build_object('id',v_c,'version',1,'step','done'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_set_step',jsonb_build_object('id',v_c,'version',1,'step','demo_done','stepOn',v_today+1),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_set_item_area','{"tallyItemKey":"IW-NOPE","area":"molecular"}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_set_item_area','{"tallyItemKey":"IW-UNMAPPED"}','22023');
 raise notice 'PASS IW-C: instruments, windows order, versions, events, permissions and validation';
end$instruments$;

-- D. Signals from crafted Tally sales.
do $signals$
declare
 v_today date:=(now() at time zone 'Asia/Kolkata')::date;
 v_m0 date:=date_trunc('month',(now() at time zone 'Asia/Kolkata'))::date;
 v_month date; v_i int; v jsonb; v_actual text; v_expected text; v_scan jsonb; v_scan2 jsonb; v_open int;
 v_signal private.stockflow_instrument_signals%rowtype; v_instrument uuid;
begin
 -- 10: first sale exactly 45 days ago -> new_lab. 11: 46 days ago -> none. Both unmapped items.
 perform pg_temp.iw_sale(10,v_today-45,'IW-UNMAPPED',1);
 perform pg_temp.iw_sale(11,v_today-46,'IW-UNMAPPED',1);
 -- Six complete months before the last two: months m-8..m-3; last two: m-2, m-1 (15th of each).
 for v_i in 3..8 loop
  v_month:=(v_m0-make_interval(months=>v_i))::date+14;
  perform pg_temp.iw_sale(12,v_month,'IW-HAEM',5);   -- jump exactly 1.4x
  perform pg_temp.iw_sale(13,v_month,'IW-HAEM',5);   -- just under 1.4x
  perform pg_temp.iw_sale(14,v_month,'IW-HAEM',2);   -- under the floor of 3
  perform pg_temp.iw_sale(15,v_month,'IW-HAEM',2);   -- exactly the floor
  perform pg_temp.iw_sale(22,v_month,'IW-UNMAPPED',5); -- unmapped: never fires
  perform pg_temp.iw_sale(25,v_month,'IW-DENGUE',2);   -- rapid card: jump fires
 end loop;
 perform pg_temp.iw_sale(12,(v_m0-interval '2 months')::date+14,'IW-HAEM',7);
 perform pg_temp.iw_sale(12,(v_m0-interval '1 month')::date+14,'IW-HAEM',7);
 perform pg_temp.iw_sale(13,(v_m0-interval '2 months')::date+14,'IW-HAEM',7);
 perform pg_temp.iw_sale(13,(v_m0-interval '1 month')::date+14,'IW-HAEM',6.98);
 perform pg_temp.iw_sale(14,(v_m0-interval '2 months')::date+14,'IW-HAEM',3);
 perform pg_temp.iw_sale(14,(v_m0-interval '1 month')::date+14,'IW-HAEM',2.98);
 perform pg_temp.iw_sale(15,(v_m0-interval '2 months')::date+14,'IW-HAEM',3);
 perform pg_temp.iw_sale(15,(v_m0-interval '1 month')::date+14,'IW-HAEM',3);
 perform pg_temp.iw_sale(22,(v_m0-interval '2 months')::date+14,'IW-UNMAPPED',20);
 perform pg_temp.iw_sale(25,(v_m0-interval '2 months')::date+14,'IW-DENGUE',4);
 perform pg_temp.iw_sale(25,(v_m0-interval '1 month')::date+14,'IW-DENGUE',4);
 perform pg_temp.iw_sale(22,(v_m0-interval '1 month')::date+14,'IW-UNMAPPED',20);
 perform pg_temp.iw_sale(23,(v_m0-interval '8 months')::date+14,'IW-UNMAPPED',5);
 perform pg_temp.iw_sale(23,(v_m0-interval '7 months')::date+14,'IW-UNMAPPED',5);
 perform pg_temp.iw_sale(23,(v_m0-interval '6 months')::date+14,'IW-UNMAPPED',5);
 -- Drop: 16 bought in 3 of 6 months -> fires; 17 only 2 months -> none;
 -- 18 also bought 60 days ago -> none; 19 last bought 61 days ago -> fires.
 for v_i in 6..8 loop
  v_month:=(v_m0-make_interval(months=>v_i))::date+14;
  perform pg_temp.iw_sale(16,v_month,'IW-VIDAS',2);
  perform pg_temp.iw_sale(18,v_month,'IW-VIDAS',2);
  perform pg_temp.iw_sale(19,v_month,'IW-VIDAS',2);
  if v_i<8 then perform pg_temp.iw_sale(17,v_month,'IW-VIDAS',2);end if;
 end loop;
 perform pg_temp.iw_sale(18,v_today-60,'IW-VIDAS',1);
 perform pg_temp.iw_sale(19,v_today-61,'IW-VIDAS',1);
 -- New category: 20 bought haematology 10 months back, microbiology now -> fires for microbiology.
 -- 21 bought microbiology 14 months back (first month of the 12) -> none.
 perform pg_temp.iw_sale(20,(v_m0-interval '10 months')::date+14,'IW-HAEM',1);
 perform pg_temp.iw_sale(20,(v_m0-interval '1 month')::date+14,'IW-MICRO',1);
 perform pg_temp.iw_sale(21,(v_m0-interval '14 months')::date+14,'IW-MICRO',1);
 perform pg_temp.iw_sale(21,(v_m0-interval '1 month')::date+14,'IW-MICRO',1);
 -- Cancelled and superseded vouchers never count.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('iw-co','iw-cancelled',1,v_today-3,'iw-src-24','sale',true,'{}');

 v_scan:=private.stockflow_instrument_signal_scan();
 select string_agg(right(customer_id::text,2)||':'||kind||':'||coalesce(tally_item_key,area,''),',' order by right(customer_id::text,2),kind)
 into v_actual from private.stockflow_instrument_signals where customer_id::text like 'e7a10000-%' and status='open';
 v_expected:='10:new_lab:,12:jump:IW-HAEM,15:jump:IW-HAEM,16:drop:IW-VIDAS,19:drop:IW-VIDAS,20:new_category:microbiology,25:jump:IW-DENGUE';
 if v_actual is distinct from v_expected then raise exception 'IW-D signals % (scan %)',v_actual,v_scan;end if;
 select * into v_signal from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(12) and kind='jump';
 if v_signal.detail->'before'<>'[5,5,5,5,5,5]'::jsonb or v_signal.detail->'after'<>'[7,7]'::jsonb
  or v_signal.detail->>'label'<>'IW CBC Diluent' or v_signal.area<>'haematology' then
  raise exception 'IW-D jump detail %',v_signal.detail;end if;

 -- Idempotent: a second scan adds nothing.
 select count(*) into v_open from private.stockflow_instrument_signals where status='open';
 v_scan2:=private.stockflow_instrument_signal_scan();
 if (v_scan2->>'newLab')::int+(v_scan2->>'jump')::int+(v_scan2->>'drop')::int+(v_scan2->>'newCategory')::int<>0
  or (select count(*) from private.stockflow_instrument_signals where status='open')<>v_open then
  raise exception 'IW-D scan not idempotent %',v_scan2;end if;
 begin
  insert into private.stockflow_instrument_signals(customer_id,kind,area,tally_item_key,detected_on)
  values(pg_temp.iw_customer(12),'jump','haematology','IW-HAEM',v_today);
  raise exception 'IW-D duplicate open signal allowed';
 exception when unique_violation then null;
 end;

 -- Gateway reads: management and Sales both see every lab's signals.
 v:=pg_temp.iw('iw-manager','instrument_signals','{"page":1}');
 if (v->>'total')::int<6 then raise exception 'IW-D manager signals %',v;end if;
 if (pg_temp.iw('iw-sales','instrument_signals','{"page":1}')->>'total') is distinct from v->>'total' then
  raise exception 'IW-D sales signals differ from management';end if;
 v:=pg_temp.iw('iw-manager','instrument_windows','{"page":1}');
 if (v->>'openSignals')::int<6 then raise exception 'IW-D openSignals %',v;end if;
 v:=pg_temp.iw('iw-manager','instrument_lab',jsonb_build_object('customerId',pg_temp.iw_customer(12)));
 if jsonb_array_length(v->'signals')<>1 then raise exception 'IW-D lab signals %',v;end if;

 -- Resolve: rules for dismissed and converted.
 select * into v_signal from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(12) and kind='jump' and status='open';
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','dismissed'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','dismissed','note','no'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','converted'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','closed','note','abc'),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','converted',
  'instrumentId',(select id from private.stockflow_lab_instruments where customer_id=pg_temp.iw_customer(1) limit 1)),'22023');
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',2,'status','dismissed','note','Moved supplier'),'40001');
 v:=pg_temp.iw('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','dismissed','note','Moved supplier'));
 if v->'signal'->>'status'<>'dismissed' or (v->'signal'->>'version')::int<>2 then raise exception 'IW-D dismiss %',v;end if;
 perform pg_temp.iw_err('iw-manager','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',2,'status','dismissed','note','Again'),'40001');
 -- Dismissed within 90 days is not reopened; after 90 days it is.
 perform private.stockflow_instrument_signal_scan();
 if exists(select 1 from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(12) and kind='jump' and status='open') then
  raise exception 'IW-D dismissed signal reopened within 90 days';end if;
 update private.stockflow_instrument_signals set resolved_at=now()-interval '91 days' where id=v_signal.id;
 perform private.stockflow_instrument_signal_scan();
 if not exists(select 1 from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(12) and kind='jump' and status='open') then
  raise exception 'IW-D dismissed signal not reopened after 90 days';end if;

 -- Sales converts the signal of customer 15 into an instrument of that lab.
 v:=pg_temp.iw('iw-sales','instrument_save',jsonb_build_object('customerId',pg_temp.iw_customer(15),'area','haematology',
  'brand','Workload Analyser','source','lab_said'));
 v_instrument:=(v->'instrument'->>'id')::uuid;
 select * into v_signal from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(15) and status='open';
 v:=pg_temp.iw('iw-sales','instrument_resolve_signal',jsonb_build_object('id',v_signal.id,'version',1,'status','converted','instrumentId',v_instrument));
 if v->'signal'->>'status'<>'converted' or (v->'signal'->>'instrumentId')::uuid<>v_instrument then raise exception 'IW-D convert %',v;end if;
 perform private.stockflow_instrument_signal_scan();
 if exists(select 1 from private.stockflow_instrument_signals where customer_id=pg_temp.iw_customer(15) and status='open') then
  raise exception 'IW-D converted signal reopened within 90 days';end if;
 begin
  delete from private.stockflow_instrument_signals where id=v_signal.id;
  raise exception 'IW-D signal delete allowed';
 exception when sqlstate '42501' then null;
 end;
 raise notice 'PASS IW-D: signal kinds, thresholds, unmapped, dedup, 90-day suppression, idempotent scan';
end$signals$;

-- E. Management item areas.
do $item_areas$
declare v jsonb;
begin
 v:=pg_temp.iw('iw-manager','instrument_item_areas','{"page":1,"unmappedOnly":true}');
 if exists(select 1 from jsonb_array_elements(v->'rows') r where r->>'area' is not null) then raise exception 'IW-E unmapped filter %',v;end if;
 if not exists(select 1 from jsonb_array_elements(v->'rows') r where r->>'tallyItemKey'='IW-AMBIG')
  and (v->>'total')::int<=50 then raise exception 'IW-E unmapped item missing %',v;end if;
 v:=pg_temp.iw('iw-admin','instrument_set_item_area','{"tallyItemKey":"IW-UNMAPPED","area":"molecular"}');
 if (select area||'/'||source||'/'||updated_by from private.stockflow_item_areas where tally_item_key='IW-UNMAPPED')
  <>'molecular/manual/iw-admin@test.local' then raise exception 'IW-E set area';end if;
 v:=pg_temp.iw('iw-manager','instrument_set_item_area','{"tallyItemKey":"IW-HAEM","area":null}');
 if (select area is null and source='manual' from private.stockflow_item_areas where tally_item_key='IW-HAEM') is not true then
  raise exception 'IW-E clear area';end if;
 perform pg_temp.iw_err('iw-manager','instrument_set_item_area','{"tallyItemKey":"IW-HAEM","area":"cardiology"}','22023');
 perform pg_temp.iw_err('iw-manager','instrument_item_areas','{"page":1,"unmappedOnly":"yes"}','22023');
 raise notice 'PASS IW-E: management item area map';
end$item_areas$;

-- F. Grants: service_role only.
do $grants$
begin
 if has_function_privilege('authenticated','public.stockflow_instrument_watch_gateway(text,text,text,jsonb)','execute')
  or has_function_privilege('anon','public.stockflow_instrument_watch_gateway(text,text,text,jsonb)','execute')
  or not has_function_privilege('service_role','public.stockflow_instrument_watch_gateway(text,text,text,jsonb)','execute')
  or has_function_privilege('service_role','private.stockflow_instrument_signal_scan()','execute') then
  raise exception 'IW-F gateway grants';
 end if;
 raise notice 'PASS IW-F: grants';
end$grants$;
rollback;
