-- Disposable usage fixtures; no writes survive this transaction.
begin;
set local statement_timeout='120s';
create function pg_temp.usage_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Usage: %',label; end if; end $$;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('usage-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,roles,status) values
 ('usage-manager@test.local','management',array['management'],'active'),
 ('usage-ops@test.local','operations',array['operations'],'active'),
 ('usage-suspended@test.local','operations',array['operations'],'suspended');

do $test$
declare batch jsonb; bad jsonb; e jsonb; report jsonb; before_commands bigint; before_rows bigint;
 sid uuid:='00000000-0000-0000-0000-000000000001'; email text; old_id bigint; kept_id bigint; deleted integer;
begin
 batch:=jsonb_build_object('sessionId',sid,'device','phone','events',jsonb_build_array(
  jsonb_build_object('kind','session','screen','home','at',now(),'detail','{}'::jsonb),
  jsonb_build_object('kind','screen','screen','orders','at',now(),'detail','{}'::jsonb),
  jsonb_build_object('kind','search','screen','orders','at',now(),'detail',jsonb_build_object('length',3,'results',0,'text','Lab'))));
 select count(*) into before_commands from private.stockflow_command_results;
 perform pg_temp.usage_assert(public.stockflow_usage_gateway('usage-key',' USAGE-OPS@test.local ','record_usage',batch)='{"accepted":3}'::jsonb,'operations batch accepted');
 perform pg_temp.usage_assert((select count(*) from private.stockflow_command_results)=before_commands,'command results unchanged');
 perform pg_temp.usage_assert((select count(*) from private.stockflow_usage_events where actor_email='usage-ops@test.local')=3,'three rows');
 raise notice 'PASS U1';

 begin
  perform public.stockflow_usage_gateway('usage-key','usage-ops@test.local','get_usage_summary','{}');
  raise exception 'Operations summary accepted';
 exception when sqlstate '42501' then perform pg_temp.usage_assert(sqlerrm='Usage view is restricted','operations summary denied'); end;
 report:=public.stockflow_usage_gateway('usage-key','usage-manager@test.local','get_usage_summary','{}');
 perform pg_temp.usage_assert((select array_agg(k order by k) from jsonb_object_keys(report) k)=
  array['days','devices','errors','failedSearches','feedback','generatedAt','people','screens','slow'],'summary exact keys');
 raise notice 'PASS U2';

 foreach email in array array['usage-suspended@test.local','usage-unknown@test.local'] loop
  begin
   perform public.stockflow_usage_gateway('usage-key',email,'record_usage',batch);
   raise exception 'Inactive actor accepted';
  exception when sqlstate '42501' then perform pg_temp.usage_assert(sqlerrm in ('Active membership required','Usage recording is restricted'),'inactive denied'); end;
 end loop;
 raise notice 'PASS U3';

 for bad in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_set(batch,'{events,0,kind}','"unknown"'),
  jsonb_set(batch,'{events,0,screen}','"Orders"'),
  jsonb_set(batch,'{events}',(select jsonb_agg(batch->'events'->0) from generate_series(1,21))),
  batch||'{"extra":1}'::jsonb,
  jsonb_set(batch,'{events,2,detail,results}','1'),
  batch#-'{events,2,detail,text}',
  jsonb_set(batch,'{events}',jsonb_build_array(jsonb_build_object('kind','error','screen','orders','at',now(),'detail',jsonb_build_object('status',400,'path','/api/x?q=1')))),
  jsonb_set(batch,'{events,1,detail}','{"amountPaise":1}'),
  jsonb_set(batch,'{events}',jsonb_build_array(jsonb_build_object('kind','feedback','screen','orders','at',now(),'detail',jsonb_build_object('note',repeat('x',501)))))
 )) loop
  begin
   perform public.stockflow_usage_gateway('usage-key','usage-ops@test.local','record_usage',bad);
   raise exception 'Invalid batch accepted: %',bad;
  exception when sqlstate '22023' then perform pg_temp.usage_assert(sqlerrm='Invalid usage batch','strict validation'); end;
 end loop;
 raise notice 'PASS U4';

 bad:=jsonb_set(batch,'{events}',jsonb_build_array(jsonb_set(batch->'events'->0,'{at}','"2000-01-01T00:00:00Z"')));
 perform public.stockflow_usage_gateway('usage-key','usage-ops@test.local','record_usage',bad);
 perform pg_temp.usage_assert((select min(client_at)>=now()-interval '1 hour' from private.stockflow_usage_events where actor_email='usage-ops@test.local'),'past timestamp clamped');
 raise notice 'PASS U5';

 delete from private.stockflow_usage_events where actor_email='usage-ops@test.local';
 insert into private.stockflow_usage_events(client_at,actor_email,roles,session_id,device,kind,screen)
 select now(),'usage-ops@test.local',array['operations'],sid,'phone','session','home' from generate_series(1,600);
 select count(*) into before_rows from private.stockflow_usage_events;
 perform pg_temp.usage_assert(public.stockflow_usage_gateway('usage-key','usage-ops@test.local','record_usage',batch)='{"accepted":0}'::jsonb,'rate limit accepted zero');
 perform pg_temp.usage_assert((select count(*) from private.stockflow_usage_events)=before_rows,'rate limit inserted nothing');
 raise notice 'PASS U6';

 -- Isolate aggregation evidence from any earlier replay fixtures (rolled back).
 delete from private.stockflow_usage_events;
 perform public.stockflow_usage_gateway('usage-key','usage-ops@test.local','record_usage',batch);
 bad:=jsonb_set(batch,'{events}',jsonb_build_array(
  jsonb_set(batch->'events'->2,'{detail,text}','"lAB"'),
  batch->'events'->1,
  jsonb_set(batch->'events'->1,'{screen}','"home"'),
  jsonb_build_object('kind','slow','screen','orders','at',now(),'detail',jsonb_build_object('ms',3000,'path','/api/orders')),
  jsonb_build_object('kind','slow','screen','orders','at',now(),'detail',jsonb_build_object('ms',4000,'path','/api/orders')),
  jsonb_build_object('kind','slow','screen','orders','at',now(),'detail',jsonb_build_object('ms',9000,'path','/api/orders')),
  jsonb_build_object('kind','error','screen','orders','at',now(),'detail',jsonb_build_object('status',500,'path','client')),
  jsonb_build_object('kind','feedback','screen','orders','at',now(),'detail',jsonb_build_object('note','Useful'))));
 perform public.stockflow_usage_gateway('usage-key','usage-ops@test.local','record_usage',bad);
 bad:=jsonb_set(jsonb_set(batch,'{device}','"desktop"'),'{sessionId}','"00000000-0000-0000-0000-000000000002"');
 bad:=jsonb_set(bad,'{events}',jsonb_build_array(batch->'events'->0));
 perform public.stockflow_usage_gateway('usage-key','usage-manager@test.local','record_usage',bad);
 report:=private.stockflow_usage_summary_read();
 perform pg_temp.usage_assert(report#>>'{failedSearches,0,text}'='lab' and report#>>'{failedSearches,0,count}'='2','case insensitive failed searches');
 perform pg_temp.usage_assert(report#>>'{slow,0,medianMs}'='4000' and report#>>'{slow,0,maxMs}'='9000' and report#>>'{slow,0,count}'='3','slow median');
 perform pg_temp.usage_assert(report->'devices'='{"phone":1,"desktop":1}'::jsonb,'distinct sessions per device');
 perform pg_temp.usage_assert(report#>'{people,0,topScreens}'='["orders","home"]'::jsonb and report#>>'{people,0,screenOpens}'='3','top screens');
 perform pg_temp.usage_assert(jsonb_array_length(report->'people')=2 and report#>'{people,1,topScreens}'='[]'::jsonb,'actor without screen opens included');
 perform pg_temp.usage_assert(report#>>'{screens,0,opens}'='2' and report#>>'{screens,0,people}'='1','role screen counts');
 perform pg_temp.usage_assert(report#>>'{errors,0,status}'='500' and report#>>'{feedback,0,note}'='Useful','error and feedback');
 raise notice 'PASS U7';

 insert into private.stockflow_usage_events(received_at,client_at,actor_email,roles,session_id,device,kind,screen)
 values(now()-interval '181 days',now(),'usage-ops@test.local',array['operations'],sid,'phone','session','home') returning id into old_id;
 insert into private.stockflow_usage_events(received_at,client_at,actor_email,roles,session_id,device,kind,screen)
 values(now()-interval '179 days',now(),'usage-ops@test.local',array['operations'],sid,'phone','session','home') returning id into kept_id;
 deleted:=private.stockflow_usage_prune();
 perform pg_temp.usage_assert(deleted=1 and not exists(select 1 from private.stockflow_usage_events where id=old_id)
  and exists(select 1 from private.stockflow_usage_events where id=kept_id),'retention boundary');
 raise notice 'PASS U8';
end $test$;
rollback;
