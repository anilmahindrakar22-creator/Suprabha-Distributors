begin;

create table private.stockflow_usage_events (
 id bigint generated always as identity primary key,
 received_at timestamptz not null default now(), client_at timestamptz not null,
 actor_email text not null, roles text[] not null, session_id uuid not null,
 device text not null check(device in ('phone','desktop')),
 kind text not null check(kind in ('session','screen','search','error','slow','feedback')),
 screen text not null check(screen ~ '^[a-z0-9_-]{1,40}$'),
 detail jsonb not null default '{}' check(jsonb_typeof(detail)='object' and octet_length(detail::text)<=1024)
);
create index on private.stockflow_usage_events(received_at);
create index on private.stockflow_usage_events(actor_email,received_at);
revoke all on private.stockflow_usage_events from public,anon,authenticated,service_role;

create function private.stockflow_usage_record(p_actor text,p_roles text[],p_payload jsonb) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,private,public set statement_timeout to '5s' as $$
declare e jsonb; d jsonb; sid uuid; at_time timestamptz; n integer; k text; field text; num numeric;
begin
 if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid usage batch' using errcode='22023'; end if;
 if not (p_payload ?& array['sessionId','device','events']) or (select count(*) from jsonb_object_keys(p_payload))<>3
  or jsonb_typeof(p_payload->'sessionId') is distinct from 'string'
  or jsonb_typeof(p_payload->'device') is distinct from 'string'
  or p_payload->>'device' not in ('phone','desktop')
  or jsonb_typeof(p_payload->'events') is distinct from 'array' then
  raise exception 'Invalid usage batch' using errcode='22023';
 end if;
 sid:=(p_payload->>'sessionId')::uuid;
 n:=jsonb_array_length(p_payload->'events');
 if n not between 1 and 20 then raise exception 'Invalid usage batch' using errcode='22023'; end if;
 for e in select value from jsonb_array_elements(p_payload->'events') loop
  if jsonb_typeof(e) is distinct from 'object' then raise exception 'Invalid usage batch' using errcode='22023'; end if;
  if not (e ?& array['kind','screen','at','detail']) or (select count(*) from jsonb_object_keys(e))<>4
   or jsonb_typeof(e->'kind') is distinct from 'string' or e->>'kind' not in ('session','screen','search','error','slow','feedback')
   or jsonb_typeof(e->'screen') is distinct from 'string' or e->>'screen' !~ '^[a-z0-9_-]{1,40}$'
   or jsonb_typeof(e->'at') is distinct from 'string' or jsonb_typeof(e->'detail') is distinct from 'object' then
   raise exception 'Invalid usage batch' using errcode='22023';
  end if;
  at_time:=(e->>'at')::timestamptz;
  d:=e->'detail'; k:=e->>'kind';
  if octet_length(d::text)>1024 then raise exception 'Invalid usage batch' using errcode='22023'; end if;
  if k in ('session','screen') then
   if d<>'{}'::jsonb then raise exception 'Invalid usage batch' using errcode='22023'; end if;
  elsif k='search' then
   if not (d ?& array['length','results']) then raise exception 'Invalid usage batch' using errcode='22023'; end if;
   foreach field in array array['length','results'] loop
    if jsonb_typeof(d->field) is distinct from 'number' then raise exception 'Invalid usage batch' using errcode='22023'; end if;
    num:=(d->>field)::numeric;
    if num<>trunc(num) or (field='length' and num not between 1 and 200) or (field='results' and num not between 0 and 100000) then
     raise exception 'Invalid usage batch' using errcode='22023';
    end if;
   end loop;
   if (d->>'results')::numeric=0 then
    if (select count(*) from jsonb_object_keys(d))<>3 or jsonb_typeof(d->'text') is distinct from 'string' or char_length(d->>'text') not between 1 and 80 then
     raise exception 'Invalid usage batch' using errcode='22023'; end if;
   elsif (select count(*) from jsonb_object_keys(d))<>2 then raise exception 'Invalid usage batch' using errcode='22023'; end if;
  elsif k in ('error','slow') then
   field:=case when k='error' then 'status' else 'ms' end;
   if not (d ?& array[field,'path']) or (select count(*) from jsonb_object_keys(d))<>2
    or jsonb_typeof(d->field) is distinct from 'number' or jsonb_typeof(d->'path') is distinct from 'string' then
    raise exception 'Invalid usage batch' using errcode='22023'; end if;
   num:=(d->>field)::numeric;
   if num<>trunc(num) or (k='error' and (num not between 0 and 599 or d->>'path' !~ '^(/api/[A-Za-z0-9/_-]{0,75}|client)$'))
    or (k='slow' and (num not between 3000 and 600000 or d->>'path' !~ '^/api/[A-Za-z0-9/_-]{0,75}$')) then
    raise exception 'Invalid usage batch' using errcode='22023'; end if;
  elsif k='feedback' then
   if not (d ? 'note') or (select count(*) from jsonb_object_keys(d))<>1 or jsonb_typeof(d->'note') is distinct from 'string'
    or char_length(btrim(d->>'note')) not between 1 and 500 then raise exception 'Invalid usage batch' using errcode='22023'; end if;
  end if;
 end loop;
 -- Serialize batches for an actor so concurrent requests cannot exceed the cap.
 perform pg_advisory_xact_lock(hashtextextended('stockflow-usage:'||p_actor,0));
 if (select count(*) from private.stockflow_usage_events where actor_email=p_actor and received_at>now()-interval '1 hour')+n>600 then
  return jsonb_build_object('accepted',0);
 end if;
 insert into private.stockflow_usage_events(client_at,actor_email,roles,session_id,device,kind,screen,detail)
 select greatest(now()-interval '1 hour',least(now()+interval '1 minute',(value->>'at')::timestamptz)),
  p_actor,p_roles,sid,p_payload->>'device',value->>'kind',value->>'screen',value->'detail'
 from jsonb_array_elements(p_payload->'events');
 return jsonb_build_object('accepted',n);
exception when data_exception then
 raise exception 'Invalid usage batch' using errcode='22023';
end $$;
revoke all on function private.stockflow_usage_record(text,text[],jsonb) from public,anon,authenticated,service_role;

create function private.stockflow_usage_summary_read(p_now timestamptz default now()) returns jsonb
language sql stable security definer
set search_path=pg_catalog,private,public set statement_timeout to '5s' as $$
with window_rows as materialized (
 select * from private.stockflow_usage_events
 where received_at>=((p_now at time zone 'Asia/Kolkata')::date-13)::timestamp at time zone 'Asia/Kolkata'
), screens as (
 select role,screen,count(*) opens,count(distinct actor_email) people
 from window_rows cross join unnest(roles) role where kind='screen'
 group by role,screen order by opens desc,role,screen limit 200
), people as (
 select actor_email email,count(distinct session_id) sessions,count(*) filter(where kind='screen') as "screenOpens",
 array(select w.screen from window_rows w where w.actor_email=r.actor_email and w.kind='screen'
  group by w.screen order by count(*) desc,w.screen limit 3) as "topScreens", max(received_at) as "lastSeenAt"
 from window_rows r group by actor_email order by "screenOpens" desc,email limit 50
), failed as (
 select screen,lower(detail->>'text') text,count(*) count from window_rows
 where kind='search' and (detail->>'results')::numeric=0 group by screen,lower(detail->>'text') order by count desc,screen,text limit 20
), errors as (
 select detail->>'path' path,(detail->>'status')::numeric::int status,count(*) count,max(received_at) as "lastAt"
 from window_rows where kind='error' group by detail->>'path',(detail->>'status')::numeric::int order by count desc,path,status limit 20
), slow as (
 select detail->>'path' path,count(*) count,percentile_disc(0.5) within group(order by (detail->>'ms')::numeric::int) as "medianMs",
 max((detail->>'ms')::numeric::int) as "maxMs" from window_rows where kind='slow' group by detail->>'path' order by count desc,path limit 20
), feedback as (
 select actor_email email,screen,detail->>'note' note,received_at as "at" from window_rows where kind='feedback' order by received_at desc,id desc limit 20
)
select jsonb_build_object('days',14,
 'screens',coalesce((select jsonb_agg(to_jsonb(s) order by opens desc,role,screen) from screens s),'[]'::jsonb),
 'people',coalesce((select jsonb_agg(to_jsonb(p) order by "screenOpens" desc,email) from people p),'[]'::jsonb),
 'devices',jsonb_build_object('phone',(select count(distinct session_id) from window_rows where device='phone'),
  'desktop',(select count(distinct session_id) from window_rows where device='desktop')),
 'failedSearches',coalesce((select jsonb_agg(to_jsonb(f) order by count desc,screen,text) from failed f),'[]'::jsonb),
 'errors',coalesce((select jsonb_agg(to_jsonb(e) order by count desc,path,status) from errors e),'[]'::jsonb),
 'slow',coalesce((select jsonb_agg(to_jsonb(s) order by count desc,path) from slow s),'[]'::jsonb),
 'feedback',coalesce((select jsonb_agg(to_jsonb(f) order by "at" desc) from feedback f),'[]'::jsonb),'generatedAt',p_now)
$$;
revoke all on function private.stockflow_usage_summary_read(timestamptz) from public,anon,authenticated,service_role;

create function public.stockflow_usage_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,private,extensions set statement_timeout='20s' as $$
declare hash text; roles text[];
begin
 select secret_sha256 into hash from private.stockflow_gateway_config where name='orders';
 if hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>hash then
  raise exception 'Unauthorized gateway' using errcode='42501';
 end if;
 roles:=private.stockflow_active_member_roles(lower(btrim(coalesce(p_actor_email,''))));
 if p_action='record_usage' then
  if coalesce(cardinality(roles),0)=0 then raise exception 'Usage recording is restricted' using errcode='42501'; end if;
  return private.stockflow_usage_record(lower(btrim(p_actor_email)),roles,p_payload);
 elsif p_action='get_usage_summary' then
  if not coalesce(roles&&array['administrator','management'],false) then raise exception 'Usage view is restricted' using errcode='42501'; end if;
  if p_payload is distinct from '{}'::jsonb then raise exception 'Invalid usage request' using errcode='22023'; end if;
  return private.stockflow_usage_summary_read();
 end if;
 raise exception 'Invalid usage request' using errcode='22023';
end $$;
revoke all on function public.stockflow_usage_gateway(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stockflow_usage_gateway(text,text,text,jsonb) to service_role;

create function private.stockflow_usage_prune() returns integer
language plpgsql security definer set search_path=pg_catalog,private,public set statement_timeout to '5s' as $$
declare deleted integer;
begin
 delete from private.stockflow_usage_events where received_at<now()-interval '180 days';
 get diagnostics deleted=row_count;
 return deleted;
end $$;
revoke all on function private.stockflow_usage_prune() from public,anon,authenticated,service_role;

do $cron$
declare job_count integer; actual_schedule text; actual_command text; job record;
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('stockflow-usage-prune','25 21 * * *',$job$select private.stockflow_usage_prune()$job$);
  perform cron.schedule('stockflow-speed-snapshot','55 20 * * *',$job$select private.stockflow_take_speed_snapshot()$job$);
  for job in select * from (values
   ('stockflow-usage-prune','25 21 * * *','select private.stockflow_usage_prune()'),
   ('stockflow-speed-snapshot','55 20 * * *','select private.stockflow_take_speed_snapshot()')) v(name,schedule,command)
  loop
   select count(*),min(j.schedule),min(j.command) into job_count,actual_schedule,actual_command from cron.job j where j.jobname=job.name;
   if job_count<>1 or actual_schedule is distinct from job.schedule or actual_command is distinct from job.command then
    raise exception 'Unexpected % schedule (count %, schedule %, command %)',job.name,job_count,actual_schedule,actual_command;
   end if;
  end loop;
 end if;
end$cron$;
notify pgrst, 'reload schema';
commit;
