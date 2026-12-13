begin;
-- Lab size by segment (docs/LAB-SIZE-BY-SEGMENT-DESIGN-20261212.md, acceptance LS-1..LS-8).
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('lab-seg-test-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,status)
select 'lab-seg-'||r||'@test.local',r,'active' from unnest(array['sales','management','operations']) r;
insert into private.stockflow_customers(id,name,created_by_email) values
 ('19400000-0000-4000-8000-000000000001','Lab segment fixture','test'),
 ('19400000-0000-4000-8000-000000000002','Lab segment comparison','test'),
 ('19400000-0000-4000-8000-000000000003','Lab segment other buyer','test');
create function pg_temp.seg_call(payload jsonb,action_name text default 'record_lab_profile',actor text default 'sales') returns jsonb language sql as $$
 select public.stockflow_accounts_gateway('lab-seg-test-key','lab-seg-'||actor||'@test.local',action_name,payload)
$$;
create function pg_temp.seg_sheet(actor text default 'sales',customer uuid default '19400000-0000-4000-8000-000000000001') returns jsonb language sql as $$
 select public.stockflow_customer_map_gateway('lab-seg-test-key','lab-seg-'||actor||'@test.local','get_customer_sheet',
 jsonb_build_object('customerId',customer))
$$;
create function pg_temp.seg_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL %',label;end if;end$$;
create function pg_temp.seg_error(payload jsonb,expected text,action_name text default 'record_lab_profile',actor text default 'sales') returns void language plpgsql as $$
begin
 begin perform pg_temp.seg_call(payload,action_name,actor);
 exception when others then if sqlstate=expected then return;end if;raise;end;
 raise exception 'Expected % for %',expected,payload;
end$$;
-- A valid profile: HAEM 51-100 (midpoint 76), BIOCHEM exact 40, IMMUNO exact 20, RAPID sent out.
create function pg_temp.seg_profile(k text,extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('customerId','19400000-0000-4000-8000-000000000001','idempotencyKey','lab-seg-profile-'||k,
  'areas',jsonb_build_array(
   jsonb_build_object('area','HAEM','status','in_house','min',51,'max',100),
   jsonb_build_object('area','BIOCHEM','status','in_house','exact',40),
   jsonb_build_object('area','IMMUNO','status','in_house','exact',20),
   jsonb_build_object('area','RAPID','status','sends_out')),
  'specials',jsonb_build_array(jsonb_build_object('test','TSH','perMonth',520),jsonb_build_object('test','VITD','perMonth',260),
   jsonb_build_object('test','ESR','perMonth',100)),
  'panels',jsonb_build_array(jsonb_build_object('panel','FERTILITY','status','in_house')),
  'basis','lab_said','note','Lab said at the visit')||extra
$$;

do $checks$
declare v_saved jsonb; v_again jsonb; v_mix bigint; v_size bigint; v_row record; v_sheet jsonb; v_profile jsonb;
 v_compare jsonb; v_code text; v_bad jsonb; v_text text;
begin
 -- LS-1 one atomic write: one mix report (areas, specials, panels) and one size report, linked.
 select count(*) into v_mix from private.stockflow_lab_mix_reports;
 select count(*) into v_size from private.stockflow_lab_size_reports;
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('one'));
 perform pg_temp.seg_assert((select array_agg(k order by k) from jsonb_object_keys(v_saved) k)=array['labSizeReportId','ok','reportId'],'LS-1 return shape');
 perform pg_temp.seg_assert((select count(*)=v_mix+1 from private.stockflow_lab_mix_reports)
  and (select count(*)=v_size+1 from private.stockflow_lab_size_reports),'LS-1 one of each');
 select * into v_row from private.stockflow_lab_size_reports where id=(v_saved->>'labSizeReportId')::uuid;
 perform pg_temp.seg_assert(v_row.tests_per_day=76+40+20 and v_row.special_tests_per_month=880 and v_row.basis='lab_said'
  and v_row.note='Lab said at the visit' and v_row.stated_monthly_spend_paise is null and v_row.reported_by='lab-seg-sales@test.local','LS-1 size report');
 perform pg_temp.seg_assert((select lab_size_report_id=(v_saved->>'labSizeReportId')::uuid from private.stockflow_lab_mix_reports where id=(v_saved->>'reportId')::uuid)
  and (select count(*)=4 from private.stockflow_lab_mix_report_areas where report_id=(v_saved->>'reportId')::uuid)
  and (select count(*)=3 from private.stockflow_lab_mix_report_specials where report_id=(v_saved->>'reportId')::uuid)
  and (select count(*)=1 from private.stockflow_lab_mix_report_panels where report_id=(v_saved->>'reportId')::uuid),'LS-1 mix rows');
 -- A failure in the size part rolls back both.
 select count(*) into v_mix from private.stockflow_lab_mix_reports;
 select count(*) into v_size from private.stockflow_lab_size_reports;
 perform pg_temp.seg_error(pg_temp.seg_profile('bad-note',jsonb_build_object('note','ab')),'22023');
 -- A failure after the size report is written (forced on the specials insert) rolls back both.
 create function private.lab_seg_force_failure() returns trigger language plpgsql as $f$begin raise exception 'forced' using errcode='P0099';end$f$;
 create trigger lab_seg_force_failure before insert on private.stockflow_lab_mix_report_specials for each row execute function private.lab_seg_force_failure();
 perform pg_temp.seg_error(pg_temp.seg_profile('forced'),'P0099');
 drop trigger lab_seg_force_failure on private.stockflow_lab_mix_report_specials;
 drop function private.lab_seg_force_failure();
 perform pg_temp.seg_assert((select count(*)=v_mix from private.stockflow_lab_mix_reports)
  and (select count(*)=v_size from private.stockflow_lab_size_reports)
  and not exists(select 1 from private.stockflow_command_results where idempotency_key in ('lab-seg-profile-forced','lab-seg-profile-bad-note')),'LS-1 rollback');
 -- Midpoints: open band counts its minimum; band midpoint rounds half up.
 v_again:=pg_temp.seg_call(pg_temp.seg_profile('open',jsonb_build_object('areas',jsonb_build_array(
  jsonb_build_object('area','HAEM','status','in_house','min',101,'max',null),jsonb_build_object('area','IMMUNO','status','in_house','min',15,'max',30)),
  'specials','[]'::jsonb,'panels',null,'note',null)));
 perform pg_temp.seg_assert((select tests_per_day=101+23 and special_tests_per_month is null and note is null
  from private.stockflow_lab_size_reports where id=(v_again->>'labSizeReportId')::uuid),'LS-1 open band and midpoint');
 for v_bad in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_build_object('areas',jsonb_build_array(jsonb_build_object('area','HAEM','status','sends_out')),'specials','[]'::jsonb),
  jsonb_build_object('areas','[]'::jsonb,'specials','[]'::jsonb),
  jsonb_build_object('areas',null),
  jsonb_build_object('extra',true),
  jsonb_build_object('basis','guess'),
  jsonb_build_object('areas',jsonb_build_array(jsonb_build_object('area','MOLECULAR','status','in_house','min',5))),
  jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','TSH','perMonth',0))),
  jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','TSH','perMonth',1.5))),
  jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','TSH','perMonth',10),jsonb_build_object('test','TSH','perMonth',20))),
  jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','BOGUS','perMonth',10))),
  jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','TSH','perMonth',1000000),jsonb_build_object('test','VITD','perMonth',1)))
 )) loop
  perform pg_temp.seg_error(pg_temp.seg_profile('invalid',v_bad),'22023');
 end loop;
 -- MOLECULAR is a valid segment (exact).
 perform pg_temp.seg_call(pg_temp.seg_profile('molecular',jsonb_build_object('areas',jsonb_build_array(jsonb_build_object('area','MOLECULAR','status','in_house','exact',5)),
  'specials',jsonb_build_array(jsonb_build_object('test','RT_PCR','perMonth',30)),'panels','[]'::jsonb)));
 raise notice 'PASS LS-1 atomic profile write, midpoint totals and rollback of both reports';

 -- LS-2 a special under a segment that is not in house fails closed.
 perform pg_temp.seg_error(pg_temp.seg_profile('special-sends-out',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','DENGUE','perMonth',40)))),'22023');
 perform pg_temp.seg_error(pg_temp.seg_profile('special-missing-area',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','PT_INR','perMonth',40)))),'22023');
 perform pg_temp.seg_error(pg_temp.seg_profile('special-no-area',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','OTHER','perMonth',40)))),'22023');
 raise notice 'PASS LS-2 specials need their segment in house';

 -- LS-3 busiest derives from the top IMMUNO special: TSH 520/month -> 20/day exact; fit as record_lab_mix gives for 20.
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('busiest'));
 perform pg_temp.seg_assert((select busiest_test_code='TSH' and busiest_min=20 and busiest_max=20 and busiest_exact
  from private.stockflow_lab_mix_reports where id=(v_saved->>'reportId')::uuid),'LS-3 derived busiest');
 v_compare:=pg_temp.seg_call(jsonb_build_object('customerId','19400000-0000-4000-8000-000000000002','idempotencyKey','lab-seg-compare-mix',
  'areas',jsonb_build_array(jsonb_build_object('area','IMMUNO','status','in_house','exact',20)),'busiest',jsonb_build_object('test','TSH','exact',20)),'record_lab_mix');
 v_sheet:=pg_temp.seg_sheet();
 v_compare:=pg_temp.seg_sheet('sales','19400000-0000-4000-8000-000000000002');
 perform pg_temp.seg_assert(v_sheet#>>'{labMix,fit}'='clia' and v_sheet#>'{labMix,fit}'=v_compare#>'{labMix,fit}'
  and v_sheet#>'{labMix,packWasteRisk}'=v_compare#>'{labMix,packWasteRisk}'
  and v_sheet#>'{labMix,busiest}'=v_compare#>'{labMix,busiest}','LS-3 fit unchanged for 20 a day');
 -- Ties break by test order (TSH before Vitamin D); ceil(27/26)=2; at least 1; no IMMUNO special -> none.
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('tie',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','VITD','perMonth',27),jsonb_build_object('test','TSH','perMonth',27)))));
 perform pg_temp.seg_assert((select busiest_test_code='TSH' and busiest_min=2 from private.stockflow_lab_mix_reports where id=(v_saved->>'reportId')::uuid),'LS-3 tie and ceil');
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('small',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','AMH','perMonth',3)))));
 perform pg_temp.seg_assert((select busiest_test_code='AMH' and busiest_min=1 and busiest_exact from private.stockflow_lab_mix_reports where id=(v_saved->>'reportId')::uuid),'LS-3 minimum one');
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('no-immuno',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test','ESR','perMonth',300)))));
 perform pg_temp.seg_assert((select busiest_test_code is null and busiest_min is null and busiest_exact is null from private.stockflow_lab_mix_reports where id=(v_saved->>'reportId')::uuid)
  and pg_temp.seg_sheet()#>'{labMix,busiest}'='null'::jsonb,'LS-3 no immuno special');
 raise notice 'PASS LS-3 derived busiest keeps LabFit rules';

 -- LS-4 money: operations has no lab access; sales may not send spend; management may. The read carries no money.
 perform pg_temp.seg_error(pg_temp.seg_profile('ops-spend',jsonb_build_object('statedMonthlySpendPaise',5000000)),'PT403','record_lab_profile','operations');
 perform pg_temp.seg_error(pg_temp.seg_profile('ops-plain'),'PT403','record_lab_profile','operations');
 perform pg_temp.seg_error(pg_temp.seg_profile('sales-spend',jsonb_build_object('statedMonthlySpendPaise',5000000)),'PT403');
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('mgmt-spend',jsonb_build_object('statedMonthlySpendPaise',5000000)),'record_lab_profile','management');
 perform pg_temp.seg_assert((select stated_monthly_spend_paise=5000000 from private.stockflow_lab_size_reports where id=(v_saved->>'labSizeReportId')::uuid),'LS-4 management spend');
 perform pg_temp.seg_assert(not (pg_temp.seg_sheet('operations') ?| array['labProfile','labProfileOptions','labSuggestions','labCanAddTest','labProfileTotalOnly','labSize']),'LS-4 operations sheet');
 foreach v_text in array array['sales','management'] loop
  v_sheet:=pg_temp.seg_sheet(v_text);
  perform pg_temp.seg_assert(v_sheet ?& array['labProfile','labProfileOptions','labSuggestions','labCanAddTest','labProfileTotalOnly'],'LS-4 lab keys '||v_text);
  perform pg_temp.seg_assert(jsonb_build_array(v_sheet->'labProfile',v_sheet->'labProfileOptions',v_sheet->'labSuggestions')::text !~* '(paise|spend|price|cost|amount|value)','LS-4 no money '||v_text);
 end loop;
 perform pg_temp.seg_assert(not (pg_temp.seg_sheet('sales')->'labSize' ? 'statedMonthlySpendPaise')
  and pg_temp.seg_sheet('management')#>>'{labSize,statedMonthlySpendPaise}'='5000000','LS-4 spend stays financial');
 raise notice 'PASS LS-4 spend is financial-only and the profile read has no money';

 -- LS-5 company-wide tests: management only, case-insensitive duplicates rejected within a segment.
 perform pg_temp.seg_error(jsonb_build_object('idempotencyKey','lab-seg-addtest-sales','area','HAEM','name','G6PD'),'PT403','add_lab_special_test','sales');
 perform pg_temp.seg_error(jsonb_build_object('idempotencyKey','lab-seg-addtest-ops','area','HAEM','name','G6PD'),'PT403','add_lab_special_test','operations');
 v_saved:=pg_temp.seg_call(jsonb_build_object('idempotencyKey','lab-seg-addtest-g6pd','area','HAEM','name','  G6PD '),'add_lab_special_test','management');
 v_code:=v_saved->>'code';
 perform pg_temp.seg_assert(v_code ~ '^X_[A-Z0-9]{1,38}$' and v_saved->>'name'='G6PD' and v_saved->>'area'='HAEM'
  and (select added_by='lab-seg-management@test.local' and added_at is not null and active from private.stockflow_lab_tests where code=v_code)
  and exists(select 1 from private.stockflow_command_results where action='add_lab_special_test' and idempotency_key='lab-seg-addtest-g6pd'),'LS-5 added and audited');
 perform pg_temp.seg_error(jsonb_build_object('idempotencyKey','lab-seg-addtest-dup','area','HAEM','name','g6pd'),'PT409','add_lab_special_test','management');
 perform pg_temp.seg_error(jsonb_build_object('idempotencyKey','lab-seg-addtest-dup-seed','area','BIOCHEM','name','crp'),'PT409','add_lab_special_test','management');
 perform pg_temp.seg_call(jsonb_build_object('idempotencyKey','lab-seg-addtest-other-area','area','BIOCHEM','name','G6PD'),'add_lab_special_test','management');
 for v_bad in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_build_object('area','HAEM','name','a'),jsonb_build_object('area','HAEM','name',repeat('x',61)),
  jsonb_build_object('area','BOGUS','name','Test'),jsonb_build_object('area','HAEM'),jsonb_build_object('area','HAEM','name','Test','extra',1))) loop
  perform pg_temp.seg_error(v_bad||jsonb_build_object('idempotencyKey','lab-seg-addtest-invalid'),'22023','add_lab_special_test','management');
 end loop;
 perform pg_temp.seg_assert(pg_temp.seg_sheet()#>'{labProfileOptions,areas}' @> jsonb_build_array(jsonb_build_object('code','HAEM',
  'tests',jsonb_build_array(jsonb_build_object('code',v_code,'name','G6PD')))),'LS-5 new test in options');
 -- A company-added IMMUNO test can be a special and the derived busiest.
 v_saved:=pg_temp.seg_call(jsonb_build_object('idempotencyKey','lab-seg-addtest-cortisol','area','IMMUNO','name','Cortisol'),'add_lab_special_test','management');
 v_again:=pg_temp.seg_call(pg_temp.seg_profile('added-busiest',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test',v_saved->>'code','perMonth',900),
  jsonb_build_object('test','TSH','perMonth',520),jsonb_build_object('test',v_code,'perMonth',12)))));
 perform pg_temp.seg_assert((select busiest_test_code=v_saved->>'code' and busiest_min=35 from private.stockflow_lab_mix_reports where id=(v_again->>'reportId')::uuid),'LS-5 added test busiest');
 raise notice 'PASS LS-5 add_lab_special_test roles, duplicates and use';

 -- LS-7 an idempotent retry returns the same ids and writes nothing.
 select count(*) into v_mix from private.stockflow_lab_mix_reports;
 select count(*) into v_size from private.stockflow_lab_size_reports;
 perform pg_temp.seg_assert(pg_temp.seg_call(pg_temp.seg_profile('added-busiest',jsonb_build_object('specials',jsonb_build_array(jsonb_build_object('test',v_saved->>'code','perMonth',900),
  jsonb_build_object('test','TSH','perMonth',520),jsonb_build_object('test',v_code,'perMonth',12)))))=v_again
  and (select count(*)=v_mix from private.stockflow_lab_mix_reports) and (select count(*)=v_size from private.stockflow_lab_size_reports),'LS-7 replay');
 perform pg_temp.seg_assert(pg_temp.seg_call(jsonb_build_object('idempotencyKey','lab-seg-addtest-cortisol','area','IMMUNO','name','Cortisol'),'add_lab_special_test','management')=v_saved,'LS-7 add replay');
 -- A role lost after the first call is refused before the stored result returns.
 update public.stockflow_members set role='operations',roles=array['operations'] where email='lab-seg-management@test.local';
 perform pg_temp.seg_error(jsonb_build_object('idempotencyKey','lab-seg-addtest-cortisol','area','IMMUNO','name','Cortisol'),'PT403','add_lab_special_test','management');
 update public.stockflow_members set role='management',roles=array['management'] where email='lab-seg-management@test.local';
 raise notice 'PASS LS-7 idempotent replay returns the same ids';

 -- Read shape (the P2 contract): exact keys, specials under their segment, totals.
 v_saved:=pg_temp.seg_call(pg_temp.seg_profile('read'));
 v_sheet:=pg_temp.seg_sheet();
 v_profile:=v_sheet->'labProfile';
 perform pg_temp.seg_assert((select array_agg(k order by k collate "C") from jsonb_object_keys(v_profile) k)
  =array['areas','basis','labSizeReportId','panels','reportId','reportedBy','reportedOn','specialsPerMonth','stale','totalMax','totalMin'],'read profile keys');
 perform pg_temp.seg_assert(v_profile->>'reportId'=v_saved->>'reportId' and v_profile->>'labSizeReportId'=v_saved->>'labSizeReportId'
  and v_profile->>'basis'='lab_said' and v_profile->>'stale'='false' and v_profile->>'reportedBy'='lab-seg-sales@test.local'
  and (v_profile->>'totalMin')::int=51+40+20 and (v_profile->>'totalMax')::int=100+40+20 and (v_profile->>'specialsPerMonth')::int=880,'read profile totals');
 perform pg_temp.seg_assert(not exists(select 1 from jsonb_array_elements(v_profile->'areas') a
  where (select array_agg(k order by k) from jsonb_object_keys(a) k)<>array['area','exact','max','min','name','specials','status']),'read area keys');
 perform pg_temp.seg_assert(v_profile->'areas'@>'[{"area":"IMMUNO","exact":true,"min":20,"max":20,"specials":[{"test":"TSH","name":"TSH","perMonth":520},{"test":"VITD","name":"Vitamin D","perMonth":260}]},
  {"area":"HAEM","specials":[{"test":"ESR","name":"ESR","perMonth":100}]},{"area":"RAPID","status":"sends_out","min":null,"max":null,"exact":false,"specials":[]}]'::jsonb
  and v_profile->'panels'='[{"panel":"FERTILITY","name":"Fertility","status":"in_house"}]'::jsonb
  and (select array_agg(a->>'area' order by o) from jsonb_array_elements(v_profile->'areas') with ordinality t(a,o))=array['HAEM','BIOCHEM','IMMUNO','RAPID'],'read areas');
 perform pg_temp.seg_assert(v_sheet->'labCanAddTest'='false'::jsonb and pg_temp.seg_sheet('management')->'labCanAddTest'='true'::jsonb
  and v_sheet->'labProfileTotalOnly'='false'::jsonb,'read flags');
 perform pg_temp.seg_assert((select array_agg(a->>'code' order by o) from jsonb_array_elements(v_sheet#>'{labProfileOptions,areas}') with ordinality t(a,o))
  =array['HAEM','BIOCHEM','IMMUNO','HBA1C','URINE','COAG','RAPID','CULTURE','MOLECULAR']
  and not exists(select 1 from jsonb_array_elements(v_sheet#>'{labProfileOptions,areas}') a where (select array_agg(k order by k) from jsonb_object_keys(a) k)<>array['bands','code','name','tests'])
  and v_sheet#>'{labProfileOptions,areas}'@>'[{"code":"HBA1C","tests":[]},{"code":"IMMUNO","tests":[{"code":"TSH"},{"code":"AMH"},{"code":"TROPONIN"}]}]'::jsonb
  and not (v_sheet#>'{labProfileOptions,areas}' @> '[{"tests":[{"code":"OTHER"}]}]'::jsonb),'read options');
 perform pg_temp.seg_assert(not (private.stockflow_lab_mix_options()->'tests' @> '[{"code":"ESR"}]'::jsonb)
  and private.stockflow_lab_mix_options()->'tests' @> '[{"code":"AMH"},{"code":"OTHER"}]'::jsonb,'legacy busiest options stay immunoassay');
 -- A newer total-only lab_size report (wallet quick form) marks the profile as earlier.
 perform pg_temp.seg_call(jsonb_build_object('customerId','19400000-0000-4000-8000-000000000001','idempotencyKey','lab-seg-total-only','testsPerDay',150,'basis','observed'),'record_lab_size');
 perform pg_temp.seg_assert(pg_temp.seg_sheet()->'labProfileTotalOnly'='true'::jsonb and pg_temp.seg_sheet()#>>'{labProfile,reportId}'=v_saved->>'reportId','read total only');
 -- Re-confirming keeps specials and basis; a legacy report without a size link reads as observed.
 v_again:=pg_temp.seg_call(jsonb_build_object('customerId','19400000-0000-4000-8000-000000000001','idempotencyKey','lab-seg-confirm-read','previousReportId',v_saved->>'reportId'),'confirm_lab_mix');
 v_profile:=pg_temp.seg_sheet()->'labProfile';
 perform pg_temp.seg_assert(v_profile->>'reportId'=v_again->>'reportId' and (v_profile->>'specialsPerMonth')::int=880 and v_profile->>'basis'='lab_said','confirm keeps specials');
 perform pg_temp.seg_assert(pg_temp.seg_sheet('sales','19400000-0000-4000-8000-000000000002')#>>'{labProfile,basis}'='observed'
  and not (pg_temp.seg_sheet('sales','19400000-0000-4000-8000-000000000002')->'labProfile' ? 'labSizeReportId')
  and pg_temp.seg_sheet('sales','19400000-0000-4000-8000-000000000003')->'labProfile'='null'::jsonb,'legacy and empty profile');
 raise notice 'PASS LS read contract: labProfile, labProfileOptions, labCanAddTest, labProfileTotalOnly';

 -- Append-only specials; private tables and functions.
 begin update private.stockflow_lab_mix_report_specials set per_month=1 where report_id=(v_saved->>'reportId')::uuid; raise exception 'specials update allowed'; exception when sqlstate '55000' then null;end;
 begin delete from private.stockflow_lab_mix_report_specials where report_id=(v_saved->>'reportId')::uuid; raise exception 'specials delete allowed'; exception when sqlstate '42501' then null;end;
 begin update private.stockflow_lab_mix_reports set lab_size_report_id=null where id=(v_saved->>'reportId')::uuid; raise exception 'report update allowed'; exception when sqlstate '55000' then null;end;
 perform pg_temp.seg_assert((select relrowsecurity from pg_class where oid='private.stockflow_lab_mix_report_specials'::regclass)
  and not has_table_privilege('service_role','private.stockflow_lab_mix_report_specials','SELECT')
  and not has_table_privilege('authenticated','private.stockflow_lab_tests','SELECT'),'private specials table');
 foreach v_text in array array['private.stockflow_lab_segment_suggestions(uuid)','private.stockflow_record_lab_profile(text,text[],jsonb)',
  'private.stockflow_add_lab_special_test(text,text[],jsonb)','private.stockflow_lab_profile_options()','private.stockflow_lab_profile_read(uuid)',
  'private.stockflow_lab_profile_sheet(uuid,text[])'] loop
  perform pg_temp.seg_assert(not has_function_privilege('service_role',v_text,'EXECUTE') and not has_function_privilege('authenticated',v_text,'EXECUTE')
   and not has_function_privilege('anon',v_text,'EXECUTE') and (select prosecdef and proconfig is not null from pg_proc where oid=v_text::regprocedure),'private function '||v_text);
 end loop;
 raise notice 'PASS LS append-only specials and private functions';
end $checks$;

-- LS-6 suggestions: reagent units in the last 90 days by area, from each sale line's own company.
do $suggestions$
declare v_voucher uuid; v_rows jsonb; v_sheet jsonb;
begin
 insert into private.stockflow_economic_item_catalogs(company_id,source_version,observed_at,content)
 values('lseg-co','fixture',now(),jsonb_build_object('groups',jsonb_build_array(jsonb_build_object('id','lseg-g','name','Lab seg group')),
  'products',jsonb_build_array(
   jsonb_build_object('id','lseg-haem','name','Cell Pack','unit','pack','groupId','lseg-g'),
   jsonb_build_object('id','lseg-analyser','name','Haematology Analyser','unit','nos','groupId','lseg-g'),
   jsonb_build_object('id','lseg-imm','name','Hormone Kit','unit','kit','groupId','lseg-g'),
   jsonb_build_object('id','lseg-bio','name','Glucose Reagent','unit','kit','groupId','lseg-g'),
   jsonb_build_object('id','lseg-rapid','name','Rapid Card','unit','box','groupId','lseg-g'),
   jsonb_build_object('id','lseg-coag','name','PT Reagent','unit','kit','groupId','lseg-g'),
   jsonb_build_object('id','lseg-urine','name','Urine Strips','unit','box','groupId','lseg-g'))));
 insert into private.stockflow_economic_item_area_links(company_id,product_id,area_code,reason,recorded_by) values
  ('lseg-co','lseg-haem','HAEM','fixture reason','fixture'),('lseg-co','lseg-analyser','HAEM','fixture reason','fixture'),
  ('lseg-co','lseg-imm','IMMUNO','fixture reason','fixture'),('lseg-co','lseg-bio','BIOCHEM','fixture reason','fixture'),
  ('lseg-co','lseg-rapid','RAPID','fixture reason','fixture'),('lseg-co','lseg-coag','COAG','fixture reason','fixture'),
  ('lseg-co','lseg-urine','URINE','fixture reason','fixture');
 insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by) values
  ('lseg-co','lseg-lab','19400000-0000-4000-8000-000000000001','fixture'),
  ('lseg-co','lseg-other','19400000-0000-4000-8000-000000000003','fixture');
 -- The analyser was bought at Rs 30,000: an instrument, never a reagent suggestion.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,kind,cancelled,evidence)
 values('lseg-co','lseg-purchase',1,current_date-200,'purchase',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-analyser',1,'nos',3000000,'{}');
 -- Sale 10 days ago: haem reagent 4, analyser 1, immuno 3.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s1',1,(now() at time zone 'Asia/Kolkata')::date-10,'lseg-lab','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence) values
  (v_voucher,'1','lseg-haem',4,'pack',800000,'{}'),(v_voucher,'2','lseg-analyser',1,'nos',3500000,'{}'),(v_voucher,'3','lseg-imm',3,'kit',900000,'{}');
 -- Sale 40 days ago: immuno 2 more.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s2',1,(now() at time zone 'Asia/Kolkata')::date-40,'lseg-lab','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-imm',2,'kit',600000,'{}');
 -- Outside 90 days (biochem), cancelled (rapid), another lab (urine) and a superseded revision (coag): none count.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s3',1,(now() at time zone 'Asia/Kolkata')::date-100,'lseg-lab','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-bio',5,'kit',500000,'{}');
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s4',1,(now() at time zone 'Asia/Kolkata')::date-5,'lseg-lab','sale',true,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-rapid',6,'box',300000,'{}');
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s5',1,(now() at time zone 'Asia/Kolkata')::date-5,'lseg-other','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-urine',9,'box',300000,'{}');
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s6',1,(now() at time zone 'Asia/Kolkata')::date-20,'lseg-lab','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-coag',7,'kit',300000,'{}');
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence)
 values('lseg-co','lseg-s6',2,(now() at time zone 'Asia/Kolkata')::date-20,'lseg-lab','sale',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(v_voucher,'1','lseg-haem',1,'pack',200000,'{}');

 select jsonb_object_agg(area_code,jsonb_build_object('buys',buys,'last',last_bought_on,'units',units)) into v_rows
 from private.stockflow_lab_segment_suggestions('19400000-0000-4000-8000-000000000001');
 if (select count(*) from private.stockflow_lab_segment_suggestions('19400000-0000-4000-8000-000000000001'))<>9
  or v_rows->'HAEM'<>jsonb_build_object('buys',true,'last',(now() at time zone 'Asia/Kolkata')::date-10,'units',5)
  or v_rows->'IMMUNO'<>jsonb_build_object('buys',true,'last',(now() at time zone 'Asia/Kolkata')::date-10,'units',5)
  or v_rows->'BIOCHEM'<>'{"buys":false,"last":null,"units":0}'::jsonb
  or v_rows->'RAPID'<>'{"buys":false,"last":null,"units":0}'::jsonb
  or v_rows->'URINE'<>'{"buys":false,"last":null,"units":0}'::jsonb
  or v_rows->'COAG'<>'{"buys":false,"last":null,"units":0}'::jsonb then
  raise exception 'FAIL LS-6 suggestions %',v_rows;
 end if;
 v_sheet:=public.stockflow_customer_map_gateway('lab-seg-test-key','lab-seg-sales@test.local','get_customer_sheet',
  jsonb_build_object('customerId','19400000-0000-4000-8000-000000000001'));
 if (select array_agg(s->>'area' order by o) from jsonb_array_elements(v_sheet->'labSuggestions') with ordinality t(s,o))
   <>array['HAEM','BIOCHEM','IMMUNO','HBA1C','URINE','COAG','RAPID','CULTURE','MOLECULAR']
  or not (v_sheet->'labSuggestions' @> jsonb_build_array(jsonb_build_object('area','IMMUNO','buys',true,'lastBoughtOn',(now() at time zone 'Asia/Kolkata')::date-10,'units',5),
   jsonb_build_object('area','BIOCHEM','buys',false,'lastBoughtOn',null,'units',0)))
  or exists(select 1 from jsonb_array_elements(v_sheet->'labSuggestions') s where (select array_agg(k order by k) from jsonb_object_keys(s) k)<>array['area','buys','lastBoughtOn','units']) then
  raise exception 'FAIL LS-6 sheet suggestions %',v_sheet->'labSuggestions';
 end if;
 raise notice 'PASS LS-6 suggestions count reagent units in the last 90 days, by area';
end $suggestions$;
rollback;
