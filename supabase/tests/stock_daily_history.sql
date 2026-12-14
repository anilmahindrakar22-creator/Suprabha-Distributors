-- Disposable fully migrated replay database only; every fixture rolls back.
begin;
set local timezone='America/New_York';
-- Isolate snapshot fixtures from the existing upload/import triggers. This DDL
-- is transactional, restored by rollback, and does not disable history FKs/RLS.
alter table public.stockflow_snapshots disable trigger user;

create function pg_temp.sdh_assert(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message;end if;end$$;

create function pg_temp.sdh_at(day date,hour integer default 8) returns timestamptz language sql as $$
 select (day::timestamp at time zone 'Asia/Kolkata')+hour*interval '1 hour'
$$;

create function pg_temp.sdh_put(at_text text,catalog jsonb,reorders jsonb default '[]')
returns void language plpgsql as $$
begin
 insert into public.stockflow_snapshots(id,company,fetched_at,payload)
 values('suprabha','SUPRABHA DISTRIBUTORS',coalesce(at_text,'missing'),
  jsonb_build_object('company','SUPRABHA DISTRIBUTORS','fetchedAtIso',at_text,'catalog',catalog,'rows',reorders))
 on conflict(id) do update set fetched_at=excluded.fetched_at,payload=excluded.payload;
end$$;

create function pg_temp.sdh_take(at_time timestamptz,catalog jsonb,reorders jsonb default '[]')
returns jsonb language plpgsql as $$
begin
 perform pg_temp.sdh_put(to_char(at_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),catalog,reorders);
 return private.stockflow_stock_daily_capture();
end$$;

create function pg_temp.sdh_history() returns jsonb language sql as $$
 select jsonb_build_object(
  'days',(select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]') from private.stockflow_stock_days d),
  'deltas',(select coalesce(jsonb_agg(to_jsonb(h) order by h.item_key,h.day),'[]') from private.stockflow_stock_daily h))
$$;

create function pg_temp.sdh_skip(reason text) returns void language plpgsql as $$
declare before_history jsonb; before_status jsonb; after_status jsonb; result jsonb;
begin
 before_history:=pg_temp.sdh_history();
 update private.stockflow_stock_capture_status set checked_at='2000-01-01T00:00:00Z';
 select to_jsonb(s) into before_status from private.stockflow_stock_capture_status s;
 result:=private.stockflow_stock_daily_capture();
 select to_jsonb(s) into after_status from private.stockflow_stock_capture_status s;
 perform pg_temp.sdh_assert(result=jsonb_build_object('skipped',reason),'Wrong skip: '||result::text);
 perform pg_temp.sdh_assert(pg_temp.sdh_history()=before_history,'Skip modified history: '||reason);
 if reason='no_snapshot' then
  perform pg_temp.sdh_assert(after_status is not distinct from before_status,'No snapshot wrote status');
 else
  perform pg_temp.sdh_assert((after_status->>'checked_at')::timestamptz>'2000-01-01T00:00:00Z',
   'Snapshot read did not refresh heartbeat: '||reason);
  if reason='not_newer' then
   perform pg_temp.sdh_assert((after_status-'checked_at') is not distinct from (before_status-'checked_at'),
    'Routine not_newer replaced the last exceptional skip');
  else
   perform pg_temp.sdh_assert(after_status->>'last_skip_reason'=reason
    and (after_status->>'last_skip_at')::timestamptz>='2000-01-01T00:00:00Z','Missing skip status: '||reason);
  end if;
 end if;
end$$;

-- Start independently of prior replay fixtures; the snapshot and history return
-- to their original contents at rollback. Day deletion also exercises the FK.
delete from private.stockflow_stock_days;
delete from private.stockflow_stock_capture_status;
delete from public.stockflow_snapshots where id='suprabha';

do $history$
declare
 first_day date:=(now() at time zone 'Asia/Kolkata')::date-20;
 catalog jsonb; reorders jsonb:='[{"item":"Item 1","reorderLevel":"4.5"}]';
 changed_catalog jsonb; absent_catalog jsonb; result jsonb; physical_rows jsonb;
 bad_time text; bad_catalog jsonb; reconstructed jsonb; expected jsonb;
 saved_skip_at timestamptz;
begin
 perform pg_temp.sdh_skip('no_snapshot');
 perform pg_temp.sdh_assert(not exists(select 1 from private.stockflow_stock_capture_status),'No-snapshot status inserted');
 select jsonb_agg(jsonb_build_object('tallyKey','k'||i,'item','Item '||i,'closing',i,
  'salesOrder',0,'purchaseOrder',0,'baseUnit','Nos','group','Fixtures','active',i<>10) order by i)
 into catalog from generate_series(1,10) i;
 absent_catalog:=catalog-9;
 changed_catalog:=jsonb_set(catalog,'{0,closing}','21');

 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day),catalog,reorders);
 perform pg_temp.sdh_assert(result=jsonb_build_object('day',first_day,'items',10,'changed',10),'First capture: '||result::text);
 perform pg_temp.sdh_assert((select count(*)=10 and bool_and(present) from private.stockflow_stock_daily),
  'First capture must write every keyed item, including inactive items');
 perform pg_temp.sdh_assert((select reorder_level=4.5 from private.stockflow_stock_daily where item_key='k1'),
  'Reorder level did not match catalog item name');
 perform pg_temp.sdh_assert((select count(*)=1 and min(item_count)=10 from private.stockflow_stock_days),'Missing coverage');

 -- Exact rerun is a timestamp-only skip; even an invalid catalog must not be read.
 perform pg_temp.sdh_skip('not_newer');
 update public.stockflow_snapshots set payload=jsonb_set(payload,'{catalog}','{}') where id='suprabha';
 perform pg_temp.sdh_skip('not_newer');
 perform pg_temp.sdh_assert((select last_skip_reason is null and last_skip_at is null
  from private.stockflow_stock_capture_status),'Routine rerun recorded as an exceptional skip');
 select jsonb_agg(h.ctid::text order by h.item_key,h.day) into physical_rows from private.stockflow_stock_daily h;
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day,9),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='0' and (select jsonb_agg(h.ctid::text order by h.item_key,h.day)
  from private.stockflow_stock_daily h)=physical_rows,'Newer identical same-day capture rewrote deltas');

 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+1),changed_catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='1' and (select count(*)=1 from private.stockflow_stock_daily where day=first_day+1)
  and (select closing=21 from private.stockflow_stock_daily where item_key='k1' and day=first_day+1),
  'Next-day change did not write exactly one delta');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+1,9),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='1' and not exists(select 1 from private.stockflow_stock_daily where day=first_day+1)
  and exists(select 1 from private.stockflow_stock_days where day=first_day+1),'Same-day revert left a delta or lost coverage');

 -- Nine of ten is exactly 90%, so disappearance must be accepted.
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+2),absent_catalog,reorders);
 perform pg_temp.sdh_assert(result->>'items'='9' and result->>'changed'='1'
  and (select not present and closing is null and sales_order is null and purchase_order is null and reorder_level is null
   from private.stockflow_stock_daily where item_key='k10' and day=first_day+2),'Missing null-valued tombstone');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+2,9),catalog,reorders);
 perform pg_temp.sdh_assert(not exists(select 1 from private.stockflow_stock_daily where day=first_day+2),
  'Same-day return did not remove tombstone');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+2,10),absent_catalog,reorders);
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+3),absent_catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='0' and not exists(select 1 from private.stockflow_stock_daily where day=first_day+3),
  'Continued absence wrote another tombstone');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+3,9),catalog,reorders);
 perform pg_temp.sdh_assert((select present from private.stockflow_stock_daily where item_key='k10' and day=first_day+3),
  'Reappearance did not write present=true');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+3,10),absent_catalog,reorders);
 perform pg_temp.sdh_assert(not exists(select 1 from private.stockflow_stock_daily where day=first_day+3),
  'Same-day return then removal did not revert to previous absence');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+4),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='1' and (select present and closing=10 from private.stockflow_stock_daily
  where item_key='k10' and day=first_day+4),'Return on a later day missing');

 -- No extract for day 5: unchanged stock on day 6 does not fill that gap.
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+6),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='0' and not exists(select 1 from private.stockflow_stock_days where day=first_day+5),
  'Missing day was fabricated as unchanged');
 select jsonb_agg(jsonb_build_object('day',d.day,'key',v.item_key,'present',v.present,'closing',v.closing,
  'sales',v.sales_order,'purchases',v.purchase_order,'reorder',v.reorder_level) order by d.day,v.item_key)
 into reconstructed from private.stockflow_stock_days d
 cross join lateral (
  select distinct on(h.item_key) h.* from private.stockflow_stock_daily h
  where h.day<=d.day order by h.item_key,h.day desc
 ) v;
 select jsonb_agg(jsonb_build_object('day',first_day+offset_day,'key','k'||i,
  'present',not (i=10 and offset_day in (2,3)),
  'closing',case when i=10 and offset_day in (2,3) then null else i end,
  'sales',case when i=10 and offset_day in (2,3) then null else 0 end,
  'purchases',case when i=10 and offset_day in (2,3) then null else 0 end,
  'reorder',case when i=1 then 4.5 else null end) order by offset_day,'k'||i)
 into expected from unnest(array[0,1,2,3,4,6]) offset_day cross join generate_series(1,10) i;
 perform pg_temp.sdh_assert(reconstructed=expected,'Latest row <= covered day reconstructed wrong values');

 perform pg_temp.sdh_put(to_char(first_day+4,'YYYY-MM-DD')||'T10:00:00Z','{}');
 perform pg_temp.sdh_skip('older_day');
 -- A lower timestamp within the latest day is also routine, before catalog validation.
 perform pg_temp.sdh_put(to_char(pg_temp.sdh_at(first_day+6,7) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'{}');
 perform pg_temp.sdh_skip('not_newer');
 -- Raw length is 10, but only eight distinct usable keys: duplicates cannot mask a partial extract.
 perform pg_temp.sdh_put(to_char(first_day+7,'YYYY-MM-DD')||'T03:00:00Z',
  (catalog-9-8)||jsonb_build_array(catalog->0,jsonb_build_object('tallyKey',' ','item',' ')),reorders);
 perform pg_temp.sdh_skip('partial_catalog');
 select s.last_skip_at into saved_skip_at from private.stockflow_stock_capture_status s;
 perform pg_temp.sdh_put(to_char(pg_temp.sdh_at(first_day+6) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),catalog,reorders);
 perform pg_temp.sdh_skip('not_newer');
 perform pg_temp.sdh_assert((select last_skip_reason='partial_catalog' and s.last_skip_at=saved_skip_at
  from private.stockflow_stock_capture_status s),'Routine rerun erased partial-extract evidence');

 perform pg_temp.sdh_put(to_char((now()+interval '11 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'{}');
 perform pg_temp.sdh_skip('future_fetched_at');
 perform pg_temp.sdh_put(to_char((now() at time zone 'Asia/Kolkata')::date+1,'YYYY-MM-DD')||'T12:00:00+05:30',catalog,reorders);
 perform pg_temp.sdh_skip('future_fetched_at');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+7),catalog,reorders);
 perform pg_temp.sdh_assert(result=jsonb_build_object('day',first_day+7,'items',10,'changed',0)
  and (select max(day)=first_day+7 from private.stockflow_stock_days),'Wrong clock stalled a later real day');
 perform pg_temp.sdh_assert((select last_skip_reason='future_fetched_at' from private.stockflow_stock_capture_status),
  'Success erased the last exceptional skip');

 perform pg_temp.sdh_put(null,catalog,reorders);
 update public.stockflow_snapshots set payload=payload-'fetchedAtIso' where id='suprabha';
 perform pg_temp.sdh_skip('missing_fetched_at');
 perform pg_temp.sdh_put('',catalog,reorders);
 perform pg_temp.sdh_skip('missing_fetched_at');
 foreach bad_time in array array['not a timestamp','2026-02-30T08:00:00Z','2026-01-01T08:00:00+99:00',
  'infinity','2026-01-01T08:00:00'] loop
  perform pg_temp.sdh_put(bad_time,'{}');
  perform pg_temp.sdh_skip('invalid_fetched_at');
 end loop;
 foreach bad_catalog in array array['{}'::jsonb,'null'::jsonb,'"bad"'::jsonb] loop
  perform pg_temp.sdh_put(to_char(first_day+8,'YYYY-MM-DD')||'T03:00:00Z',bad_catalog);
  perform pg_temp.sdh_skip('invalid_catalog');
 end loop;
 perform pg_temp.sdh_put(to_char(first_day+8,'YYYY-MM-DD')||'T03:00:00Z','[]');
 perform pg_temp.sdh_skip('empty_catalog');
 -- 18:40Z is 00:10 IST on the NEXT day, independent of session timezone.
 perform pg_temp.sdh_put(to_char(first_day+7,'YYYY-MM-DD')||'T18:40:00Z',catalog,reorders);
 result:=private.stockflow_stock_daily_capture();
 perform pg_temp.sdh_assert(result->>'day'=(first_day+8)::text and (select source_fetched_at=
  (to_char(first_day+7,'YYYY-MM-DD')||'T18:40:00Z')::timestamptz from private.stockflow_stock_days where day=first_day+8),
  'IST day boundary or extraction timestamp is wrong');

 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+9),catalog||'[{"tallyKey":"new","item":"New","closing":2}]',reorders);
 perform pg_temp.sdh_assert(result->>'changed'='1' and result->>'items'='11','New item missing');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+9,9),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'changed'='1' and not exists(select 1 from private.stockflow_stock_daily where item_key='new'),
  'First appearance removed within the day left a tombstone');
end $history$;

do $normalization$
declare
 first_day date:=(now() at time zone 'Asia/Kolkata')::date-10;
 catalog jsonb:='[
  {"tallyKey":"dup","item":"First","closing":"-2.5","salesOrder":"n/a","purchaseOrder":"3e2","active":false},
  {"tallyKey":"dup","item":"Second","closing":999},
  {"tallyKey":"  ","item":"Fallback","closing":true,"salesOrder":{},"purchaseOrder":[]},
  {"tallyKey":"","item":"  ","closing":7},
  {"item":"   "},
  {"tallyKey":"numeric","item":"Numbers","closing":"NaN","salesOrder":"Infinity","purchaseOrder":"1e999999"},
  {"item":"Only name","closing":".25","salesOrder":"-4","purchaseOrder":null},
  {"tallyKey":"stable","item":"Stable","closing":null},
  {"tallyKey":"\t","item":"\r\n"}
 ]';
 reorders jsonb:='[
  {"item":"First","reorderLevel":"-1.25"},
  {"item":"First","reorderLevel":999},
  {"item":"numeric","reorderLevel":88},
  {"item":"Fallback","reorderLevel":"invalid"},
  {"item":"Only name","reorderLevel":"2e1"}
 ]';
 result jsonb; delta jsonb; index_path text[];
begin
 delete from private.stockflow_stock_days;
 perform pg_temp.sdh_assert(not exists(select 1 from private.stockflow_stock_daily),'Day delete did not cascade');
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day),catalog,reorders);
 perform pg_temp.sdh_assert(result->>'items'='5' and result->>'changed'='5'
  and (select count(*)=5 from private.stockflow_stock_daily),'Duplicate or blank keys were counted');
 perform pg_temp.sdh_assert((select present and closing=-2.5 and sales_order is null and purchase_order=300 and reorder_level=-1.25
  from private.stockflow_stock_daily where item_key='dup'),'First duplicate, negatives, exponent or reorder matching failed');
 perform pg_temp.sdh_assert((select closing is null and sales_order is null and purchase_order is null and reorder_level is null
  from private.stockflow_stock_daily where item_key='Fallback'),'Blank tallyKey fallback or nonnumeric normalization failed');
 perform pg_temp.sdh_assert((select closing is null and sales_order is null and purchase_order is null and reorder_level is null
  from private.stockflow_stock_daily where item_key='numeric'),'Special/overflow numerics or name matching failed');
 perform pg_temp.sdh_assert((select closing=0.25 and sales_order=-4 and purchase_order is null and reorder_level=20
  from private.stockflow_stock_daily where item_key='Only name'),'Missing tallyKey fallback failed');

 -- Each tracked numeric field independently creates a delta; NULL differs from zero.
 foreach index_path slice 1 in array array[array['7','closing'],array['7','salesOrder'],array['7','purchaseOrder']] loop
  delta:=jsonb_set(catalog,index_path,'0');
  result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+1),delta,reorders);
  perform pg_temp.sdh_assert(result->>'changed'='1' and (select count(*)=1 from private.stockflow_stock_daily where day=first_day+1),
   'Tracked numeric field change was lost: '||index_path[2]);
  result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+1,9),catalog,reorders);
  perform pg_temp.sdh_assert(not exists(select 1 from private.stockflow_stock_daily where day=first_day+1),
   'NULL revert did not delete delta: '||index_path[2]);
  -- Move to another day so the next iteration is a newer extraction.
  first_day:=first_day+1;
 end loop;
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+1),catalog,jsonb_set(reorders,'{0,reorderLevel}','0'));
 perform pg_temp.sdh_assert(result->>'changed'='1' and (select reorder_level=0 from private.stockflow_stock_daily
  where item_key='dup' and day=first_day+1),'Reorder-only change was lost');
 -- A malformed rows value supplies NULL reorder levels without raising an error.
 result:=pg_temp.sdh_take(pg_temp.sdh_at(first_day+2),catalog,'{}');
 perform pg_temp.sdh_assert(result->>'changed'='2' and (select bool_and(reorder_level is null)
  from private.stockflow_stock_daily where day=first_day+2),'Malformed rows did not normalize reorder levels');
end $normalization$;

do $access$
declare role_name text; table_name text; permission text;
begin
 perform pg_temp.sdh_assert((select prosecdef and proconfig=array['search_path=pg_catalog, private, public']
  from pg_proc where oid='private.stockflow_stock_daily_capture()'::regprocedure),'Capture function attributes changed');
 foreach table_name in array array['stockflow_stock_days','stockflow_stock_daily','stockflow_stock_capture_status'] loop
  perform pg_temp.sdh_assert((select relrowsecurity from pg_class where oid=('private.'||table_name)::regclass),
   'RLS not enabled: '||table_name);
  perform pg_temp.sdh_assert(not exists(select 1 from pg_policy where polrelid=('private.'||table_name)::regclass),
   'Unexpected read/write policy: '||table_name);
  foreach role_name in array array['anon','authenticated','service_role'] loop
   foreach permission in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
    perform pg_temp.sdh_assert(not has_table_privilege(role_name,'private.'||table_name,permission),
     'Unexpected '||permission||' access for '||role_name||' on '||table_name);
   end loop;
  end loop;
  perform pg_temp.sdh_assert(not exists(select 1 from pg_class c,
   lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   where c.oid=('private.'||table_name)::regclass and a.grantee=0),'PUBLIC table grant: '||table_name);
 end loop;
 foreach role_name in array array['anon','authenticated','service_role'] loop
  perform pg_temp.sdh_assert(not has_function_privilege(role_name,'private.stockflow_stock_daily_capture()','EXECUTE'),
   'Capture is executable by '||role_name);
 end loop;
 perform pg_temp.sdh_assert(not exists(select 1 from pg_proc p,
  lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='private.stockflow_stock_daily_capture()'::regprocedure and a.grantee=0),'PUBLIC function grant');
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform pg_temp.sdh_assert((select count(*)=1 and bool_and(schedule='7,37 * * * *'
   and command='select private.stockflow_stock_daily_capture()' and active)
   from cron.job where jobname='stockflow-stock-daily'),'Wrong/missing cron job');
 end if;
 raise notice 'PASS stock daily history: deltas, reverts, coverage, skips, normalization, status, ACLs and cron';
end $access$;

rollback;
