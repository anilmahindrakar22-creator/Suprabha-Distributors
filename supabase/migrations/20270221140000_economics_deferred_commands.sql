begin;

-- Activation is a separate deploy step. Existing clients and command receipts stay valid.
alter table private.stockflow_economic_rebuild_settings
 add column defer_commands boolean not null default false;

-- Producers only INSERT; only the publisher consumes exact, snapshotted IDs.
-- A NULL company denotes a command that can affect more than one company.
create table private.stockflow_economic_rebuild_requests (
 id bigint generated always as identity primary key,
 company_id text,
 requested_at timestamptz not null default clock_timestamp(),
 affects_figures boolean not null default true
);
create table private.stockflow_economic_auto_approval_queue (
 request_id bigint primary key references private.stockflow_economic_rebuild_requests(id),
 target_id uuid not null references private.stockflow_economic_targets(id),
 actor text not null,
 trigger_action text not null check(trigger_action in
  ('set_expectation','record_capital','review_acquisition','link_instrument_billing'))
);
-- Only the worker writes this row; producers never contend on a status upsert.
create table private.stockflow_economic_rebuild_worker_state (
 id boolean primary key default true check(id),
 attempts integer not null default 0,
 request_ids bigint[] not null default '{}',
 reason text,
 since timestamptz
);
insert into private.stockflow_economic_rebuild_worker_state default values;
alter table private.stockflow_economic_rebuild_requests enable row level security;
alter table private.stockflow_economic_auto_approval_queue enable row level security;
alter table private.stockflow_economic_rebuild_worker_state enable row level security;
revoke all on private.stockflow_economic_rebuild_requests,
 private.stockflow_economic_auto_approval_queue,private.stockflow_economic_rebuild_worker_state
 from public,anon,authenticated,service_role;
revoke all on sequence private.stockflow_economic_rebuild_requests_id_seq
 from public,anon,authenticated,service_role;
create trigger no_update before update on private.stockflow_economic_rebuild_requests
 for each row execute function private.stockflow_economic_exception_ack_append_only();
create trigger no_update before update on private.stockflow_economic_auto_approval_queue
 for each row execute function private.stockflow_economic_exception_ack_append_only();

-- Carry outstanding import work across the cutover, without timestamp-based deletion.
insert into private.stockflow_economic_rebuild_requests(company_id,requested_at)
 select company_id,pending_since from private.stockflow_economic_rebuild_status
 where pending_since is not null;

create function pg_temp.economics_patch(signature text, old_text text, new_text text)
returns void language plpgsql as $$
declare definition text;
begin
 definition:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
  raise exception 'Unexpected deferred economics anchor in %: %',signature,old_text;
 end if;
 execute replace(definition,old_text,new_text);
end$$;

-- Every publisher, including inline imports/commands and the pruning job, excludes
-- every other publisher. The worker never takes the command/import writer lock.
select pg_temp.economics_patch('private.stockflow_rebuild_instrument_economics(text)',
 $old$perform pg_advisory_xact_lock(hashtextextended('instrument-economics-v1',0));$old$,
 $new$perform pg_advisory_xact_lock(hashtextextended('instrument-economics-rebuild-v1',0));$new$);
select pg_temp.economics_patch('private.stockflow_prune_economic_results(integer)',
 $old$if not pg_try_advisory_xact_lock(hashtextextended('instrument-economics-v1',0)) then return 0;end if;$old$,
 $new$if not pg_try_advisory_xact_lock(hashtextextended('instrument-economics-rebuild-v1',0)) then return 0;end if;$new$);

select pg_temp.economics_patch('private.stockflow_request_economic_rebuild(text)',
 $old$begin
 -- Imports already hold this lock. Direct requests must also serialize with publication
 -- so a request arriving during a rebuild cannot be cleared without its evidence being read.
 perform pg_advisory_xact_lock(hashtextextended('instrument-economics-v1',0));
 -- An inline command may have covered the old request before this new evidence arrived.
 -- Retaining that covered timestamp would let the worker discard the new request as covered too.
 update private.stockflow_economic_rebuild_status set pending_since=null
 where company_id=p_company and pending_since<(select r.created_at from private.stockflow_economic_runs r
  where r.active order by r.created_at desc limit 1);
 insert into private.stockflow_economic_rebuild_status(company_id,state,pending_since)
 values(p_company,'ok',clock_timestamp())
 on conflict(company_id) do update set
  pending_since=coalesce(stockflow_economic_rebuild_status.pending_since,clock_timestamp()),
  attempts=0,updated_at=clock_timestamp();
end$old$,
 $new$begin
 insert into private.stockflow_economic_rebuild_requests(company_id) values(p_company);
end$new$);

-- Derive freshness from the queue, not a mutable row shared by importer and worker.
-- A new request resets a pause even when it committed during the failing rebuild.
create function private.stockflow_economic_pending_status(p_company text default null)
returns jsonb language sql stable set search_path=pg_catalog,private as $$
 with pending as (
  select min(requested_at) pending_since from private.stockflow_economic_rebuild_requests
  where p_company is null or company_id is null or company_id=p_company
 ), failure as (
  select s.* from private.stockflow_economic_rebuild_worker_state s
  where s.attempts>0 and not exists(select 1 from private.stockflow_economic_rebuild_requests r
   where not (r.id=any(s.request_ids)))
 ), previous as (
  select s.* from private.stockflow_economic_rebuild_status s
  where p_company is null or s.company_id=p_company order by s.updated_at desc limit 1
 )
 select jsonb_build_object(
  'state',case when p.pending_since is not null then case when f.id then 'paused' else 'ok' end else coalesce(s.state,'ok') end,
  'pendingSince',p.pending_since,
  'reason',case when p.pending_since is not null then f.reason else s.reason end,
  'since',case when p.pending_since is not null then f.since else s.since end)
 from pending p left join failure f on true left join previous s on true;
$$;
revoke all on function private.stockflow_economic_pending_status(text) from public,anon,authenticated,service_role;
select pg_temp.economics_patch('private.stockflow_sales_coverage_read(text[])',
 $old$select jsonb_build_object('state',s.state,'since',s.since,'reason',s.reason,'pendingSince',s.pending_since) into rebuild
 from private.stockflow_economic_rebuild_status s where s.company_id=company;$old$,
 $new$select private.stockflow_economic_pending_status(company) into rebuild;$new$);
select pg_temp.economics_patch('public.stockflow_order_summary_gateway(text,text,text,jsonb)',
 $old$'economicsStatus',(select jsonb_build_object('state',r.state,'pendingSince',r.pending_since) from private.stockflow_economic_rebuild_status r order by r.updated_at desc limit 1)$old$,
 $new$'economicsStatus',private.stockflow_economic_pending_status()$new$);

select pg_temp.economics_patch('public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)',
 $old$declare item_catalog private.stockflow_economic_item_catalogs%rowtype;$old$,
 $new$declare defer_command boolean; rebuild_request bigint; item_catalog private.stockflow_economic_item_catalogs%rowtype;$new$);
select pg_temp.economics_patch('public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)',
 $old$key:=p_payload->>'idempotencyKey';replay:=private.begin_stockflow_command(actor,p_action,key,p_payload);if replay is not null then return replay;end if;$old$,
 $new$key:=p_payload->>'idempotencyKey';replay:=private.begin_stockflow_command(actor,p_action,key,p_payload);if replay is not null then return replay;end if;
 select s.defer_commands into defer_command from private.stockflow_economic_rebuild_settings s where s.id;
 -- Inline commands acquire publication ownership before target locks, avoiding a
 -- lock-order inversion with the worker's post-publication auto-approval phase.
 if not defer_command then
  perform pg_advisory_xact_lock(hashtextextended('instrument-economics-rebuild-v1',0));
 end if;
 -- These are all result/run-dependent validation paths in the command chain.
 -- Guard before target row locks or mutations; replay of an accepted save is safe.
 if defer_command and exists(select 1 from private.stockflow_economic_rebuild_requests where affects_figures)
  and (p_action in ('approve_target','review_acquisition','record_capital','claim_recovery')
   or (p_action='create_case' and nullif(p_payload->>'opportunityProductId','') is not null)
   or (p_action='update_case' and p_payload->>'status' in ('recovered','partially_recovered'))) then
  if private.stockflow_economic_pending_status()->>'state'='paused' then
   raise exception 'Figures stopped updating. Tell the administrator before approving.' using errcode='PT409';
  end if;
  raise exception 'Figures are updating. Try again in a minute.' using errcode='PT409';
 end if;$new$);
select pg_temp.economics_patch('public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)',
 $old$if p_action not in ('create_case','update_case','claim_recovery','set_item_areas') then run:=private.stockflow_rebuild_instrument_economics(actor);end if;
 item:=null; if p_action in ('set_expectation','record_capital','review_acquisition','link_instrument_billing') then item:=private.stockflow_economic_try_auto_approve(target.id,actor,p_action); if item is not null then run:=private.stockflow_rebuild_instrument_economics(actor); end if; end if;$old$,
 $new$if defer_command then
  insert into private.stockflow_economic_rebuild_requests(affects_figures)
  values(p_action not in ('approve_target','create_case','update_case','claim_recovery','set_item_areas'))
  returning id into rebuild_request;
  select id into run from private.stockflow_economic_runs where active;
  item:=null;
  if p_action in ('set_expectation','record_capital','review_acquisition','link_instrument_billing') then
   insert into private.stockflow_economic_auto_approval_queue(request_id,target_id,actor,trigger_action)
   values(rebuild_request,target.id,actor,p_action);
  end if;
 else
  if p_action not in ('create_case','update_case','claim_recovery','set_item_areas') then run:=private.stockflow_rebuild_instrument_economics(actor);end if;
  item:=null; if p_action in ('set_expectation','record_capital','review_acquisition','link_instrument_billing') then item:=private.stockflow_economic_try_auto_approve(target.id,actor,p_action); if item is not null then run:=private.stockflow_rebuild_instrument_economics(actor); end if; end if;
 end if;$new$);

select pg_temp.economics_patch('private.stockflow_run_pending_economic_rebuild()',
 $old$declare published_at timestamptz;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('instrument-economics-v1',0)) then return 0;end if;
 if not exists(select 1 from private.stockflow_economic_rebuild_status where pending_since is not null) then return 0;end if;

 -- A user command may already have published this evidence, including after rollback to inline.
 select r.created_at into published_at from private.stockflow_economic_runs r
 where r.active order by r.created_at desc limit 1;
 update private.stockflow_economic_rebuild_status set pending_since=null,attempts=0,updated_at=clock_timestamp()
 where pending_since<published_at;
 if not exists(select 1 from private.stockflow_economic_rebuild_status where pending_since is not null) then return 0;end if;
 if (select s.mode from private.stockflow_economic_rebuild_settings s) is distinct from 'deferred' then return 0;end if;
 if not exists(select 1 from private.stockflow_economic_rebuild_status where pending_since is not null and attempts<3) then return 0;end if;

 begin
  perform private.stockflow_rebuild_instrument_economics('tally-sync');
  update private.stockflow_economic_rebuild_status
  set state='ok',reason=null,since=null,pending_since=null,attempts=0,updated_at=clock_timestamp()
  where pending_since is not null;
  return 1;
 exception when sqlstate '54000' then
  update private.stockflow_economic_rebuild_status
  set state='paused',reason=sqlerrm,since=coalesce(since,clock_timestamp()),
   pending_since=null,attempts=0,updated_at=clock_timestamp()
  where pending_since is not null;
  return 0;
 when others or query_canceled then
  update private.stockflow_economic_rebuild_status
  set state='paused',reason=sqlerrm,since=coalesce(since,clock_timestamp()),
   attempts=attempts+1,updated_at=clock_timestamp()
  where pending_since is not null;
  return 0;
 end;
end$old$,
 $new$declare ids bigint[]; oldest timestamptz; newest timestamptz;
 prior private.stockflow_economic_rebuild_worker_state%rowtype;
 approval record; approved boolean:=false; retry_count integer;
begin
 if current_setting('transaction_isolation') <> 'repeatable read' then
  raise exception 'Economic worker requires repeatable read' using errcode='25001';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('instrument-economics-rebuild-v1',0)) then return 0;end if;
 -- Read the IDs BEFORE publication. Sequence order is not commit order.
 select array_agg(id order by id),min(requested_at),max(requested_at) into ids,oldest,newest
 from private.stockflow_economic_rebuild_requests;
 if ids is null then return 0;end if;
 if newest>clock_timestamp()-interval '30 seconds' and oldest>clock_timestamp()-interval '3 minutes' then return 0;end if;
 select * into prior from private.stockflow_economic_rebuild_worker_state where id;
 retry_count:=case when ids <@ prior.request_ids then prior.attempts else 0 end;
 if retry_count>=3 then return 0;end if;
 begin
  perform private.stockflow_rebuild_instrument_economics('tally-sync');
  for approval in select * from private.stockflow_economic_auto_approval_queue
   where request_id=any(ids) order by request_id loop
   if private.stockflow_economic_try_auto_approve(approval.target_id,approval.actor,approval.trigger_action) is not null then
    approved:=true;
   end if;
  end loop;
  if approved then perform private.stockflow_rebuild_instrument_economics('tally-sync');end if;
  delete from private.stockflow_economic_auto_approval_queue where request_id=any(ids);
  delete from private.stockflow_economic_rebuild_requests where id=any(ids);
  update private.stockflow_economic_rebuild_worker_state set attempts=0,request_ids='{}',reason=null,since=null where id;
  update private.stockflow_economic_rebuild_status
   set state='ok',reason=null,since=null,pending_since=null,attempts=0,updated_at=clock_timestamp();
  return 1;
 exception when serialization_failure then
  -- Retry the entire transaction on a fresh snapshot. Never spend the error budget.
  raise;
 when others or query_canceled then
  update private.stockflow_economic_rebuild_worker_state
   set attempts=retry_count+1,request_ids=ids,reason=sqlerrm,
    since=case when retry_count=0 then clock_timestamp() else prior.since end where id;
  return 0;
 end;
end$new$);

-- pg_cron sends this as ONE simple-query message / implicit transaction.
-- SET TRANSACTION precedes the first snapshot; no BEGIN/COMMIT split or function SET.
do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='stockflow-economic-rebuild';
  perform cron.schedule('stockflow-economic-rebuild','* * * * *',
   $job$set transaction isolation level repeatable read; set local statement_timeout='120s'; select private.stockflow_run_pending_economic_rebuild();$job$);
 end if;
end $cron$;

commit;
