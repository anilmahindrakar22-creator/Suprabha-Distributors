begin;

-- Coverage is explicit: a missing day is UNKNOWN, even when deltas span it.
create table private.stockflow_stock_days (
 day date primary key,
 source_fetched_at timestamptz not null,
 item_count integer not null,
 captured_at timestamptz not null default now()
);
create table private.stockflow_stock_daily (
 item_key text not null,
 day date not null references private.stockflow_stock_days(day) on delete cascade,
 present boolean not null,
 closing numeric,
 sales_order numeric,
 purchase_order numeric,
 reorder_level numeric,
 primary key(item_key,day)
);
create table private.stockflow_stock_capture_status (
 id boolean primary key default true check(id),
 checked_at timestamptz not null,
 last_skip_reason text,
 last_skip_at timestamptz
);
alter table private.stockflow_stock_days enable row level security;
alter table private.stockflow_stock_daily enable row level security;
alter table private.stockflow_stock_capture_status enable row level security;
revoke all on private.stockflow_stock_days,private.stockflow_stock_daily,private.stockflow_stock_capture_status
 from public,anon,authenticated,service_role;

create function private.stockflow_stock_daily_capture() returns jsonb
language plpgsql security definer set search_path=pg_catalog,private,public as $$
declare
 snapshot jsonb; fetched_text text; fetched_at timestamptz; capture_day date;
 latest private.stockflow_stock_days%rowtype;
 skip_reason text; catalog_items jsonb; item_count integer;
 entry record; raw_value text; amounts numeric[]; field_index integer;
 affected integer; changed integer:=0;
begin
 perform pg_advisory_xact_lock(hashtext('stockflow-stock-daily-capture'));
 select s.payload into snapshot from public.stockflow_snapshots s where s.id='suprabha';
 if not found then return jsonb_build_object('skipped','no_snapshot');end if;

 -- Heartbeat even for rejected/unchanged snapshots. Retain the last exceptional
 -- skip across successes and routine not_newer checks for operator inspection.
 insert into private.stockflow_stock_capture_status(id,checked_at) values(true,clock_timestamp())
 on conflict(id) do update set checked_at=excluded.checked_at;

 <<capture>>
 begin
  fetched_text:=nullif(btrim(snapshot->>'fetchedAtIso',E' \t\n\r\f'),'');
  if fetched_text is null then skip_reason:='missing_fetched_at';exit capture;end if;
  -- Require an explicit ISO zone; reject relative dates, infinity and local time.
  if fetched_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
   skip_reason:='invalid_fetched_at';exit capture;
  end if;
  begin
   fetched_at:=fetched_text::timestamptz;
  exception when data_exception then
   skip_reason:='invalid_fetched_at';
  end;
  if skip_reason is not null then exit capture;end if;
  capture_day:=(fetched_at at time zone 'Asia/Kolkata')::date;
  if fetched_at>now()+interval '10 minutes' or capture_day>(now() at time zone 'Asia/Kolkata')::date then
   skip_reason:='future_fetched_at';exit capture;
  end if;
  select d.* into latest from private.stockflow_stock_days d order by d.day desc limit 1;
  if capture_day<latest.day then skip_reason:='older_day';exit capture;end if;
  if capture_day=latest.day and fetched_at<=latest.source_fetched_at then
   skip_reason:='not_newer';exit capture;
  end if;

  -- Do not inspect or expand the catalog until ALL timestamp gates have passed.
  if jsonb_typeof(snapshot->'catalog') is distinct from 'array' then
   skip_reason:='invalid_catalog';exit capture;
  end if;
  if jsonb_array_length(snapshot->'catalog')=0 then skip_reason:='empty_catalog';exit capture;end if;
  select coalesce(jsonb_agg(jsonb_build_object('item_key',c.item_key,'data',c.data) order by c.ordinal),'[]'::jsonb),
   count(*)::integer into catalog_items,item_count
  from (
   select distinct on(k.item_key) k.item_key,a.data,a.ordinal
   from jsonb_array_elements(snapshot->'catalog') with ordinality a(data,ordinal)
   cross join lateral (select coalesce(nullif(btrim(a.data->>'tallyKey',E' \t\n\r\f'),''),
    nullif(btrim(a.data->>'item',E' \t\n\r\f'),'')) item_key) k
   where k.item_key is not null
   order by k.item_key,a.ordinal
  ) c;
  if item_count<latest.item_count*0.9 then skip_reason:='partial_catalog';exit capture;end if;

  insert into private.stockflow_stock_days(day,source_fetched_at,item_count)
  values(capture_day,fetched_at,item_count)
  on conflict(day) do update set source_fetched_at=excluded.source_fetched_at,
   item_count=excluded.item_count,captured_at=now();

  for entry in
   with current_items as materialized (
    select c->>'item_key' item_key,c->'data' data from jsonb_array_elements(catalog_items) c
   ), reorder_items as (
    -- Duplicate names in rows also use their first occurrence, never a join fanout.
    select distinct on(r.data->>'item') r.data->>'item' item,r.data->>'reorderLevel' reorder_level
    from jsonb_array_elements(case when jsonb_typeof(snapshot->'rows')='array' then snapshot->'rows' else '[]'::jsonb end)
     with ordinality r(data,ordinal)
    order by r.data->>'item',r.ordinal
   ), previous as materialized (
    select distinct on(h.item_key) h.* from private.stockflow_stock_daily h
    where h.day<capture_day order by h.item_key,h.day desc
   ), keys as (
    select c.item_key from current_items c
    union select p.item_key from previous p where p.present
    -- Include today's new items so their rows disappear if removed again today.
    union select h.item_key from private.stockflow_stock_daily h where h.day=capture_day
   )
   select k.item_key,c.item_key is not null present,
    array[c.data->>'closing',c.data->>'salesOrder',c.data->>'purchaseOrder',r.reorder_level] raw_values,
    coalesce(p.present,false) previous_present,p.closing previous_closing,p.sales_order previous_sales_order,
    p.purchase_order previous_purchase_order,p.reorder_level previous_reorder_level
   from keys k left join current_items c on c.item_key=k.item_key
   left join previous p on p.item_key=k.item_key
   left join reorder_items r on r.item=c.data->>'item'
  loop
   amounts:=array[null,null,null,null]::numeric[];
   for field_index in 1..4 loop
    raw_value:=btrim(entry.raw_values[field_index],E' \t\n\r\f');
    if raw_value ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$' then
     begin
      amounts[field_index]:=raw_value::numeric;
     exception when invalid_text_representation or numeric_value_out_of_range then
      amounts[field_index]:=null;
     end;
    end if;
   end loop;

   -- No earlier row means absent. Tombstones always have null quantities.
   if row(entry.present,amounts[1],amounts[2],amounts[3],amounts[4]) is distinct from
      row(entry.previous_present,entry.previous_closing,entry.previous_sales_order,
       entry.previous_purchase_order,entry.previous_reorder_level) then
    insert into private.stockflow_stock_daily as h(item_key,day,present,closing,sales_order,purchase_order,reorder_level)
    values(entry.item_key,capture_day,entry.present,amounts[1],amounts[2],amounts[3],amounts[4])
    on conflict(item_key,day) do update set present=excluded.present,closing=excluded.closing,
     sales_order=excluded.sales_order,purchase_order=excluded.purchase_order,reorder_level=excluded.reorder_level
    where row(h.present,h.closing,h.sales_order,h.purchase_order,h.reorder_level) is distinct from
     row(excluded.present,excluded.closing,excluded.sales_order,excluded.purchase_order,excluded.reorder_level);
   else
    -- A change reverted within the day must not leave a redundant delta.
    delete from private.stockflow_stock_daily h where h.item_key=entry.item_key and h.day=capture_day;
   end if;
   get diagnostics affected=row_count;
   changed:=changed+affected;
  end loop;
 end capture;

 if skip_reason is not null then
  if skip_reason<>'not_newer' then
   update private.stockflow_stock_capture_status set last_skip_reason=skip_reason,last_skip_at=clock_timestamp() where id;
  end if;
  return jsonb_build_object('skipped',skip_reason);
 end if;
 -- changed counts actual history inserts/updates/deletes in this run, not days/status writes.
 return jsonb_build_object('day',capture_day,'items',item_count,'changed',changed);
end$$;
revoke all on function private.stockflow_stock_daily_capture() from public,anon,authenticated,service_role;

-- Independent polling only: history failures must never affect snapshot uploads.
do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='stockflow-stock-daily';
  perform cron.schedule('stockflow-stock-daily','7,37 * * * *',$job$select private.stockflow_stock_daily_capture()$job$);
 end if;
end $cron$;

commit;
