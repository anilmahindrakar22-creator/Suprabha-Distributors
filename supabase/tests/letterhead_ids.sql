begin;
set local statement_timeout='60s';
create function pg_temp.ids_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Letterhead ids: %',label; end if; end$$;
create function pg_temp.ids_reject(payload jsonb,code text default '22023',actor text default 'administrator',action text default 'set_letterhead_ids')
returns void language plpgsql as $$
begin
  begin
    perform public.stockflow_letterhead_ids_gateway('letterhead-ids-key','letterhead-ids-'||actor||'@test.local',action,payload);
  exception when others then
    if sqlstate=code then return; end if;
    raise;
  end;
  raise exception 'Accepted invalid letterhead ids request: %',payload;
end$$;
insert into private.stockflow_gateway_config(name,secret_sha256)
values('orders',encode(extensions.digest('letterhead-ids-key','sha256'),'hex'))
on conflict(name) do update set secret_sha256=excluded.secret_sha256;
insert into public.stockflow_members(email,role,roles,status)
select 'letterhead-ids-'||r||'@test.local',r,array[r],'active'
from unnest(array['administrator','management','operations','warehouse','billing']) r;

do $tests$
declare initial jsonb; result jsonb; payload jsonb; old_result jsonb; old_payload jsonb;
  initial_version integer; event_count bigint; replay_version integer;
begin
  select version into initial_version from private.stockflow_company_letterhead where id=1;
  initial:=public.stockflow_letterhead_ids_gateway('letterhead-ids-key','letterhead-ids-management@test.local','get_letterhead_ids','{}');
  perform pg_temp.ids_assert(initial->>'dlNumber'='' and initial->>'email'='' and
    (initial->>'version')::integer=initial_version and
    initial-array['dlNumber','email','version','updatedAt']='{}'::jsonb,'L1 management read');
  perform pg_temp.ids_reject('{}','42501','warehouse','get_letterhead_ids');
  perform pg_temp.ids_reject('{}','42501','billing','get_letterhead_ids');
  perform pg_temp.ids_reject('{"extra":true}','22023','management','get_letterhead_ids');
  perform pg_temp.ids_reject('{}','22023','management','unknown');
  begin
    perform public.stockflow_letterhead_ids_gateway('bad-key','letterhead-ids-management@test.local','get_letterhead_ids','{}');
    raise exception 'Accepted invalid gateway key';
  exception when sqlstate '42501' then null; end;
  raise notice 'PASS L1';

  select count(*) into event_count from private.stockflow_letterhead_events;
  payload:=jsonb_build_object('idempotencyKey',gen_random_uuid()::text,'expectedVersion',initial_version,
    'dlNumber','KA-GL2-20B-301055/ 21B-301056','email',' Orders@Example.com ');
  result:=public.stockflow_letterhead_ids_gateway('letterhead-ids-key','letterhead-ids-administrator@test.local','set_letterhead_ids',payload);
  perform pg_temp.ids_assert(result->>'dlNumber'=payload->>'dlNumber' and result->>'email'='orders@example.com'
    and (result->>'version')::integer=initial_version+1,'L2 normalized ids/version');
  perform pg_temp.ids_assert((select count(*)=event_count+1 from private.stockflow_letterhead_events),'L2 one event');
  perform pg_temp.ids_assert(exists(select 1 from private.stockflow_letterhead_events where
    version=initial_version+1 and actor_email='letterhead-ids-administrator@test.local' and before=initial and after=result),'L2 audit');
  perform pg_temp.ids_assert((select dl_number=result->>'dlNumber' and email='orders@example.com' and
    updated_by_email='letterhead-ids-administrator@test.local' from private.stockflow_company_letterhead where id=1),'L2 stored ids');
  raise notice 'PASS L2';

  perform pg_temp.ids_reject(payload,'42501','management');
  perform pg_temp.ids_reject(payload||jsonb_build_object('idempotencyKey',gen_random_uuid()::text),'PT409');
  perform pg_temp.ids_reject(payload||'{"email":"nope"}');
  perform pg_temp.ids_reject(payload||jsonb_build_object('dlNumber',repeat('a',121)));
  perform pg_temp.ids_reject(payload||'{"extra":true}');
  perform pg_temp.ids_reject(payload||'{"idempotencyKey":"bad"}');
  perform pg_temp.ids_reject(payload||'{"expectedVersion":1.5}');
  perform pg_temp.ids_reject(payload||'{"email":null}');
  perform pg_temp.ids_reject(payload||jsonb_build_object('email',repeat('a',109)||'@example.com'));
  raise notice 'PASS L3';

  old_result:=public.stockflow_letterhead_gateway('letterhead-ids-key','letterhead-ids-management@test.local','get_letterhead','{}');
  perform pg_temp.ids_assert(old_result ?& array['companyName','address','gstin','phone','deliveryAddress','version','updatedAt'] and
    old_result-array['companyName','address','gstin','phone','deliveryAddress','version','updatedAt']='{}'::jsonb and
    not (old_result ?| array['dlNumber','email']),'L4 exact legacy response');
  old_payload:=(old_result-array['version','updatedAt'])||jsonb_build_object('idempotencyKey',gen_random_uuid()::text,
    'expectedVersion',(old_result->>'version')::integer,'companyName','Legacy company');
  old_result:=public.stockflow_letterhead_gateway('letterhead-ids-key','letterhead-ids-administrator@test.local','set_letterhead',old_payload);
  perform pg_temp.ids_assert(old_result->>'companyName'='Legacy company' and (old_result->>'version')::integer=initial_version+2,'L4 legacy set');
  perform pg_temp.ids_assert((select dl_number=result->>'dlNumber' and email=result->>'email'
    from private.stockflow_company_letterhead where id=1),'L4 legacy set preserves ids');
  raise notice 'PASS L4';

  select version into replay_version from private.stockflow_company_letterhead where id=1;
  select count(*) into event_count from private.stockflow_letterhead_events;
  perform pg_temp.ids_assert(public.stockflow_letterhead_ids_gateway('letterhead-ids-key','letterhead-ids-administrator@test.local','set_letterhead_ids',payload)=result,'L5 exact replay');
  perform pg_temp.ids_assert((select version=replay_version from private.stockflow_company_letterhead where id=1) and
    (select count(*)=event_count from private.stockflow_letterhead_events),'L5 no version/event on replay');
  raise notice 'PASS L5';
end$tests$;
rollback;
