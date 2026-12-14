-- Fixture copied from economics_candidate_rebuild.sql (placements, group, item sales, returns and costs).
-- Disposable replay only: one initial rebuild; P2 changes are read without another rebuild.
begin;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('detail-slim-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,status) values('detail-slim-manager@test.local','management','active');
create temp table candidate_fixture_lines(source text primary key, id uuid not null) on commit drop;
create function pg_temp.candidate_fixture_line(p_source text,p_kind text,p_product text,p_customer text,
 p_day date,p_quantity numeric,p_amount bigint,p_original text default null,p_revision bigint default 1,p_cancelled boolean default false)
returns uuid language plpgsql as $$
declare voucher uuid; line uuid;
begin
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,site_id,kind,cancelled,evidence)
 values('candidate-test',p_source,p_revision,p_day,p_customer,'site',p_kind,p_cancelled,'{}') returning id into voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,original_company_id,original_voucher_id,original_line_key,evidence)
 values(voucher,'1',p_product,p_quantity,'pack',p_amount,case when p_original is not null then 'candidate-test' end,p_original,case when p_original is not null then '1' end,'{}') returning id into line;
 insert into candidate_fixture_lines values(p_source||':'||p_revision,line);
 return line;
end$$;

insert into private.stockflow_economic_policy_versions(actor,reason,automatic_purchase_cost,automatic_approval)
 values('candidate-test','Candidate parity fixture',true,false);
insert into private.stockflow_customers(id,name,tally_key,created_by_email)
 values('ca000000-0000-4000-8000-000000000001','Candidate customer','candidate-customer','candidate-test');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
 values('candidate-test','placed','ca000000-0000-4000-8000-000000000001','candidate-test');
insert into private.stockflow_orders(id,order_number,customer_id,customer_name,source,status,created_by_email,updated_by_email,idempotency_key)
 values('ca000000-0000-4000-8000-000000000002','CANDIDATE-TEST','ca000000-0000-4000-8000-000000000001','Candidate customer','phone','delivered','candidate-test','candidate-test','candidate-fixture');
insert into private.stockflow_equipment_installations(id,order_id,tally_key,item_name,status,scheduled_date,serial_number,created_by_email,completed_at)
 select ('ca000000-0000-4000-8000-00000000000'||i)::uuid,'ca000000-0000-4000-8000-000000000002','candidate-instrument-'||i,'Candidate instrument '||i,'completed',
 private.stockflow_economic_business_date()-90,'CANDIDATE-'||i,'candidate-test',now()-interval '90 days' from generate_series(3,4) i;

do $fixture$
declare d date:=(date_trunc('month',private.stockflow_economic_business_date())-interval '1 month')::date;
 p1 uuid:='ca000000-0000-4000-8000-000000000011'; p2 uuid:='ca000000-0000-4000-8000-000000000012';
 g uuid:='ca000000-0000-4000-8000-000000000013'; s record; verification uuid; catalog uuid;
begin
 insert into private.stockflow_economic_targets(id,kind,name,company_id,customer_id,customer_source_id,site_id,model_id,installation_id,effective_from,approval,created_by)
 values(p1,'placement','Candidate first','candidate-test','ca000000-0000-4000-8000-000000000001','placed','site','model-1','ca000000-0000-4000-8000-000000000003',d-1,'approved','candidate-test'),
 (p2,'placement','Candidate second','candidate-test','ca000000-0000-4000-8000-000000000001','placed','site','model-2','ca000000-0000-4000-8000-000000000004',d-1,'approved','candidate-test'),
 (g,'group','Candidate group','candidate-test','ca000000-0000-4000-8000-000000000001','placed','site','group',null,d-1,'approved','candidate-test');
 insert into private.stockflow_economic_group_members(group_id,placement_id,effective_from) values(g,p1,d-1);
 insert into private.stockflow_economic_mappings(company_id,model_id,product_id,target_id,effect,effective_from,reason,verified_by)
 values('candidate-test','model-1','fifo',p1,'include',d-1,'FIFO reagent','candidate-test'),
 ('candidate-test','model-1','split',p1,'include',d-1,'Shared reagent','candidate-test'),
 ('candidate-test','model-2','split',p2,'include',d-1,'Shared reagent','candidate-test');
 insert into private.stockflow_economic_allocations(company_id,customer_source_id,site_id,product_id,effective_from,shares,reason,verified_by)
 values('candidate-test','placed','site','split',d-1,jsonb_build_array(jsonb_build_object('targetId',p1,'basisPoints',3333),jsonb_build_object('targetId',p2,'basisPoints',6667)),'Split with signed rounding','candidate-test');
 insert into private.stockflow_economic_item_catalogs(company_id,source_version,observed_at,content)
 values('candidate-test','fixture',d-1,jsonb_build_object('groups',jsonb_build_array(jsonb_build_object('id','cg','name','Candidate group')),
 'products',jsonb_build_array(jsonb_build_object('id','group-only','name','Group reagent','unit','pack','groupId','cg')))) returning id into catalog;
 insert into private.stockflow_economic_item_group_mappings(company_id,model_id,group_id,target_id,catalog_id,effect,effective_from,reason,verified_by)
 values('candidate-test','model-1','cg',p1,catalog,'include',d-1,'Group-only product dependency','candidate-test');
 for s in select * from (values
  ('instrument-p1','purchase','instrument-1',null,-2,1::numeric,20000,null),
  ('instrument-p2','purchase','instrument-2',null,-2,1,25000,null),
  ('instrument-sale','sale','instrument-1','placed',0,1,10000,null),
  ('instrument-return','return','instrument-1','placed',15,-0.5,-4000,'instrument-sale'),
  ('instrument-credit','credit','instrument-1','placed',16,0,-1000,'instrument-sale'),
  ('fifo-p1','purchase','fifo',null,1,2,200,null),
  ('fifo-p2','purchase','fifo',null,2,10,3000,null),
  ('fifo-early','sale','fifo','unplaced',3,2,1000,null),
  ('fifo-late','sale','fifo','placed',4,1,1000,null),
  ('foc','sale','fifo','placed',5,1,0,null),
  ('manual','sale','fifo','placed',6,1,1200,null),
  ('split-p','purchase','split',null,1,10,1001,null),
  ('split-sale','sale','split','placed',7,3,10001,null),
  ('split-return','return','split','placed',8,-1,-3000,'split-sale'),
  ('split-credit','credit','split','placed',9,0,-100,'split-sale'),
  ('supplier-p','purchase','supplier-only',null,1,3,600,null),
  ('supplier-return','purchase_return','supplier-only',null,2,-1,-200,null),
  ('supplier-consumption','sale','supplier-only','unplaced',3,1,400,null),
  ('group-p','purchase','group-only',null,1,3,750,null),
  ('group-early','sale','group-only','unplaced',2,1,500,null),
  ('group-sale','sale','group-only','placed',3,1,500,null),
  ('review-only','sale','unmapped','unplaced',4,1,0,null),
  ('verification-only','sale','unmapped','unplaced',4,1,50,null),
  ('unmapped-placed','sale','unmapped','placed',4,1,50,null)
 ) x(source,kind,product,customer,day,qty,amount,original) loop
  perform pg_temp.candidate_fixture_line(s.source,s.kind,s.product,s.customer,d+s.day,s.qty,s.amount,s.original);
 end loop;
 insert into private.stockflow_economic_acquisition_links(target_id,purchase_line_id,company_id,source_id,line_key,actor,reason)
 select p1,id,'candidate-test','instrument-p1','1','candidate-test','Verified purchase' from candidate_fixture_lines where source='instrument-p1:1'
 union all select p2,id,'candidate-test','instrument-p2','1','candidate-test','Verified purchase' from candidate_fixture_lines where source='instrument-p2:1';
 insert into private.stockflow_economic_instrument_billings(target_id,source_line_id,company_id,source_id,line_key,actor,reason)
 select p1,id,'candidate-test','instrument-sale','1','candidate-test','Verified billing' from candidate_fixture_lines where source='instrument-sale:1';
 insert into private.stockflow_economic_events(target_id,kind,amount_paise,effective_date,request_id,actor,reason)
 values(p1,'capital',20000,d-2,'candidate-capital-1','candidate-test','Acquisition'),(p2,'capital',25000,d-2,'candidate-capital-2','candidate-test','Acquisition');
 insert into private.stockflow_economic_line_reviews(source_line_id,foc_reason,reason,actor)
 select id,'training','Reviewed FOC','candidate-test' from candidate_fixture_lines where source in ('foc:1','review-only:1');
 insert into private.stockflow_economic_cost_verifications(sale_line_id,evidence_reference,actor)
 select id,'Verified manual cost','candidate-test' from candidate_fixture_lines where source='manual:1' returning id into verification;
 insert into private.stockflow_economic_cost_links(sale_line_id,purchase_line_id,verification_id,quantity,cost_paise,evidence_reference,verified_by)
 select sale_line.id,purchase_line.id,verification,1,300,'Manual purchase evidence','candidate-test'
 from candidate_fixture_lines sale_line,candidate_fixture_lines purchase_line where sale_line.source='manual:1' and purchase_line.source='fifo-p2:1';
 insert into private.stockflow_economic_cost_verifications(sale_line_id,evidence_reference,actor)
 select id,'Review without available purchase','candidate-test' from candidate_fixture_lines where source='verification-only:1';
 perform pg_temp.candidate_fixture_line('superseded','sale','unmapped','unplaced',d+10,1,100);
 perform pg_temp.candidate_fixture_line('superseded','sale','unmapped','unplaced',d+10,1,200,null,2);
 perform pg_temp.candidate_fixture_line('cancelled','sale','fifo','placed',d+10,1,100);
 perform pg_temp.candidate_fixture_line('cancelled','sale','fifo','placed',d+10,1,100,null,2,true);
 for s in select generate_series(1,100) n loop
  perform pg_temp.candidate_fixture_line('unmapped-'||s.n,'sale','unmapped','unplaced',d+11,1,101);
 end loop;
 insert into private.stockflow_economic_source_coverage(company_id,window_from,window_to,source_version)
 values('candidate-test',d-2,(d+interval '1 month')::date,'fixture');
end$fixture$;


create function pg_temp.detail_slim_assert(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'Slim detail targets: %',label; end if;
 raise notice 'PASS: %',label;
end $$;

create function pg_temp.detail_slim_strip(src text,start_marker text,end_marker text) returns text language plpgsql as $$
declare s integer:=strpos(src,start_marker); e integer;
begin
 if s=0 then raise exception 'Slim detail targets: marker not found: %',start_marker; end if;
 e:=strpos(substring(src from s),end_marker);
 if e=0 then raise exception 'Slim detail targets: marker not found: %',end_marker; end if;
 return substring(src from 1 for s-1)||substring(src from s+e-1);
end $$;

create function pg_temp.detail_slim_parity(roles text[],label text) returns void language plpgsql as $$
declare old_read jsonb; new_read jsonb; summary_read jsonb; old_target jsonb; summary_target jsonb; extra jsonb;
 old_ids jsonb; summary_ids jsonb; extra_ids jsonb;
begin
 old_read := private.stockflow_economic_workspace_detail(roles);
 new_read := private.stockflow_economic_workspace_detail_slim(roles);
 summary_read := private.stockflow_economic_workspace_read(roles,true);
 perform pg_temp.detail_slim_assert(new_read-'targets'-'targetExtras'-'sourceLines'-'exceptions'=old_read-'targets'-'sourceLines'-'exceptions',label||': all other detail values unchanged');
 perform pg_temp.detail_slim_assert(new_read->'sourceLines'='[]'::jsonb and new_read->'exceptions'='[]'::jsonb,label||': slim sourceLines and exceptions are empty arrays');
 perform pg_temp.detail_slim_assert(new_read->'targets'='[]'::jsonb,label||': detail targets empty');
 select coalesce(jsonb_agg(x->>'id' order by x->>'id'),'[]'::jsonb) into old_ids from jsonb_array_elements(old_read->'targets') x;
 select coalesce(jsonb_agg(x->>'id' order by x->>'id'),'[]'::jsonb) into summary_ids from jsonb_array_elements(summary_read->'targets') x;
 select coalesce(jsonb_agg(x->>'id' order by x->>'id'),'[]'::jsonb) into extra_ids from jsonb_array_elements(new_read->'targetExtras') x;
 perform pg_temp.detail_slim_assert(extra_ids=old_ids and extra_ids=summary_ids,label||': identical target IDs and multiplicities');
 for old_target in select value from jsonb_array_elements(old_read->'targets') loop
  select value into strict summary_target from jsonb_array_elements(summary_read->'targets') where value->>'id'=old_target->>'id';
  select value into strict extra from jsonb_array_elements(new_read->'targetExtras') where value->>'id'=old_target->>'id';
  perform pg_temp.detail_slim_assert(old_target=(summary_target-'monthlyGp'-'provisionalPaybackMonths')||jsonb_build_object('itemBreakdown',extra->'itemBreakdown'),label||': exact reconstructed target '||(old_target->>'id'));
  perform pg_temp.detail_slim_assert(extra-'id'-'itemBreakdown'='{}'::jsonb,label||': extras contain only id and itemBreakdown');
 end loop;
end $$;

do $test$
declare
 run_before uuid; open_id bigint; initial jsonb; after_read jsonb; group_before jsonb;
 d date := (date_trunc('month',private.stockflow_economic_business_date())-interval '1 month')::date;
 old_source text; new_source text; return_marker text := ' return result||jsonb_build_object(';
 denied_role text; gw_detail jsonb; gw_slim jsonb;
begin
 run_before := private.stockflow_rebuild_instrument_economics('detail-slim-parity');
 insert into private.stockflow_economic_import_exceptions(company_id,source_id,reason,evidence)
 values('candidate-test','detail-slim-open','detail-slim-test','{}') returning id into open_id;
 initial := private.stockflow_economic_workspace_detail(array['management']);
 perform pg_temp.detail_slim_assert((select count(*)=3 from jsonb_array_elements(initial->'targets') t where t->>'companyId'='candidate-test'), 'fixture has two placements and a group');
 perform pg_temp.detail_slim_assert(exists(select 1 from jsonb_array_elements(initial->'targets') t where t->>'id'='ca000000-0000-4000-8000-000000000013' and t->>'kind'='group' and jsonb_array_length(t->'itemBreakdown')>0), 'fixture group has item lines');
 perform pg_temp.detail_slim_assert(exists(select 1 from jsonb_array_elements(initial->'targets') t where t->>'id'='ca000000-0000-4000-8000-000000000012' and jsonb_array_length(t->'itemBreakdown')>0), 'fixture placement has item lines');

 -- P1: complete JSONB equality, including generation, role flags and every money string.
 perform pg_temp.detail_slim_parity(array['management'],'P1 management');
 perform pg_temp.detail_slim_parity(array['administrator'],'P1 administrator');
 perform pg_temp.detail_slim_parity(array['accounts'],'P1 accounts');
 perform pg_temp.detail_slim_parity(array['management','accounts'],'P1 management/accounts');

 -- P2: each mutation is visible immediately, without rebuilding the generation.
 insert into private.stockflow_economic_import_exception_acks(exception_id,action_id,acknowledged_by,reason)
 values(open_id,extensions.gen_random_uuid(),'detail-slim@test.local','Historical issue reviewed');
 perform pg_temp.detail_slim_assert(not private.stockflow_economic_import_exception_open(open_id),'P2 exception acknowledged');
 after_read := private.stockflow_economic_workspace_detail_slim(array['management']);
 perform pg_temp.detail_slim_assert((after_read->>'todoCount')::bigint=(initial->>'todoCount')::bigint-1,'P2 acknowledgement removes one todo');
 perform pg_temp.detail_slim_parity(array['management'],'P2 after acknowledgement');

 update private.stockflow_economic_targets set name='Candidate second edited',version=version+1 where id='ca000000-0000-4000-8000-000000000012';
 perform pg_temp.detail_slim_parity(array['management'],'P2 after target edit');

 -- Mappings are append-only: a later effective date supersedes the fixture's d-1 row.
 -- Same insert shape as economics_candidate_rebuild.sql and the app's set_mapping command.
 perform pg_temp.detail_slim_assert(private.stockflow_economic_mapping_effect('candidate-test','model-2','ca000000-0000-4000-8000-000000000012','split',d)='include','P2 original mapping is active');
 insert into private.stockflow_economic_mappings(company_id,model_id,product_id,target_id,effect,effective_from,reason,verified_by)
 values('candidate-test','model-2','split','ca000000-0000-4000-8000-000000000012','exclude',d,'Changed mapping without a rebuild','candidate-test');
 perform pg_temp.detail_slim_assert(private.stockflow_economic_mapping_effect('candidate-test','model-2','ca000000-0000-4000-8000-000000000012','split',d)='exclude','P2 appended mapping supersedes the original');
 perform pg_temp.detail_slim_parity(array['management'],'P2 after mapping change');

 select t->'itemBreakdown' into group_before from jsonb_array_elements(private.stockflow_economic_workspace_detail_slim(array['management'])->'targetExtras') t where t->>'id'='ca000000-0000-4000-8000-000000000013';
 -- The return/credit originated before membership, so owned must read the new membership now.
 insert into private.stockflow_economic_group_members(group_id,placement_id,effective_from)
 values('ca000000-0000-4000-8000-000000000013','ca000000-0000-4000-8000-000000000012',d+8);
 perform pg_temp.detail_slim_parity(array['management'],'P2 after group membership');
 after_read := private.stockflow_economic_workspace_detail_slim(array['management']);
 perform pg_temp.detail_slim_assert((select t->'itemBreakdown' is distinct from group_before from jsonb_array_elements(after_read->'targetExtras') t where t->>'id'='ca000000-0000-4000-8000-000000000013'),'P2 group breakdown reflects new ownership without rebuilding');
 perform pg_temp.detail_slim_assert((after_read->>'generation')::uuid=run_before and (select id from private.stockflow_economic_runs where active)=run_before,'P2 same generation after every edit');

 -- P3 and structural preservation checks against the actual installed bodies.
 select replace(prosrc,chr(13),'') into new_source from pg_proc where oid='private.stockflow_economic_workspace_detail_slim(text[])'::regprocedure;
 select replace(prosrc,chr(13),'') into old_source from pg_proc where oid='private.stockflow_economic_workspace_detail(text[])'::regprocedure;
 perform pg_temp.detail_slim_assert(strpos(new_source,'stockflow_economic_covered(')=0,'P3 no coverage gate in slim detail');
 -- sourceLines and exceptions are the only intended differences (now empty arrays); everything else is byte for byte.
 perform pg_temp.detail_slim_assert(
  pg_temp.detail_slim_strip(pg_temp.detail_slim_strip(substring(new_source from strpos(new_source,return_marker)),'  ''sourceLines'',''[]''::jsonb,','  ''sourceDocumentExclusionCount'''),'  ''exceptions'',''[]''::jsonb,','  ''leakage'',case when p_summary')
  =pg_temp.detail_slim_strip(pg_temp.detail_slim_strip(substring(old_source from strpos(old_source,return_marker)),'  ''sourceLines'',case when p_summary','  ''sourceDocumentExclusionCount'''),'  ''exceptions'',case when p_summary','  ''leakage'',case when p_summary'),'all non-target expressions preserved byte for byte except empty sourceLines and exceptions');
 perform pg_temp.detail_slim_assert((select n.provolatile='s' and n.provolatile=o.provolatile and n.prosecdef=o.prosecdef and n.proconfig=o.proconfig and n.prolang=o.prolang from pg_proc n,pg_proc o where n.oid='private.stockflow_economic_workspace_detail_slim(text[])'::regprocedure and o.oid='private.stockflow_economic_workspace_detail(text[])'::regprocedure),'function language, STABLE, search_path and security preserved');
 foreach denied_role in array array['anon','authenticated','service_role'] loop
  perform pg_temp.detail_slim_assert(not has_function_privilege(denied_role,'private.stockflow_economic_workspace_detail_slim(text[])','execute') and not has_function_privilege(denied_role,'private.stockflow_economic_workspace_detail(text[])','execute'),'no direct execute for '||denied_role);
 end loop;
 perform pg_temp.detail_slim_assert(not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in ('private.stockflow_economic_workspace_detail_slim(text[])'::regprocedure,'private.stockflow_economic_workspace_detail(text[])'::regprocedure) and a.grantee=0 and a.privilege_type='EXECUTE'),'no PUBLIC execute');

 -- P4: the gateway routes 'detail' to the unchanged function and 'detail_slim' to the slim one.
 gw_detail := public.stockflow_economics_gateway('detail-slim-key','detail-slim-manager@test.local','get_instrument_economics','{"view":"detail"}');
 gw_slim := public.stockflow_economics_gateway('detail-slim-key','detail-slim-manager@test.local','get_instrument_economics','{"view":"detail_slim"}');
 perform pg_temp.detail_slim_assert(gw_detail=private.stockflow_economic_workspace_detail(array['management']),'P4 gateway detail returns the unchanged detail');
 perform pg_temp.detail_slim_assert(gw_slim=private.stockflow_economic_workspace_detail_slim(array['management']) and jsonb_typeof(gw_slim->'targetExtras')='array' and gw_slim->'targets'='[]'::jsonb and gw_slim->>'readView'='detail','P4 gateway detail_slim returns the slim detail');
 perform pg_temp.detail_slim_assert(jsonb_array_length(gw_detail->'targets')>0 and not (gw_detail ? 'targetExtras'),'P4 gateway detail still carries full targets and no targetExtras');
 perform pg_temp.detail_slim_assert(jsonb_array_length(gw_detail->'sourceLines')>0 and jsonb_array_length(gw_detail->'exceptions')>0,'P4 gateway detail still returns sourceLines and exceptions when the fixture has them');
 perform pg_temp.detail_slim_assert((public.stockflow_economics_gateway('detail-slim-key','detail-slim-manager@test.local','get_instrument_economics','{"view":"summary"}')->>'readView')='summary','P4 gateway summary unchanged');
 begin
  perform public.stockflow_economics_gateway('detail-slim-key','detail-slim-manager@test.local','get_instrument_economics','{"view":"bogus"}');
  perform pg_temp.detail_slim_assert(false,'P4 unknown view refused');
 exception when sqlstate '22023' then
  raise notice 'PASS: P4 unknown view refused';
 end;
end $test$;
rollback;
