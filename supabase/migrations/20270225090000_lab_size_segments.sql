begin;
-- Lab size by segment (owner forms, 12 Dec 2026). Design: docs/LAB-SIZE-BY-SEGMENT-DESIGN-20261212.md,
-- including its "Review refinements". Additive: the existing lab_mix / lab_size commands and reads keep
-- working; record_lab_profile writes one lab_mix report (areas, specials, panels, derived busiest) and one
-- lab_size report in the same transaction. Patches are exact-substring (count = 1) and fail closed.

-- 1. Special tests belong to a segment. Existing immunoassay tests move to IMMUNO; OTHER stays unassigned.
alter table private.stockflow_lab_tests
  add column area_code text references private.stockflow_lab_areas(code),
  add column added_by text,
  add column added_at timestamptz;
update private.stockflow_lab_tests set area_code='IMMUNO' where area_code is null and code<>'OTHER';
-- Company-wide names are unique within a segment, case-insensitively (add_lab_special_test maps a clash to PT409).
create unique index stockflow_lab_tests_area_name on private.stockflow_lab_tests(area_code,lower(btrim(name))) where area_code is not null;

-- 2. Starter list (the owner may edit it later). HBA1C is a single test and has none.
insert into private.stockflow_lab_tests(code,name,sort_order,area_code,added_by,added_at) values
 ('AMH','AMH',12,'IMMUNO','system',clock_timestamp()),
 ('TROPONIN','Troponin',13,'IMMUNO','system',clock_timestamp()),
 ('ESR','ESR',20,'HAEM','system',clock_timestamp()),
 ('PERIPHERAL_SMEAR','Peripheral smear',21,'HAEM','system',clock_timestamp()),
 ('RETIC','Reticulocyte count',22,'HAEM','system',clock_timestamp()),
 ('LIPID','Lipid profile',30,'BIOCHEM','system',clock_timestamp()),
 ('LFT','Liver function',31,'BIOCHEM','system',clock_timestamp()),
 ('KFT','Kidney function',32,'BIOCHEM','system',clock_timestamp()),
 ('ELECTROLYTES','Electrolytes',33,'BIOCHEM','system',clock_timestamp()),
 ('CRP','CRP',34,'BIOCHEM','system',clock_timestamp()),
 ('URINE_ROUTINE','Urine routine',50,'URINE','system',clock_timestamp()),
 ('URINE_MICROALB','Urine microalbumin',51,'URINE','system',clock_timestamp()),
 ('PT_INR','PT/INR',60,'COAG','system',clock_timestamp()),
 ('APTT','APTT',61,'COAG','system',clock_timestamp()),
 ('D_DIMER','D-dimer',62,'COAG','system',clock_timestamp()),
 ('FIBRINOGEN','Fibrinogen',63,'COAG','system',clock_timestamp()),
 ('DENGUE','Dengue',70,'RAPID','system',clock_timestamp()),
 ('MALARIA','Malaria',71,'RAPID','system',clock_timestamp()),
 ('TYPHOID','Typhoid',72,'RAPID','system',clock_timestamp()),
 ('HIV_HBSAG_HCV','HIV/HBsAg/HCV',73,'RAPID','system',clock_timestamp()),
 ('BLOOD_CULTURE','Blood culture',80,'CULTURE','system',clock_timestamp()),
 ('URINE_CULTURE','Urine culture',81,'CULTURE','system',clock_timestamp()),
 ('RT_PCR','RT-PCR',90,'MOLECULAR','system',clock_timestamp()),
 ('TB_NAAT','TB NAAT',91,'MOLECULAR','system',clock_timestamp())
on conflict do nothing;

-- 3. Per-report special tests (append-only, protected like the other report tables).
create table private.stockflow_lab_mix_report_specials (
 report_id uuid not null references private.stockflow_lab_mix_reports(id),
 test_code text not null references private.stockflow_lab_tests(code),
 per_month integer not null check (per_month between 1 and 1000000),
 primary key(report_id,test_code)
);
alter table private.stockflow_lab_mix_report_specials enable row level security;
revoke all on private.stockflow_lab_mix_report_specials from public,anon,authenticated,service_role;
create trigger stockflow_lab_mix_report_specials_no_delete before delete on private.stockflow_lab_mix_report_specials
 for each row execute function private.prevent_business_delete();
create trigger stockflow_lab_mix_report_specials_immutable before update on private.stockflow_lab_mix_report_specials
 for each row execute function private.prevent_immutable_pricing_update();

-- A profile's lab_size report (its basis and total). Null on reports written before this migration.
-- Adding a nullable column does not update existing rows; the immutable trigger stays in force.
alter table private.stockflow_lab_mix_reports
 add column lab_size_report_id uuid references private.stockflow_lab_size_reports(id);

-- 4. Segment suggestions: reagent units bought in the last 90 days, by area. Units only, never money.
-- Each sale line's own company resolves its item areas once (set-based), never per line.
create function private.stockflow_lab_segment_suggestions(p_customer uuid)
returns table(area_code text,buys boolean,last_bought_on date,units numeric)
language sql stable security definer set search_path=pg_catalog,private,extensions as $$
 with bounds as (select (now() at time zone 'Asia/Kolkata')::date today),
 sale_lines as materialized (
  select v.company_id,l.product_id,v.business_date,l.quantity
  from private.stockflow_economic_customer_identities i
  join private.stockflow_economic_source_vouchers v on v.company_id=i.company_id and v.customer_source_id=i.source_id
  join private.stockflow_economic_source_lines l on l.voucher_id=v.id
  cross join bounds b
  where i.customer_id=p_customer and v.kind='sale' and not v.cancelled
   and v.business_date>=b.today-90 and v.business_date<=b.today and l.quantity>0
   and not exists(select 1 from private.stockflow_economic_source_vouchers n
    where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
 ), products as materialized (
  select distinct company_id,product_id from sale_lines
 ), item_areas as materialized (
  select c.company_id,m.product_id,m.item_name,m.area_code
  from (select distinct company_id from products) c
  cross join lateral private.stockflow_item_area_map(c.company_id) m
  where m.area_code is not null
   and exists(select 1 from products p where p.company_id=c.company_id and p.product_id=m.product_id)
 ), reagents as materialized (
  -- Item class once per bought product (few per lab), not per sale line.
  select a.company_id,a.product_id,a.area_code from item_areas a
  where private.stockflow_economic_item_class(a.company_id,a.product_id,a.item_name)='reagent'
 ), bought as (
  select r.area_code,max(s.business_date) last_on,sum(s.quantity) units
  from sale_lines s join reagents r on r.company_id=s.company_id and r.product_id=s.product_id
  group by r.area_code
 )
 select a.code,coalesce(b.units,0)>0,b.last_on,coalesce(b.units,0)
 from private.stockflow_lab_areas a left join bought b on b.area_code=a.code
 where a.active order by a.sort_order,a.code
$$;
revoke all on function private.stockflow_lab_segment_suggestions(uuid) from public,anon,authenticated,service_role;

-- 5. Atomic profile write. Validated like record_lab_mix; lab_size goes through record_lab_size.
create function private.stockflow_record_lab_profile(p_actor text,p_roles text[],p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,private,extensions as $$
declare v_customer uuid; v_mix uuid; v_size uuid; v_item jsonb; v_volume jsonb; v_kind text; v_test_area text;
 v_areas jsonb:='[]'; v_panels jsonb:='[]'; v_specials jsonb:='[]'; v_seen text[]:='{}'; v_in_house text[]:='{}';
 v_tests bigint:=0; v_special_total bigint:=0; v_per numeric; v_size_payload jsonb;
 v_busiest_test text; v_busiest integer;
begin
 if not coalesce(p_roles && array['administrator','management','sales']::text[],false) then
  raise exception 'Lab size access required' using errcode='PT403';
 end if;
 if jsonb_typeof(p_payload) is distinct from 'object'
  or p_payload-array['customerId','areas','specials','panels','basis','statedMonthlySpendPaise','note']<>'{}'::jsonb
  or jsonb_typeof(p_payload->'customerId') is distinct from 'string'
  or (p_payload->>'customerId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_payload->'areas') is distinct from 'array'
  or coalesce(jsonb_typeof(p_payload->'specials'),'null') not in ('array','null')
  or coalesce(jsonb_typeof(p_payload->'panels'),'null') not in ('array','null')
  or jsonb_typeof(p_payload->'basis') is distinct from 'string'
  or (p_payload->>'basis') not in ('lab_said','observed')
  or coalesce(jsonb_typeof(p_payload->'statedMonthlySpendPaise'),'null') not in ('number','null')
  or coalesce(jsonb_typeof(p_payload->'note'),'null') not in ('string','null') then
  raise exception 'Invalid lab profile' using errcode='22023';
 end if;
 -- Spend is money: financial roles only (the customer sheet's v_financial).
 if coalesce(jsonb_typeof(p_payload->'statedMonthlySpendPaise'),'null')<>'null'
  and not coalesce(p_roles && array['administrator','management']::text[],false) then
  raise exception 'Spend needs a financial role' using errcode='PT403';
 end if;
 for v_item in select value from jsonb_array_elements(p_payload->'areas') loop
  if jsonb_typeof(v_item) is distinct from 'object' then raise exception 'Invalid lab profile' using errcode='22023';end if;
  if v_item-array['area','status','min','max','exact']<>'{}'::jsonb
   or jsonb_typeof(v_item->'area') is distinct from 'string'
   or jsonb_typeof(v_item->'status') is distinct from 'string'
   or v_item->>'status' not in ('in_house','sends_out','not_done')
   or v_item->>'area'=any(v_seen) then raise exception 'Invalid lab profile' using errcode='22023';end if;
  select band_kind into v_kind from private.stockflow_lab_areas where code=v_item->>'area' and active;
  if not found then raise exception 'Invalid lab profile' using errcode='22023';end if;
  v_seen:=array_append(v_seen,v_item->>'area');
  if v_item->>'status'='in_house' then
   v_volume:=private.stockflow_lab_mix_volume(v_item-array['area','status'],v_kind);
   v_in_house:=array_append(v_in_house,v_item->>'area');
   -- Midpoint per segment: exact value, band midpoint, or the minimum of an open band.
   v_tests:=v_tests+case when (v_volume->>'exact')::boolean or v_volume->'max'='null'::jsonb then (v_volume->>'min')::integer
    else round(((v_volume->>'min')::integer+(v_volume->>'max')::integer)/2.0)::integer end;
  else
   if v_item ?| array['min','max','exact'] then raise exception 'Invalid lab profile' using errcode='22023';end if;
   v_volume:=jsonb_build_object('min',null,'max',null,'exact',false);
  end if;
  v_areas:=v_areas||jsonb_build_array(v_item||v_volume);
 end loop;
 if cardinality(v_in_house)=0 then
  raise exception 'A lab profile needs at least one segment in house' using errcode='22023';
 end if;
 if v_tests not between 1 and 100000 then raise exception 'Invalid lab profile' using errcode='22023';end if;
 v_seen:='{}';
 for v_item in select value from jsonb_array_elements(coalesce(nullif(p_payload->'specials','null'::jsonb),'[]'::jsonb)) loop
  if jsonb_typeof(v_item) is distinct from 'object' or v_item-array['test','perMonth']<>'{}'::jsonb
   or jsonb_typeof(v_item->'test') is distinct from 'string' or jsonb_typeof(v_item->'perMonth') is distinct from 'number'
   or v_item->>'test'=any(v_seen) then
   raise exception 'Invalid lab profile' using errcode='22023';
  end if;
  v_per:=(v_item->>'perMonth')::numeric;
  if v_per<>trunc(v_per) or v_per not between 1 and 1000000 then raise exception 'Invalid lab profile' using errcode='22023';end if;
  select area_code into v_test_area from private.stockflow_lab_tests where code=v_item->>'test' and active;
  if not found or v_test_area is null then raise exception 'Invalid lab profile' using errcode='22023';end if;
  -- A special must sit under a segment the lab runs in house.
  if not v_test_area=any(v_in_house) then
   raise exception 'Special test needs its segment in house' using errcode='22023';
  end if;
  v_seen:=array_append(v_seen,v_item->>'test');
  v_special_total:=v_special_total+v_per::integer;
  v_specials:=v_specials||jsonb_build_array(jsonb_build_object('test',v_item->>'test','perMonth',v_per::integer,'area',v_test_area));
 end loop;
 if cardinality(v_seen)>200 or v_special_total>1000000 then raise exception 'Invalid lab profile' using errcode='22023';end if;
 v_seen:='{}';
 for v_item in select value from jsonb_array_elements(coalesce(nullif(p_payload->'panels','null'::jsonb),'[]'::jsonb)) loop
  if jsonb_typeof(v_item) is distinct from 'object' then raise exception 'Invalid lab profile' using errcode='22023';end if;
  if v_item-array['panel','status']<>'{}'::jsonb
   or jsonb_typeof(v_item->'panel') is distinct from 'string'
   or jsonb_typeof(v_item->'status') is distinct from 'string'
   or v_item->>'status' not in ('in_house','sent_out','not_offered')
   or v_item->>'panel'=any(v_seen)
   or not exists(select 1 from private.stockflow_lab_panels where code=v_item->>'panel' and active) then
   raise exception 'Invalid lab profile' using errcode='22023';
  end if;
  v_seen:=array_append(v_seen,v_item->>'panel');v_panels:=v_panels||jsonb_build_array(v_item);
 end loop;
 -- Busiest (derived): the IMMUNO special with the highest count a month, as an exact count a day.
 select s->>'test',greatest(1,ceil((s->>'perMonth')::integer/26.0))::integer into v_busiest_test,v_busiest
 from jsonb_array_elements(v_specials) e(s) join private.stockflow_lab_tests t on t.code=s->>'test'
 where s->>'area'='IMMUNO' order by (s->>'perMonth')::integer desc,t.sort_order,t.code limit 1;
 -- Locks the active customer and inserts the size report with record_lab_size's own validation.
 v_customer:=(p_payload->>'customerId')::uuid;
 v_size_payload:=jsonb_build_object('customerId',v_customer,'testsPerDay',v_tests,'basis',p_payload->>'basis')
  ||case when v_special_total>0 then jsonb_build_object('specialTestsPerMonth',v_special_total) else '{}'::jsonb end
  ||case when coalesce(jsonb_typeof(p_payload->'statedMonthlySpendPaise'),'null')<>'null' then jsonb_build_object('statedMonthlySpendPaise',p_payload->'statedMonthlySpendPaise') else '{}'::jsonb end
  ||case when coalesce(jsonb_typeof(p_payload->'note'),'null')<>'null' then jsonb_build_object('note',p_payload->'note') else '{}'::jsonb end;
 v_size:=(private.stockflow_record_lab_size(p_actor,p_roles,v_size_payload)->>'reportId')::uuid;
 insert into private.stockflow_lab_mix_reports(customer_id,busiest_test_code,busiest_min,busiest_max,busiest_exact,reported_by,lab_size_report_id)
 values(v_customer,v_busiest_test,v_busiest,v_busiest,case when v_busiest_test is null then null else true end,p_actor,v_size)
 returning id into v_mix;
 insert into private.stockflow_lab_mix_report_areas(report_id,area_code,status,min_per_day,max_per_day,exact)
 select v_mix,value->>'area',value->>'status',(value->>'min')::integer,(value->>'max')::integer,(value->>'exact')::boolean from jsonb_array_elements(v_areas);
 insert into private.stockflow_lab_mix_report_specials(report_id,test_code,per_month)
 select v_mix,value->>'test',(value->>'perMonth')::integer from jsonb_array_elements(v_specials);
 insert into private.stockflow_lab_mix_report_panels(report_id,panel_code,status)
 select v_mix,value->>'panel',value->>'status' from jsonb_array_elements(v_panels);
 return jsonb_build_object('ok',true,'reportId',v_mix,'labSizeReportId',v_size);
end$$;
revoke all on function private.stockflow_record_lab_profile(text,text[],jsonb) from public,anon,authenticated,service_role;

-- 6. Company-wide special test (management/admin). Audited through the command log and added_by/added_at.
create function private.stockflow_add_lab_special_test(p_actor text,p_roles text[],p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,private,extensions as $$
declare v_area text; v_name text; v_code text; v_sort integer;
begin
 if not coalesce(p_roles && array['administrator','management']::text[],false) then
  raise exception 'Only management can add tests' using errcode='PT403';
 end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or p_payload-array['area','name']<>'{}'::jsonb
  or jsonb_typeof(p_payload->'area') is distinct from 'string' or jsonb_typeof(p_payload->'name') is distinct from 'string'
  or char_length(btrim(p_payload->>'name')) not between 2 and 60 then
  raise exception 'Invalid lab test' using errcode='22023';
 end if;
 select code into v_area from private.stockflow_lab_areas where code=p_payload->>'area' and active;
 if not found then raise exception 'Invalid lab test' using errcode='22023';end if;
 v_name:=btrim(p_payload->>'name');
 v_code:='X_'||upper(substr(replace(extensions.gen_random_uuid()::text,'-',''),1,12));
 select coalesce(max(sort_order),0)+1 into v_sort from private.stockflow_lab_tests;
 begin
  insert into private.stockflow_lab_tests(code,name,sort_order,area_code,added_by,added_at)
  values(v_code,v_name,v_sort,v_area,p_actor,clock_timestamp());
 exception when unique_violation then
  raise exception 'This test is already listed for the segment' using errcode='PT409';
 end;
 return jsonb_build_object('ok',true,'code',v_code,'name',v_name,'area',v_area);
end$$;
revoke all on function private.stockflow_add_lab_special_test(text,text[],jsonb) from public,anon,authenticated,service_role;

-- 7. Reads. No money anywhere in these: spend stays in the existing financial-only labSize read.
create function private.stockflow_lab_profile_options() returns jsonb
language sql stable security definer set search_path=pg_catalog,private,extensions as $$
 select jsonb_build_object('areas',coalesce(jsonb_agg(jsonb_build_object('code',a.code,'name',a.name,
  'bands',private.stockflow_lab_bands(a.band_kind),
  'tests',coalesce((select jsonb_agg(jsonb_build_object('code',t.code,'name',t.name) order by t.sort_order,t.code)
    from private.stockflow_lab_tests t where t.active and t.area_code=a.code),'[]'::jsonb)) order by a.sort_order,a.code),'[]'::jsonb))
 from private.stockflow_lab_areas a where a.active
$$;
revoke all on function private.stockflow_lab_profile_options() from public,anon,authenticated,service_role;

-- Newest lab_mix report as a profile (null when none). basis comes from its lab_size report; reports
-- written before this migration have none and read as 'observed' (My estimate).
create function private.stockflow_lab_profile_read(p_customer uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,private,extensions as $$
 with latest as (select * from private.stockflow_lab_mix_reports where customer_id=p_customer order by reported_at desc,id desc limit 1),
 policy as (select stale_after_days from private.stockflow_lab_mix_policies order by version desc limit 1),
 areas as (
  select a.area_code,l.name,l.sort_order,a.status,a.min_per_day,a.max_per_day,a.exact,
   coalesce((select jsonb_agg(jsonb_build_object('test',s.test_code,'name',t.name,'perMonth',s.per_month) order by t.sort_order,t.code)
    from private.stockflow_lab_mix_report_specials s join private.stockflow_lab_tests t on t.code=s.test_code
    where s.report_id=a.report_id and t.area_code=a.area_code and a.status='in_house'),'[]'::jsonb) specials,
   coalesce((select sum(s.per_month) from private.stockflow_lab_mix_report_specials s join private.stockflow_lab_tests t on t.code=s.test_code
    where s.report_id=a.report_id and t.area_code=a.area_code and a.status='in_house'),0) special_total
  from latest r join private.stockflow_lab_mix_report_areas a on a.report_id=r.id
  join private.stockflow_lab_areas l on l.code=a.area_code
 )
 select jsonb_build_object('reportId',r.id,'reportedBy',r.reported_by,'reportedOn',(r.reported_at at time zone 'Asia/Kolkata')::date,
  'stale',(r.reported_at at time zone 'Asia/Kolkata')::date<(current_timestamp at time zone 'Asia/Kolkata')::date-p.stale_after_days,
  'basis',coalesce(z.basis,'observed'),
  'areas',coalesce((select jsonb_agg(jsonb_build_object('area',a.area_code,'name',a.name,'status',a.status,'min',a.min_per_day,
    'max',a.max_per_day,'exact',a.exact,'specials',a.specials) order by a.sort_order,a.area_code) from areas a),'[]'::jsonb),
  'panels',coalesce((select jsonb_agg(jsonb_build_object('panel',x.panel_code,'name',l.name,'status',x.status) order by l.sort_order,l.code)
   from private.stockflow_lab_mix_report_panels x join private.stockflow_lab_panels l on l.code=x.panel_code where x.report_id=r.id),'[]'::jsonb),
  'totalMin',coalesce((select sum(a.min_per_day) from areas a where a.status='in_house'),0),
  'totalMax',case when exists(select 1 from areas a where a.status='in_house' and a.max_per_day is null) then null
   else coalesce((select sum(a.max_per_day) from areas a where a.status='in_house'),0) end,
  'specialsPerMonth',coalesce((select sum(a.special_total) from areas a),0))
  ||case when r.lab_size_report_id is null then '{}'::jsonb else jsonb_build_object('labSizeReportId',r.lab_size_report_id) end
 from latest r cross join policy p left join private.stockflow_lab_size_reports z on z.id=r.lab_size_report_id
$$;
revoke all on function private.stockflow_lab_profile_read(uuid) from public,anon,authenticated,service_role;

-- Every lab-access sheet key in one place. labProfileTotalOnly: a newer total-only lab_size report
-- (the wallet quick form) exists, so the card shows that total and keeps segments as "earlier".
create function private.stockflow_lab_profile_sheet(p_customer uuid,p_roles text[]) returns jsonb
language sql stable security definer set search_path=pg_catalog,private,extensions as $$
 with profile as (select private.stockflow_lab_profile_read(p_customer) value)
 select jsonb_build_object(
  'labProfile',coalesce(p.value,'null'::jsonb),
  'labProfileOptions',private.stockflow_lab_profile_options(),
  'labSuggestions',coalesce((select jsonb_agg(jsonb_build_object('area',s.area_code,'buys',s.buys,'lastBoughtOn',s.last_bought_on,'units',s.units))
    from private.stockflow_lab_segment_suggestions(p_customer) s),'[]'::jsonb),
  'labCanAddTest',coalesce(p_roles && array['administrator','management']::text[],false),
  'labProfileTotalOnly',p.value is not null and exists(select 1 from private.stockflow_lab_size_reports z
    join private.stockflow_lab_mix_reports m on m.id=(p.value->>'reportId')::uuid
    where z.customer_id=p_customer and z.reported_at>m.reported_at))
 from profile p
$$;
revoke all on function private.stockflow_lab_profile_sheet(uuid,text[]) from public,anon,authenticated,service_role;

-- 8. Patch live definitions at unique seams, preserving every other package's changes.
do $patch$
declare definition text; old_text text; new_text text;
begin
 -- Accounts gateway (renamed by accounts_money_mask; the public wrapper delegates to it).
 definition:=replace(pg_get_functiondef('public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb)'::regprocedure),chr(13),'');
 for old_text,new_text in select * from (values
  ($old$'check_in','record_lab_size','record_lab_mix','confirm_lab_mix','set_lab_mix_policy'$old$,
   $new$'check_in','record_lab_size','record_lab_mix','confirm_lab_mix','set_lab_mix_policy','record_lab_profile','add_lab_special_test'$new$),
  -- Authorize before a stored result can return, including after a role change.
  ($old$  if (p_action in ('record_lab_mix','confirm_lab_mix') and not coalesce($old$,
   $new$  if (p_action in ('record_lab_mix','confirm_lab_mix','record_lab_profile') and not coalesce($new$),
  ($old$    or (p_action='set_lab_mix_policy' and not coalesce($old$,
   $new$    or (p_action in ('set_lab_mix_policy','add_lab_special_test') and not coalesce($new$),
  -- record_lab_profile validates and locks its own customer; a test has no customer.
  ($old$    if p_action not in ('record_lab_mix','confirm_lab_mix','set_lab_mix_policy') then$old$,
   $new$    if p_action not in ('record_lab_mix','confirm_lab_mix','set_lab_mix_policy','record_lab_profile','add_lab_special_test') then$new$),
  ($old$    elsif p_action='record_lab_mix' then$old$,
   $new$    elsif p_action='record_lab_profile' then
      v_result:=private.stockflow_record_lab_profile(v_email,v_roles,p_payload-'idempotencyKey');
      v_id:=(v_result->>'reportId')::uuid;
    elsif p_action='add_lab_special_test' then
      v_result:=private.stockflow_add_lab_special_test(v_email,v_roles,p_payload-'idempotencyKey');
      v_id:=null;
    elsif p_action='record_lab_mix' then$new$)
 ) patches(old_text,new_text) loop
  if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
   raise exception 'Unexpected accounts gateway anchor: %',old_text;
  end if;
  definition:=replace(definition,old_text,new_text);
 end loop;
 execute definition;

 -- Customer sheet (Accounts loads the same sheet): lab-access roles only, beside labMixOptions.
 definition:=replace(pg_get_functiondef('public.stockflow_customer_map_gateway(text,text,text,jsonb)'::regprocedure),chr(13),'');
 old_text:=$old$  v_result:=v_result||jsonb_build_object('labMixOptions',private.stockflow_lab_mix_options());$old$;
 new_text:=old_text||$new$
  v_result:=v_result||private.stockflow_lab_profile_sheet(v_customer,v_roles);$new$;
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then raise exception 'Unexpected customer sheet lab options anchor';end if;
 definition:=replace(definition,old_text,new_text);
 execute definition;

 -- Re-confirming a profile keeps its specials and its lab_size link (basis).
 definition:=replace(pg_get_functiondef('private.stockflow_confirm_lab_mix(text,text[],jsonb)'::regprocedure),chr(13),'');
 for old_text,new_text in select * from (values
  ($old$ insert into private.stockflow_lab_mix_reports(customer_id,copied_from,busiest_test_code,busiest_min,busiest_max,busiest_exact,reported_by)$old$,
   $new$ insert into private.stockflow_lab_mix_reports(customer_id,copied_from,busiest_test_code,busiest_min,busiest_max,busiest_exact,reported_by,lab_size_report_id)$new$),
  ($old$v_latest.busiest_exact,p_actor) returning id into v_report;$old$,
   $new$v_latest.busiest_exact,p_actor,v_latest.lab_size_report_id) returning id into v_report;$new$),
  ($old$ select v_report,panel_code,status from private.stockflow_lab_mix_report_panels where report_id=v_previous;$old$,
   $new$ select v_report,panel_code,status from private.stockflow_lab_mix_report_panels where report_id=v_previous;
 insert into private.stockflow_lab_mix_report_specials(report_id,test_code,per_month)
 select v_report,test_code,per_month from private.stockflow_lab_mix_report_specials where report_id=v_previous;$new$)
 ) patches(old_text,new_text) loop
  if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
   raise exception 'Unexpected confirm lab mix anchor: %',old_text;
  end if;
  definition:=replace(definition,old_text,new_text);
 end loop;
 execute definition;

 -- The legacy busiest picker keeps offering immunoassay tests only.
 definition:=replace(pg_get_functiondef('private.stockflow_lab_mix_options()'::regprocedure),chr(13),'');
 old_text:=$old$from private.stockflow_lab_tests where active),'[]'::jsonb)$old$;
 new_text:=$new$from private.stockflow_lab_tests where active and (area_code is null or area_code='IMMUNO')),'[]'::jsonb)$new$;
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then raise exception 'Unexpected lab mix options anchor';end if;
 definition:=replace(definition,old_text,new_text);
 execute definition;
end $patch$;

revoke all on function public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.stockflow_customer_map_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stockflow_customer_map_gateway(text,text,text,jsonb) to service_role;
revoke all on function private.stockflow_confirm_lab_mix(text,text[],jsonb),private.stockflow_lab_mix_options()
 from public,anon,authenticated,service_role;

commit;
