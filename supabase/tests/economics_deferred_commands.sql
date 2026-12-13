-- Only the disposable local replay database: financial fixtures roll back.
begin isolation level repeatable read;
create function pg_temp.ec_assert(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message;end if;end$$;
create function pg_temp.ec_publish() returns integer language plpgsql as $$
begin
 -- Exercise the three-minute maximum debounce without sleeping or updating requests.
 insert into private.stockflow_economic_rebuild_requests(requested_at,affects_figures)
 values(clock_timestamp()-interval '4 minutes',false);
 return private.stockflow_run_pending_economic_rebuild();
end$$;
create function pg_temp.ec_command(action text,payload jsonb default '{}') returns jsonb language sql as $$
 select public.stockflow_economics_gateway('ec-test-key','ec-management@test.local',action,
  payload||jsonb_build_object('idempotencyKey',extensions.gen_random_uuid()::text));
$$;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('ec-test-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,status) values('ec-management@test.local','management','active');
insert into private.stockflow_customers(id,name,tally_key,created_by_email)
 values('ec000000-0000-4000-8000-000000000001','EC customer','ec-customer','test');
insert into private.stockflow_orders(id,order_number,customer_id,customer_name,source,status,created_by_email,updated_by_email,idempotency_key)
 values('ec000000-0000-4000-8000-000000000002','EC-ORDER','ec000000-0000-4000-8000-000000000001','EC customer','phone','delivered','test','test','ec-order-fixture');
insert into private.stockflow_equipment_installations(id,order_id,tally_key,item_name,status,scheduled_date,serial_number,created_by_email,completed_at)
 values('ec000000-0000-4000-8000-000000000003','ec000000-0000-4000-8000-000000000002','ec-equipment','EC instrument','completed',private.stockflow_economic_business_date()-60,'EC-SERIAL','test',now());
insert into private.stockflow_economic_policy_versions(attractive_months,review_months,exception_months,actor,reason,automatic_approval)
 values(24,36,48,'test','EC explicit policy fixture',true);

do $test$
declare runs bigint; generation uuid; response jsonb; payload jsonb; placement uuid; groups uuid[]:='{}';
 target uuid; action text; old_definition text; anchor text:='return run;'; audit jsonb; before_attempts integer;
begin
 perform pg_temp.ec_assert((select not defer_commands from private.stockflow_economic_rebuild_settings),'Switch defaults off');
 select count(*) into runs from private.stockflow_economic_runs;
 response:=pg_temp.ec_command('rebuild');
 perform pg_temp.ec_assert((select count(*) from private.stockflow_economic_runs)=runs+1,'Switch off keeps inline rebuild');
 perform pg_temp.ec_assert(not exists(select 1 from private.stockflow_economic_rebuild_requests),'Switch off does not enqueue');
 update private.stockflow_economic_rebuild_settings set defer_commands=true;
 select id into generation from private.stockflow_economic_runs where active;
 select count(*) into runs from private.stockflow_economic_runs;
 payload:=jsonb_build_object('kind','group','name','EC group','companyId','ec-company',
  'customerId','ec000000-0000-4000-8000-000000000001','customerSourceId','ec-customer',
  'siteId','ec-site','modelId','ec-model','effectiveFrom',private.stockflow_economic_business_date()-30,'capitalPaise','0');
 for i in 1..2 loop
  response:=pg_temp.ec_command('create_target',payload);
  groups:=array_append(groups,(response->>'entityId')::uuid);
  perform pg_temp.ec_assert(response->>'generation'=generation::text,'Save returns current generation');
 end loop;
 response:=pg_temp.ec_command('create_target',payload||jsonb_build_object('kind','placement','name','EC placement',
  'installationId','ec000000-0000-4000-8000-000000000003','capitalPaise','24000000','capitalEvidence','EC purchase evidence'));
 placement:=(response->>'entityId')::uuid;
 response:=pg_temp.ec_command('set_expectation',jsonb_build_object('targetId',placement,
  'effectiveFrom',private.stockflow_economic_business_date()-30,'monthlyRevenuePaise','2000000',
  'monthlyGpPaise','1000000','reason','EC expected contribution'));
 perform pg_temp.ec_assert((select count(*) from private.stockflow_economic_runs)=runs,'Deferred saves leave runs unchanged');
 perform pg_temp.ec_assert((select count(*)=4 from private.stockflow_economic_rebuild_requests),'Every save enqueues');
 perform pg_temp.ec_assert((select count(*)=1 from private.stockflow_economic_auto_approval_queue),'Automatic approval queued');
 perform pg_temp.ec_assert((select approval='proposed' from private.stockflow_economic_targets where id=placement),'No early automatic approval');
 perform pg_temp.ec_assert(not(response?'autoApproved'),'Receipt does not claim early approval');
 response:=public.stockflow_economics_gateway('ec-test-key','ec-management@test.local','get_instrument_economics','{"view":"summary"}');
 perform pg_temp.ec_assert(exists(select 1 from jsonb_array_elements(response->'targets') t where t->>'id'=placement::text),
  'New placement without results remains in the live summary');
 foreach action in array array['approve_target','record_capital','review_acquisition','claim_recovery','create_case','update_case'] loop
  begin
   perform pg_temp.ec_command(action,jsonb_build_object('targetId',groups[1],'opportunityProductId','ec-product','status','recovered'));
   raise exception 'Expected stale-figures refusal for %',action;
  exception when sqlstate 'PT409' then
   perform pg_temp.ec_assert(sqlerrm='Figures are updating. Try again in a minute.','Exact stale message for '||action);
  end;
 end loop;
 perform pg_temp.ec_assert(private.stockflow_run_pending_economic_rebuild()=0,'Newest request debounce');
 perform pg_temp.ec_assert(pg_temp.ec_publish()=1,'Oldest request forces publication');
 perform pg_temp.ec_assert((select count(*) from private.stockflow_economic_runs)=runs+2,'Publish plus one post-approval rebuild');
 perform pg_temp.ec_assert(not exists(select 1 from private.stockflow_economic_rebuild_requests),'Captured requests consumed');
 perform pg_temp.ec_assert(not exists(select 1 from private.stockflow_economic_auto_approval_queue),'Captured approvals consumed');
 perform pg_temp.ec_assert((select approval='approved' from private.stockflow_economic_targets where id=placement),'Worker approves eligible placement');
 select a.payload into audit from private.stockflow_economic_audit a
 where a.entity_id=placement and a.action='approve_target' and a.actor='ec-management@test.local';
 perform pg_temp.ec_assert(audit->>'automatic'='true' and audit->>'triggeredBy'='set_expectation'
  and audit->>'decision'='approved' and audit->>'targetId'=placement::text
  and audit->>'reason'='Automatic: payback 24.0 months within the 24-month limit'
  and audit->'approvalExpectationId'=audit->'approvalPreview'->'expectationId'
  and audit->'approvalPolicyId'=audit->'approvalPreview'->'policyId'
  and audit->'approvedNetInvestmentPaise'=audit->'approvalPreview'->'netInvestmentPaise',
  'Original auto-approval actor, trigger and frozen audit payload');
 -- An approval requests a refresh, but cannot invalidate the next financial approval.
 foreach target in array groups loop
  perform pg_temp.ec_command('approve_target',jsonb_build_object('targetId',target,'decision','approved',
   'expectedVersion',(select version from private.stockflow_economic_targets where id=target),
   'expectedGeneration',(select id from private.stockflow_economic_runs where active),'reason','EC manual decision'));
 end loop;
 perform pg_temp.ec_assert((select count(*)=2 from private.stockflow_economic_targets where id=any(groups) and approval='approved'),'Two approvals in a row');
 perform pg_temp.ec_assert(not exists(select 1 from private.stockflow_economic_rebuild_requests where affects_figures),'Approval is not a figures blocker');
 perform pg_temp.ec_assert(pg_temp.ec_publish()=1,'Approval refresh publishes');

 -- Insert AFTER the captured-ID read, inside the real rebuild. It must survive.
 old_definition:=replace(pg_get_functiondef('private.stockflow_rebuild_instrument_economics(text)'::regprocedure),chr(13),'');
 perform pg_temp.ec_assert((length(old_definition)-length(replace(old_definition,anchor,'')))/length(anchor)=1,'Unique test injection anchor');
 execute replace(old_definition,anchor,$inject$insert into private.stockflow_economic_rebuild_requests(company_id) values('ec-late'); return run;$inject$);
 perform pg_temp.ec_assert(pg_temp.ec_publish()=1,'Publication with a late request');
 perform pg_temp.ec_assert((select count(*)=1 from private.stockflow_economic_rebuild_requests where company_id='ec-late'),'Worker deletes only captured IDs');
 execute old_definition;
 perform pg_temp.ec_assert(pg_temp.ec_publish()=1,'Late request publishes next time');

 -- Serialization failures abort the transaction, preserving the retry budget.
 select attempts into before_attempts from private.stockflow_economic_rebuild_worker_state;
 execute replace(old_definition,anchor,$inject$raise exception 'EC serialization' using errcode='40001'; return run;$inject$);
 begin
  perform pg_temp.ec_publish();
  raise exception 'Expected serialization failure';
 exception when serialization_failure then null;
 end;
 perform pg_temp.ec_assert((select attempts=before_attempts from private.stockflow_economic_rebuild_worker_state),'Serialization does not spend attempts');
 execute replace(old_definition,anchor,$inject$raise exception 'EC failure' using errcode='22023'; return run;$inject$);
 insert into private.stockflow_economic_rebuild_requests(company_id,requested_at) values('ec-failure',clock_timestamp()-interval '31 seconds');
 for i in 1..3 loop
  perform pg_temp.ec_assert(private.stockflow_run_pending_economic_rebuild()=0,'Contained failure');
 end loop;
 perform pg_temp.ec_assert((select attempts=3 from private.stockflow_economic_rebuild_worker_state),'Three failures pause');
 perform pg_temp.ec_assert(private.stockflow_economic_pending_status()->>'state'='paused','Paused read state');
 begin
  perform pg_temp.ec_command('approve_target',jsonb_build_object('targetId',groups[1]));
  raise exception 'Expected paused-figures refusal';
 exception when sqlstate 'PT409' then
  perform pg_temp.ec_assert(sqlerrm='Figures stopped updating. Tell the administrator before approving.','Exact paused message for approve_target');
 end;
 execute old_definition;
 perform pg_temp.ec_assert(private.stockflow_run_pending_economic_rebuild()=0,'Paused requests do not spin');
 perform private.stockflow_request_economic_rebuild('ec-new');
 perform pg_temp.ec_assert(private.stockflow_economic_pending_status()->>'state'='ok','New request recovers pause');
 perform pg_temp.ec_assert(pg_temp.ec_publish()=1,'New request retries successfully');
 perform pg_temp.ec_assert(private.stockflow_economic_pending_status()->>'pendingSince' is null,'Fresh pendingSince cleared');

 -- Existing public/private execute contracts are unchanged; all new surfaces private.
 perform pg_temp.ec_assert(has_function_privilege('service_role','public.stockflow_economics_gateway(text,text,text,jsonb)','execute'),'Gateway service grant');
 perform pg_temp.ec_assert(has_function_privilege('service_role','public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)','execute'),'Inner gateway service grant');
 foreach action in array array['anon','authenticated','service_role'] loop
  perform pg_temp.ec_assert(not has_table_privilege(action,'private.stockflow_economic_rebuild_requests','select,insert,update,delete'),'Private requests for '||action);
  perform pg_temp.ec_assert(not has_table_privilege(action,'private.stockflow_economic_auto_approval_queue','select,insert,update,delete'),'Private approvals for '||action);
  perform pg_temp.ec_assert(not has_function_privilege(action,'private.stockflow_run_pending_economic_rebuild()','execute'),'Private worker for '||action);
  perform pg_temp.ec_assert(not has_function_privilege(action,'private.stockflow_request_economic_rebuild(text)','execute'),'Private enqueue for '||action);
 end loop;
end $test$;
rollback;

-- Two independent sessions; no financial-history trigger bypasses.
create extension if not exists dblink with schema public;
do $race$
declare value jsonb; published integer; worker_pid integer; attempt integer; generation uuid; original text;
begin
 perform public.dblink_connect('ec_worker','dbname='||current_database()||' user='||current_user);
 perform public.dblink_connect('ec_save','dbname='||current_database()||' user='||current_user);
 perform public.dblink_exec('ec_worker','begin isolation level repeatable read');
 perform public.dblink_exec('ec_save','begin');
 perform public.dblink_exec('ec_save',$sql$set local statement_timeout='1s';
  update private.stockflow_economic_rebuild_settings set defer_commands=true;
  update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('ec-race-key','sha256'),'hex') where name='orders';
  insert into public.stockflow_members(email,role,status) values('ec-race@test.local','management','active');$sql$);
 perform * from public.dblink('ec_worker',$sql$select pg_advisory_xact_lock(hashtextextended('instrument-economics-rebuild-v1',0))$sql$) as t(locked text);
 select response into value from public.dblink('ec_save',$sql$select public.stockflow_economics_gateway(
  'ec-race-key','ec-race@test.local','rebuild','{"idempotencyKey":"ec-race-save-command"}')$sql$) as t(response jsonb);
 if value->>'ok' is distinct from 'true' then raise exception 'Save behind rebuild lock failed';end if;
 perform * from public.dblink('ec_save',$sql$select private.stockflow_request_economic_rebuild('ec-race-import')$sql$) as t(requested text);
 select response into value from public.dblink('ec_save',$sql$select jsonb_build_object('count',count(*)) from private.stockflow_economic_rebuild_requests$sql$) as t(response jsonb);
 if (value->>'count')::integer<>2 then raise exception 'Concurrent save/import requests lost';end if;
 perform public.dblink_exec('ec_worker','rollback');
 select response into value from public.dblink('ec_save',$sql$select jsonb_build_object('count',count(*)) from private.stockflow_economic_rebuild_requests$sql$) as t(response jsonb);
 if (value->>'count')::integer<>2 then raise exception 'Requests did not survive release of rebuild lock';end if;
 perform public.dblink_exec('ec_save','rollback');
 -- Pause an actual repeatable-read worker after publication but before deletion.
 -- The concurrent save commits while the worker is gated; its ID must survive.
 select pg_get_functiondef('private.stockflow_rebuild_instrument_economics(text)'::regprocedure) into original;
 perform public.dblink_exec('ec_worker','begin isolation level repeatable read');
 perform public.dblink_exec('ec_worker',replace(original,'return run;',
  $gate$perform pg_advisory_xact_lock(hashtextextended('ec-publication-gate',0)); return run;$gate$));
 perform public.dblink_exec('ec_worker',$sql$insert into private.stockflow_economic_rebuild_requests(company_id,requested_at)
  values('ec-race-seed',clock_timestamp()-interval '31 seconds')$sql$);
 select pid into worker_pid from public.dblink('ec_worker','select pg_backend_pid()') as t(pid integer);
 perform pg_advisory_lock(hashtextextended('ec-publication-gate',0));
 perform public.dblink_send_query('ec_worker','select private.stockflow_run_pending_economic_rebuild()');
 for attempt in 1..500 loop
  exit when exists(select 1 from pg_locks where pid=worker_pid and not granted and locktype='advisory');
  perform pg_sleep(0.01);
 end loop;
 if not exists(select 1 from pg_locks where pid=worker_pid and not granted and locktype='advisory') then
  raise exception 'Worker failed to reach publication gate';
 end if;
 -- Direct import requests require no settings, actor or gateway-key changes.
 perform public.dblink_exec('ec_save',$sql$set statement_timeout='1s'$sql$);
 perform * from public.dblink('ec_save',$sql$select private.stockflow_request_economic_rebuild('ec-during-publication')$sql$) as t(requested text);
 perform pg_advisory_unlock(hashtextextended('ec-publication-gate',0));
 select result into published from public.dblink_get_result('ec_worker') as t(result integer);
 perform * from public.dblink_get_result('ec_worker') as t(result integer);
 if published<>1 then raise exception 'Actual worker did not publish';end if;
 perform public.dblink_exec('ec_worker',original);
 perform public.dblink_exec('ec_worker','commit');
 if exists(select 1 from private.stockflow_economic_rebuild_requests where company_id='ec-race-seed')
  or not exists(select 1 from private.stockflow_economic_rebuild_requests where company_id='ec-during-publication') then
  raise exception 'Actual worker lost a concurrent committed request or retained its captured request';
 end if;
 delete from private.stockflow_economic_rebuild_requests where company_id='ec-during-publication';
 perform public.dblink_disconnect('ec_worker');
 perform public.dblink_disconnect('ec_save');
exception when others then
 perform pg_advisory_unlock(hashtextextended('ec-publication-gate',0));
 if 'ec_worker'=any(public.dblink_get_connections()) then perform public.dblink_disconnect('ec_worker');end if;
 if 'ec_save'=any(public.dblink_get_connections()) then perform public.dblink_disconnect('ec_save');end if;
 raise;
end $race$;
