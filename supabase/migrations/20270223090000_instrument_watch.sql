begin;
-- Instrument upgrade watch (owner form, 11 Dec 2026; January release).
-- Design: docs/INSTRUMENT-UPGRADE-WATCH-DESIGN.md sections 3, 5, 6 and 7.
-- Additive only. Instrument windows have their own gateway; contract windows are untouched.

-- 1. One area list (owner, 11 Dec 2026): private.stockflow_lab_areas is the master. Item areas are the
-- economics item area links (company_id, product_id); a confirmed link wins, else a suggestion.
insert into private.stockflow_lab_areas(code,name,sort_order,band_kind,brands_hint)
values('MOLECULAR','Molecular / PCR',9,'generic','bioMérieux (BioFire)') on conflict do nothing;

-- Suggestion from a Tally item's name and group (pure). Brand group first; otherwise a name rule only
-- when exactly one area matches. Hormone markers win over rapid-card words (HIV ELISA is IMMUNO).
create function private.stockflow_item_area_rule(p_name text,p_group text)
returns text language sql immutable set search_path=pg_catalog as $$
  with g as (
    select lower(btrim(coalesce(p_group,''))) grp,lower(btrim(coalesce(p_name,''))) nm
  ), by_group as (
    select case
      when grp in ('sysmex','sys aurora','sys 480','celquant 5','celquant edge','autoquant','nihon kohden (i) pvt. ltd.') then 'HAEM'
      when grp='tulip microexpress' then 'CULTURE'
      when grp='biomerieux' and nm like 'vidas%' then 'IMMUNO'
      when grp='biomerieux' and nm like 'vitek%' then 'CULTURE'
      when grp in ('diasys diagnostic india pvt ltd','agappe','coral clinical system') then 'BIOCHEM'
    end grp_area,nm from g
  ), by_name as (
    select grp_area,array_remove(array[
      case when nm ~ '(^|[^a-z0-9])(tsh|t3|t4|ft3|ft4|vitamin d|b12|ferritin|prolactin|hcg|psa|cortisol|testosterone|estradiol|amh|procalcitonin|elisa|clia)($|[^a-z0-9])' then 'IMMUNO'
        -- Rapid serology cards (owner fix card, 11 Dec 2026); never equipment such as card warmers or readers.
        when nm ~* '(dengue|ns1|typh|malaria|\mhiv\M|hbsag|\mhcv\M|widal|chikun|lepto|scrub|syphilis|vdrl|troponin|h\.? ?pylori|rapid|card|cassette)'
          and nm !~* '(warmer|reader|analy|instrument|printer)' then 'RAPID' end,
      case when nm ~ '(^|[^a-z0-9])(pcr|rt-pcr|biofire|panel)($|[^a-z0-9])' then 'MOLECULAR' end,
      case when nm ~ '(^|[^a-z0-9])(agar|broth|culture|macconkey|mueller|antibiotic discs?)($|[^a-z0-9])' then 'CULTURE' end
    ],null) name_areas from by_group
  )
  select case when grp_area is not null then grp_area when cardinality(name_areas)=1 then name_areas[1] end from by_name
$$;

-- Every item of a company's latest catalog with its area. Precedence: the latest confirmed item link
-- (a null area there is a confirmed "no area"), else the latest link on the item's own group
-- (a null area there is a confirmed "no area" for the group), else the name rule, else none.
-- Set-based: the catalog is expanded once.
create function private.stockflow_item_area_map(p_company text)
returns table(product_id text,item_name text,item_group text,area_code text,source text,link_id uuid,
  reason text,recorded_by text,recorded_at timestamptz)
language sql stable set search_path=pg_catalog,private as $$
  with catalog as materialized (
    select c.content from private.stockflow_economic_item_catalogs c where c.company_id=p_company
    order by c.observed_at desc,c.id desc limit 1
  ), groups as materialized (
    select distinct on (g->>'id') g->>'id' id,g->>'name' name
    from catalog c cross join lateral jsonb_array_elements(c.content->'groups') g
    where g->>'id' is not null order by g->>'id',g->>'name'
  ), items as materialized (
    select distinct on (p->>'id') p->>'id' product_id,coalesce(nullif(btrim(p->>'name'),''),p->>'id') item_name,
      coalesce(gr.name,nullif(p->>'groupId','')) item_group
    from catalog c cross join lateral jsonb_array_elements(c.content->'products') p
    left join groups gr on gr.id=p->>'groupId'
    where nullif(btrim(p->>'id'),'') is not null order by p->>'id'
  ), links as materialized (
    select distinct on (l.product_id) l.product_id,l.id,l.area_code,l.reason,l.recorded_by,l.recorded_at
    from private.stockflow_economic_item_area_links l where l.company_id=p_company
    order by l.product_id,l.recorded_at desc,l.id desc
  ), group_links as materialized (
    select distinct on (g.item_group) g.item_group,g.id,g.area_code from private.stockflow_group_area_links g
    order by g.item_group,g.recorded_at desc,g.id desc
  ), resolved as (
    select i.*,l.id link_id,l.reason,l.recorded_by,l.recorded_at,
      case when l.id is not null then l.area_code when gl.id is not null then gl.area_code
        else private.stockflow_item_area_rule(i.item_name,i.item_group) end area_code,
      l.id is not null confirmed
    from items i left join links l on l.product_id=i.product_id left join group_links gl on gl.item_group=i.item_group
  )
  select r.product_id,r.item_name,r.item_group,r.area_code,
    case when r.confirmed then 'confirmed' when r.area_code is not null then 'suggested' end,
    r.link_id,r.reason,r.recorded_by,r.recorded_at
  from resolved r
$$;

-- One item: (area_code, source) with source confirmed|suggested, or no row when the item is not in
-- the company's latest catalog.
create function private.stockflow_item_area(p_company text,p_product_id text)
returns table(area_code text,source text) language sql stable set search_path=pg_catalog,private as $$
  select m.area_code,m.source from private.stockflow_item_area_map(p_company) m where m.product_id=p_product_id
$$;

-- Active lab areas for pickers, in master order.
create function private.stockflow_iw_lab_areas() returns jsonb
language sql stable set search_path=pg_catalog,private as $$
  select coalesce(jsonb_agg(jsonb_build_object('code',a.code,'name',a.name) order by a.sort_order,a.code),'[]'::jsonb)
  from private.stockflow_lab_areas a where a.active
$$;

-- 2. Instruments each lab runs (other brands' instruments; separate from our installations register).
create table private.stockflow_lab_instruments (
  id uuid primary key default extensions.gen_random_uuid(),
  customer_id uuid not null references private.stockflow_customers(id),
  -- A lab area code; the gateway also requires it to be active.
  area text not null references private.stockflow_lab_areas(code),
  brand text not null check (brand=btrim(brand) and char_length(brand) between 1 and 80),
  model text check (model is null or (model=btrim(model) and char_length(model) between 1 and 80)),
  ownership text not null default 'unknown' check (ownership in ('owned','rented','reagent_rental','unknown')),
  -- Upper bound (current year + 1) is enforced by the gateway; a CHECK cannot use the clock.
  installed_year integer check (installed_year is null or installed_year between 1990 and 2200),
  installed_approx boolean not null default false,
  contract_ends_on date,
  supplier text check (supplier is null or (supplier=btrim(supplier) and char_length(supplier) between 1 and 120)),
  source text not null check (source in ('seen','lab_said','our_view')),
  planned_on date,
  planned_note text check (planned_note is null or (planned_note=btrim(planned_note) and char_length(planned_note) between 1 and 300)),
  step text not null default 'none' check (step in ('none','met_decision_maker','demo_done','quote_sent','registered','won','lost')),
  step_on date,
  status text not null default 'active' check (status in ('active','replaced','removed')),
  version integer not null default 1 check (version>0),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create index stockflow_lab_instruments_customer_idx on private.stockflow_lab_instruments(customer_id,status);
create table private.stockflow_lab_instrument_events (
  id uuid primary key default extensions.gen_random_uuid(),
  instrument_id uuid not null references private.stockflow_lab_instruments(id),
  action text not null check (action in ('created','updated','step_set')),
  old_values jsonb,
  new_values jsonb not null,
  actor text not null check (char_length(btrim(actor))>0),
  request_id text not null check (char_length(btrim(request_id)) between 1 and 100),
  created_at timestamptz not null default now()
);
create index stockflow_lab_instrument_events_instrument_idx on private.stockflow_lab_instrument_events(instrument_id,created_at);
alter table private.stockflow_lab_instruments enable row level security;
alter table private.stockflow_lab_instrument_events enable row level security;
revoke all on private.stockflow_lab_instruments,private.stockflow_lab_instrument_events from public,anon,authenticated,service_role;
create trigger stockflow_lab_instruments_no_delete before delete on private.stockflow_lab_instruments
  for each row execute function private.prevent_business_delete();
create trigger stockflow_lab_instrument_events_no_delete before delete on private.stockflow_lab_instrument_events
  for each row execute function private.prevent_business_delete();
create trigger stockflow_lab_instrument_events_immutable before update on private.stockflow_lab_instrument_events
  for each row execute function private.prevent_immutable_pricing_update();

-- 3. Upgrade date, expected step and window state (pure functions).
create function private.stockflow_instrument_due(p_planned date,p_contract date,p_year integer,p_created date)
returns table(due_on date,due_source text) language sql immutable set search_path=pg_catalog as $$
  select case when p_planned is not null then p_planned when p_contract is not null then p_contract
      when p_year is not null then make_date(p_year+6,7,1) else p_created+30 end,
    case when p_planned is not null then 'planned' when p_contract is not null then 'contract'
      when p_year is not null then 'age' else 'ask' end
$$;
create function private.stockflow_instrument_step_rank(p_step text) returns integer
language sql immutable set search_path=pg_catalog as $$
  select case p_step when 'none' then 0 when 'met_decision_maker' then 1 when 'demo_done' then 2
    when 'quote_sent' then 3 when 'registered' then 4 when 'won' then 5 when 'lost' then 5 end
$$;
create function private.stockflow_instrument_expected_step(p_days_left integer) returns text
language sql immutable set search_path=pg_catalog as $$
  select case when p_days_left is null then null when p_days_left<=150 then 'registered'
    when p_days_left<=180 then 'quote_sent' when p_days_left<=270 then 'demo_done'
    when p_days_left<=365 then 'met_decision_maker' else 'none' end
$$;
create function private.stockflow_instrument_window_state(p_status text,p_step text,p_due date,p_due_source text,p_today date)
returns table(window_open boolean,expected_step text,overdue boolean) language sql immutable set search_path=pg_catalog,private as $$
  select case when p_status<>'active' or p_step in ('won','lost') then false
      when p_due_source='ask' then true else p_due-p_today<=365 end,
    case when p_status<>'active' or p_step in ('won','lost') or p_due_source='ask' or p_due-p_today>365 then null
      else private.stockflow_instrument_expected_step(p_due-p_today) end,
    case when p_status<>'active' or p_step in ('won','lost') then false
      when p_due_source='ask' then p_due<p_today
      when p_due-p_today>365 then false
      else private.stockflow_instrument_step_rank(p_step)<private.stockflow_instrument_step_rank(private.stockflow_instrument_expected_step(p_due-p_today)) end
$$;
create function private.stockflow_instrument_watch_row(i private.stockflow_lab_instruments,p_today date) returns jsonb
language sql stable set search_path=pg_catalog,private as $$
  select jsonb_build_object('id',i.id,'customerId',i.customer_id,'area',i.area,'brand',i.brand,'model',i.model,
    'ownership',i.ownership,'installedYear',i.installed_year,'installedApprox',i.installed_approx,
    'contractEndsOn',i.contract_ends_on,'supplier',i.supplier,'source',i.source,'plannedOn',i.planned_on,
    'plannedNote',i.planned_note,'step',i.step,'stepOn',i.step_on,'status',i.status,'version',i.version,
    'dueOn',d.due_on,'dueSource',d.due_source,'daysLeft',d.due_on-p_today,
    'windowOpen',w.window_open,'expectedStep',w.expected_step,'overdue',w.overdue)
  from private.stockflow_instrument_due(i.planned_on,i.contract_ends_on,i.installed_year,(i.created_at at time zone 'Asia/Kolkata')::date) d
  cross join lateral private.stockflow_instrument_window_state(i.status,i.step,d.due_on,d.due_source,p_today) w
$$;

-- 4. Automatic signals from Tally sales.
create table private.stockflow_instrument_signals (
  id uuid primary key default extensions.gen_random_uuid(),
  customer_id uuid not null references private.stockflow_customers(id),
  kind text not null check (kind in ('new_lab','jump','drop','new_category')),
  area text references private.stockflow_lab_areas(code),
  -- The economics catalog product id of the item (jump and drop).
  tally_item_key text,
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail)='object'),
  detected_on date not null,
  status text not null default 'open' check (status in ('open','converted','dismissed')),
  resolved_by text,
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or (resolution_note=btrim(resolution_note) and char_length(resolution_note) between 3 and 300)),
  instrument_id uuid references private.stockflow_lab_instruments(id),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  check ((kind='new_lab' and area is null and tally_item_key is null)
    or (kind in ('jump','drop') and area is not null and tally_item_key is not null)
    or (kind='new_category' and area is not null and tally_item_key is null)),
  check ((status='open')=(resolved_at is null) and (status='open')=(resolved_by is null)),
  check (status<>'dismissed' or resolution_note is not null),
  check ((status='converted')=(instrument_id is not null))
);
create unique index stockflow_instrument_signals_one_open on private.stockflow_instrument_signals(customer_id,kind,coalesce(tally_item_key,area,''))
  where status='open';
create index stockflow_instrument_signals_key_idx on private.stockflow_instrument_signals(customer_id,kind,coalesce(tally_item_key,area,''),resolved_at);
create index stockflow_instrument_signals_open_idx on private.stockflow_instrument_signals(detected_on desc,created_at desc) where status='open';
alter table private.stockflow_instrument_signals enable row level security;
revoke all on private.stockflow_instrument_signals from public,anon,authenticated,service_role;
create trigger stockflow_instrument_signals_no_delete before delete on private.stockflow_instrument_signals
  for each row execute function private.prevent_business_delete();

-- 5. Daily scan. Idempotent; complete IST months only; mapped items only.
create function private.stockflow_instrument_signal_scan() returns jsonb
language plpgsql set search_path=pg_catalog,private,extensions as $$
declare
  v_today date:=(now() at time zone 'Asia/Kolkata')::date;
  v_m0 date:=date_trunc('month',(now() at time zone 'Asia/Kolkata'))::date;
  v_after_from date; v_before_from date; v_year_from date; v_m date[]; v_result jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('stockflow_instrument_signal_scan')) then
    return jsonb_build_object('skipped',true);
  end if;
  v_after_from:=(v_m0-interval '2 months')::date;   -- last 2 complete months: [v_after_from, v_m0)
  v_before_from:=(v_m0-interval '8 months')::date;  -- 6 complete months before them
  v_year_from:=(v_m0-interval '14 months')::date;   -- 12 complete months before the last 2
  select array_agg(g::date order by g) into v_m from generate_series(v_before_from,(v_m0-interval '1 month')::date,interval '1 month') g;

  with sale_vouchers as materialized (
    select v.id,v.company_id,i.customer_id,v.business_date
    from private.stockflow_economic_source_vouchers v
    join private.stockflow_economic_customer_identities i on i.company_id=v.company_id and i.source_id=v.customer_source_id
    where v.kind='sale' and not v.cancelled
      and not exists(select 1 from private.stockflow_economic_source_vouchers n
        where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
  ), item_areas as materialized (
    -- Confirmed or suggested area per catalog item; each company's catalog is expanded once.
    select c.company_id,m.product_id,m.item_name,m.area_code area
    from (select distinct company_id from sale_vouchers) c
    cross join lateral private.stockflow_item_area_map(c.company_id) m
    where m.area_code is not null
  ), item_sales as materialized (
    select s.customer_id,s.business_date,date_trunc('month',s.business_date)::date month_start,
      l.product_id item_key,a.area,l.quantity
    from sale_vouchers s
    join private.stockflow_economic_source_lines l on l.voucher_id=s.id
    join item_areas a on a.company_id=s.company_id and a.product_id=l.product_id
    where s.business_date>=v_year_from and s.business_date<=v_today
  ), item_labels as materialized (
    select distinct on (product_id) product_id,item_name from item_areas order by product_id,company_id
  ), item_months as (
    select customer_id,item_key,area,month_start,sum(quantity) qty,max(business_date) last_on
    from item_sales group by 1,2,3,4
  ), item_stats as (
    select m.customer_id,m.item_key,m.area,
      array[coalesce(sum(qty) filter(where month_start=v_m[1]),0),coalesce(sum(qty) filter(where month_start=v_m[2]),0),
        coalesce(sum(qty) filter(where month_start=v_m[3]),0),coalesce(sum(qty) filter(where month_start=v_m[4]),0),
        coalesce(sum(qty) filter(where month_start=v_m[5]),0),coalesce(sum(qty) filter(where month_start=v_m[6]),0)] before_q,
      array[coalesce(sum(qty) filter(where month_start=v_m[7]),0),coalesce(sum(qty) filter(where month_start=v_m[8]),0)] after_q,
      count(*) filter(where month_start>=v_before_from and month_start<v_after_from and qty>0) before_months,
      max(last_on) last_on
    from item_months m group by 1,2,3
  ), area_stats as (
    select customer_id,area,
      coalesce(sum(quantity) filter(where business_date>=v_after_from and business_date<v_m0),0) after_qty,
      coalesce(sum(quantity) filter(where business_date>=v_year_from and business_date<v_after_from),0) prior_qty,
      array_agg(distinct item_key order by item_key) filter(where business_date>=v_after_from and business_date<v_m0 and quantity>0) items
    from item_sales group by 1,2
  ), candidates as (
    select f.customer_id,'new_lab'::text kind,null::text area,null::text item_key,jsonb_build_object('firstSaleOn',f.first_on) detail
    from (select customer_id,min(business_date) first_on from sale_vouchers group by 1) f
    where f.first_on between v_today-45 and v_today
    union all
    -- A rapid-test jump stays a RAPID signal with its reason; it is not an immunoassay upgrade (owner, 12 Dec 2026).
    select s.customer_id,'jump',s.area,s.item_key,
      jsonb_build_object('before',to_jsonb(s.before_q),'after',to_jsonb(s.after_q),'label',coalesce(p.item_name,s.item_key))
        ||case when s.area='RAPID' then jsonb_build_object('reason','Rapid test volume up') else '{}'::jsonb end
    from item_stats s left join item_labels p on p.product_id=s.item_key
    where (s.after_q[1]+s.after_q[2])/2>=3
      and (s.after_q[1]+s.after_q[2])/2>=1.4*((s.before_q[1]+s.before_q[2]+s.before_q[3]+s.before_q[4]+s.before_q[5]+s.before_q[6])/6)
    union all
    select s.customer_id,'drop',s.area,s.item_key,jsonb_build_object('before',to_jsonb(s.before_q),'lastSaleOn',s.last_on,
      'label',coalesce(p.item_name,s.item_key))
    from item_stats s left join item_labels p on p.product_id=s.item_key
    where s.before_months>=3 and s.last_on<v_today-60
    union all
    select a.customer_id,'new_category',a.area,null,jsonb_build_object('items',to_jsonb(a.items),
      'labels',(select coalesce(jsonb_agg(coalesce(p.item_name,k) order by k),'[]'::jsonb) from unnest(a.items) k
        left join item_labels p on p.product_id=k))
    from area_stats a where a.after_qty>0 and a.prior_qty=0
  ), inserted as (
    insert into private.stockflow_instrument_signals(customer_id,kind,area,tally_item_key,detail,detected_on)
    select c.customer_id,c.kind,c.area,c.item_key,c.detail,v_today from candidates c
    where not exists(
      select 1 from private.stockflow_instrument_signals s
      where s.customer_id=c.customer_id and s.kind=c.kind and coalesce(s.tally_item_key,s.area,'')=coalesce(c.item_key,c.area,'')
        and (s.status='open' or s.resolved_at>=now()-interval '90 days'))
    on conflict do nothing
    returning kind
  )
  select jsonb_build_object('skipped',false,'detectedOn',v_today,
    'newLab',count(*) filter(where kind='new_lab'),'jump',count(*) filter(where kind='jump'),
    'drop',count(*) filter(where kind='drop'),'newCategory',count(*) filter(where kind='new_category'))
  into v_result from inserted;
  return v_result;
end$$;

-- 6. Gateway helpers: payload validation.

create function private.stockflow_iw_keys(p jsonb,p_allowed text[]) returns void
language plpgsql immutable set search_path=pg_catalog as $$
begin
  if jsonb_typeof(p) is distinct from 'object' or (p-p_allowed)<>'{}'::jsonb then
    raise exception 'Invalid instrument watch payload' using errcode='22023';
  end if;
end$$;
create function private.stockflow_iw_text(p jsonb,p_key text,p_max integer,p_required boolean) returns text
language plpgsql immutable set search_path=pg_catalog as $$
declare v text;
begin
  if not (p ? p_key) or jsonb_typeof(p->p_key)='null' then
    if p_required then raise exception 'Missing %',p_key using errcode='22023';end if;
    return null;
  end if;
  if jsonb_typeof(p->p_key)<>'string' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  v:=btrim(p->>p_key);
  if v='' then
    if p_required then raise exception 'Missing %',p_key using errcode='22023';end if;
    return null;
  end if;
  if char_length(v)>p_max then raise exception '% is too long',p_key using errcode='22023';end if;
  return v;
end$$;
create function private.stockflow_iw_enum(p jsonb,p_key text,p_allowed text[],p_required boolean) returns text
language plpgsql immutable set search_path=pg_catalog,private as $$
declare v text:=private.stockflow_iw_text(p,p_key,40,p_required);
begin
  if v is not null and not (v=any(p_allowed)) then raise exception 'Invalid %',p_key using errcode='22023';end if;
  return v;
end$$;
create function private.stockflow_iw_date(p jsonb,p_key text) returns date
language plpgsql immutable set search_path=pg_catalog,private as $$
declare v text:=private.stockflow_iw_text(p,p_key,10,false); d date;
begin
  if v is null then return null;end if;
  if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  begin d:=v::date;
  exception when others then raise exception 'Invalid %',p_key using errcode='22023';
  end;
  if d not between date '1990-01-01' and date '2100-12-31' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  return d;
end$$;
create function private.stockflow_iw_int(p jsonb,p_key text,p_min integer,p_max integer,p_required boolean) returns integer
language plpgsql immutable set search_path=pg_catalog as $$
declare n numeric;
begin
  if not (p ? p_key) or jsonb_typeof(p->p_key)='null' then
    if p_required then raise exception 'Missing %',p_key using errcode='22023';end if;
    return null;
  end if;
  if jsonb_typeof(p->p_key)<>'number' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  n:=(p->>p_key)::numeric;
  if n<>trunc(n) or n<p_min or n>p_max then raise exception 'Invalid %',p_key using errcode='22023';end if;
  return n::integer;
end$$;
create function private.stockflow_iw_uuid(p jsonb,p_key text,p_required boolean) returns uuid
language plpgsql immutable set search_path=pg_catalog,private as $$
declare v text:=private.stockflow_iw_text(p,p_key,36,p_required);
begin
  if v is null then return null;end if;
  if v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  return v::uuid;
end$$;
create function private.stockflow_iw_bool(p jsonb,p_key text,p_default boolean) returns boolean
language plpgsql immutable set search_path=pg_catalog as $$
begin
  if not (p ? p_key) or jsonb_typeof(p->p_key)='null' then return p_default;end if;
  if jsonb_typeof(p->p_key)<>'boolean' then raise exception 'Invalid %',p_key using errcode='22023';end if;
  return (p->p_key)::boolean;
end$$;
-- An active lab area code from the master list.
create function private.stockflow_iw_area(p jsonb,p_key text,p_required boolean) returns text
language plpgsql stable set search_path=pg_catalog,private as $$
declare v text:=private.stockflow_iw_text(p,p_key,40,p_required);
begin
  if v is not null and not exists(select 1 from private.stockflow_lab_areas a where a.code=v and a.active) then
    raise exception 'Select an active lab area' using errcode='22023';
  end if;
  return v;
end$$;

-- 7. Gateway. Owner, 11 Dec 2026: Sales sees all labs, as Accounts. Management/administrator: all,
-- plus the item area map. Everyone else denied.
create function public.stockflow_instrument_watch_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,private,extensions as $$
declare
  c_steps constant text[]:=array['none','met_decision_maker','demo_done','quote_sent','registered','won','lost'];
  v_actor text:=lower(btrim(coalesce(p_actor_email,'')));
  v_roles text[]; v_hash text; v_all boolean;
  v_today date:=(now() at time zone 'Asia/Kolkata')::date;
  v_page integer; v_id uuid; v_customer uuid; v_version integer; v_request text;
  v_row private.stockflow_lab_instruments%rowtype; v_new private.stockflow_lab_instruments%rowtype;
  v_signal private.stockflow_instrument_signals%rowtype;
  v_status text; v_note text; v_instrument uuid; v_key text; v_area text; v_unmapped boolean; v_result jsonb;
  v_company text; v_search text; v_link uuid; v_expected uuid; v_item record;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name='orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>v_hash then
    raise exception 'Unauthorized gateway' using errcode='42501';
  end if;
  v_roles:=private.stockflow_active_member_roles(v_actor);
  v_all:=coalesce(v_roles&&array['administrator','management'],false);
  if not v_all and not coalesce('sales'=any(v_roles),false) then
    raise exception 'Instrument watch access required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('instrument_windows','instrument_lab','instrument_save','instrument_set_step','instrument_signals','instrument_resolve_signal','instrument_item_areas','instrument_set_item_area') then
    raise exception 'Unsupported instrument watch action' using errcode='22023';
  end if;
  if p_action in ('instrument_item_areas','instrument_set_item_area') and not v_all then
    raise exception 'Management access required' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid instrument watch payload' using errcode='22023';end if;

  if p_action='instrument_windows' then
    perform private.stockflow_iw_keys(p_payload,array['page']);
    v_page:=private.stockflow_iw_int(p_payload,'page',1,4000,true);
    with inst as materialized (
      select i.id,i.customer_id,c.name customer_name,c.city town,i.area,i.brand,i.model,i.step,
        d.due_on,d.due_source,w.expected_step,w.overdue
      from private.stockflow_lab_instruments i
      join private.stockflow_customers c on c.id=i.customer_id
      cross join lateral private.stockflow_instrument_due(i.planned_on,i.contract_ends_on,i.installed_year,(i.created_at at time zone 'Asia/Kolkata')::date) d
      cross join lateral private.stockflow_instrument_window_state(i.status,i.step,d.due_on,d.due_source,v_today) w
      where i.status='active' and w.window_open
    ), selected as (
      select * from inst order by overdue desc,due_on,customer_name,id offset (v_page-1)*20 limit 20
    )
    select jsonb_build_object(
      'rows',(select coalesce(jsonb_agg(jsonb_build_object('instrumentId',s.id,'customerId',s.customer_id,
        'customerName',s.customer_name,'town',s.town,'area',s.area,'brand',s.brand,'model',s.model,
        'dueOn',s.due_on,'daysLeft',s.due_on-v_today,'dueSource',s.due_source,'step',s.step,
        'expectedStep',s.expected_step,'overdue',s.overdue) order by s.overdue desc,s.due_on,s.customer_name,s.id),'[]'::jsonb) from selected s),
      'total',(select count(*) from inst),
      'openSignals',(select count(*) from private.stockflow_instrument_signals g where g.status='open'),
      'page',v_page,'pageSize',20,'labAreas',private.stockflow_iw_lab_areas()) into v_result;
    return v_result;

  elsif p_action='instrument_lab' then
    perform private.stockflow_iw_keys(p_payload,array['customerId']);
    v_customer:=private.stockflow_iw_uuid(p_payload,'customerId',true);
    if not exists(select 1 from private.stockflow_customers where id=v_customer) then
      raise exception 'Unknown customer' using errcode='22023';
    end if;
    select jsonb_build_object(
      'customer',(select jsonb_build_object('id',c.id,'name',c.name,'town',c.city) from private.stockflow_customers c where c.id=v_customer),
      'instruments',(select coalesce(jsonb_agg(private.stockflow_instrument_watch_row(i,v_today)
        order by (i.status='active') desc,i.area,i.brand,i.id),'[]'::jsonb) from private.stockflow_lab_instruments i where i.customer_id=v_customer),
      'signals',(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'kind',g.kind,'area',g.area,'tallyItemKey',g.tally_item_key,
        'detail',g.detail,'detectedOn',g.detected_on,'version',g.version) order by g.detected_on desc,g.created_at desc,g.id),'[]'::jsonb)
        from private.stockflow_instrument_signals g where g.customer_id=v_customer and g.status='open'),
      'labAreas',private.stockflow_iw_lab_areas()
    ) into v_result;
    return v_result;

  elsif p_action='instrument_save' then
    perform private.stockflow_iw_keys(p_payload,array['id','version','customerId','area','brand','model','ownership',
      'installedYear','installedApprox','contractEndsOn','supplier','source','plannedOn','plannedNote','status','requestId']);
    v_id:=private.stockflow_iw_uuid(p_payload,'id',false);
    v_customer:=private.stockflow_iw_uuid(p_payload,'customerId',true);
    v_new.area:=private.stockflow_iw_area(p_payload,'area',true);
    v_new.brand:=private.stockflow_iw_text(p_payload,'brand',80,true);
    v_new.model:=private.stockflow_iw_text(p_payload,'model',80,false);
    v_new.ownership:=coalesce(private.stockflow_iw_enum(p_payload,'ownership',array['owned','rented','reagent_rental','unknown'],false),'unknown');
    v_new.installed_year:=private.stockflow_iw_int(p_payload,'installedYear',1990,extract(year from v_today)::integer+1,false);
    v_new.installed_approx:=private.stockflow_iw_bool(p_payload,'installedApprox',false);
    v_new.contract_ends_on:=private.stockflow_iw_date(p_payload,'contractEndsOn');
    v_new.supplier:=private.stockflow_iw_text(p_payload,'supplier',120,false);
    v_new.source:=private.stockflow_iw_enum(p_payload,'source',array['seen','lab_said','our_view'],true);
    v_new.planned_on:=private.stockflow_iw_date(p_payload,'plannedOn');
    v_new.planned_note:=private.stockflow_iw_text(p_payload,'plannedNote',300,false);
    v_new.status:=coalesce(private.stockflow_iw_enum(p_payload,'status',array['active','replaced','removed'],false),'active');
    v_request:=coalesce(private.stockflow_iw_text(p_payload,'requestId',100,false),extensions.gen_random_uuid()::text);
    if v_id is null then
      if p_payload ? 'version' then raise exception 'Version is only for updates' using errcode='22023';end if;
      if not exists(select 1 from private.stockflow_customers where id=v_customer) then
        raise exception 'Unknown customer' using errcode='22023';
      end if;
      insert into private.stockflow_lab_instruments(customer_id,area,brand,model,ownership,installed_year,installed_approx,
        contract_ends_on,supplier,source,planned_on,planned_note,status,created_by,updated_by)
      values(v_customer,v_new.area,v_new.brand,v_new.model,v_new.ownership,v_new.installed_year,v_new.installed_approx,
        v_new.contract_ends_on,v_new.supplier,v_new.source,v_new.planned_on,v_new.planned_note,v_new.status,v_actor,v_actor)
      returning * into v_row;
      insert into private.stockflow_lab_instrument_events(instrument_id,action,old_values,new_values,actor,request_id)
      values(v_row.id,'created',null,to_jsonb(v_row),v_actor,v_request);
    else
      v_version:=private.stockflow_iw_int(p_payload,'version',1,2147483647,true);
      select * into v_row from private.stockflow_lab_instruments where id=v_id for update;
      if not found then raise exception 'Unknown instrument' using errcode='22023';end if;
      if v_row.customer_id<>v_customer then raise exception 'An instrument cannot move to another lab' using errcode='22023';end if;
      if v_row.version<>v_version then raise exception 'Instrument changed; reload and retry' using errcode='40001';end if;
      update private.stockflow_lab_instruments set area=v_new.area,brand=v_new.brand,model=v_new.model,ownership=v_new.ownership,
        installed_year=v_new.installed_year,installed_approx=v_new.installed_approx,contract_ends_on=v_new.contract_ends_on,
        supplier=v_new.supplier,source=v_new.source,planned_on=v_new.planned_on,planned_note=v_new.planned_note,
        status=v_new.status,version=version+1,updated_by=v_actor,updated_at=now()
      where id=v_id returning * into v_new;
      insert into private.stockflow_lab_instrument_events(instrument_id,action,old_values,new_values,actor,request_id)
      values(v_id,'updated',to_jsonb(v_row),to_jsonb(v_new),v_actor,v_request);
      v_row:=v_new;
    end if;
    return jsonb_build_object('instrument',private.stockflow_instrument_watch_row(v_row,v_today));

  elsif p_action='instrument_set_step' then
    perform private.stockflow_iw_keys(p_payload,array['id','version','step','stepOn','requestId']);
    v_id:=private.stockflow_iw_uuid(p_payload,'id',true);
    v_version:=private.stockflow_iw_int(p_payload,'version',1,2147483647,true);
    v_new.step:=private.stockflow_iw_enum(p_payload,'step',c_steps,true);
    v_new.step_on:=coalesce(private.stockflow_iw_date(p_payload,'stepOn'),v_today);
    if v_new.step_on>v_today then raise exception 'Step date cannot be in the future' using errcode='22023';end if;
    v_request:=coalesce(private.stockflow_iw_text(p_payload,'requestId',100,false),extensions.gen_random_uuid()::text);
    select * into v_row from private.stockflow_lab_instruments where id=v_id for update;
    if not found then raise exception 'Unknown instrument' using errcode='22023';end if;
    if v_row.version<>v_version then raise exception 'Instrument changed; reload and retry' using errcode='40001';end if;
    if v_row.status<>'active' then raise exception 'Instrument is not active' using errcode='22023';end if;
    update private.stockflow_lab_instruments set step=v_new.step,step_on=v_new.step_on,version=version+1,updated_by=v_actor,updated_at=now()
    where id=v_id returning * into v_new;
    insert into private.stockflow_lab_instrument_events(instrument_id,action,old_values,new_values,actor,request_id)
    values(v_id,'step_set',to_jsonb(v_row),to_jsonb(v_new),v_actor,v_request);
    return jsonb_build_object('instrument',private.stockflow_instrument_watch_row(v_new,v_today));

  elsif p_action='instrument_signals' then
    perform private.stockflow_iw_keys(p_payload,array['page']);
    v_page:=private.stockflow_iw_int(p_payload,'page',1,4000,true);
    with open_signals as materialized (
      select g.*,c.name customer_name,c.city town from private.stockflow_instrument_signals g
      join private.stockflow_customers c on c.id=g.customer_id
      where g.status='open'
    ), selected as (
      select * from open_signals order by detected_on desc,created_at desc,id offset (v_page-1)*20 limit 20
    )
    select jsonb_build_object(
      'rows',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'customerId',s.customer_id,'customerName',s.customer_name,
        'town',s.town,'kind',s.kind,'area',s.area,'tallyItemKey',s.tally_item_key,'detail',s.detail,'detectedOn',s.detected_on,
        'version',s.version) order by s.detected_on desc,s.created_at desc,s.id),'[]'::jsonb) from selected s),
      'total',(select count(*) from open_signals),'page',v_page,'pageSize',20,'labAreas',private.stockflow_iw_lab_areas()) into v_result;
    return v_result;

  elsif p_action='instrument_resolve_signal' then
    perform private.stockflow_iw_keys(p_payload,array['id','version','status','note','instrumentId']);
    v_id:=private.stockflow_iw_uuid(p_payload,'id',true);
    v_version:=private.stockflow_iw_int(p_payload,'version',1,2147483647,true);
    v_status:=private.stockflow_iw_enum(p_payload,'status',array['converted','dismissed'],true);
    v_note:=private.stockflow_iw_text(p_payload,'note',300,false);
    v_instrument:=private.stockflow_iw_uuid(p_payload,'instrumentId',false);
    if v_note is not null and char_length(v_note)<3 then raise exception 'Note must be 3 to 300 characters' using errcode='22023';end if;
    if v_status='dismissed' and v_note is null then raise exception 'Dismissing needs a note' using errcode='22023';end if;
    if v_status='dismissed' and v_instrument is not null then raise exception 'Dismissed signals take no instrument' using errcode='22023';end if;
    if v_status='converted' and v_instrument is null then raise exception 'Converting needs an instrument' using errcode='22023';end if;
    select * into v_signal from private.stockflow_instrument_signals where id=v_id for update;
    if not found then raise exception 'Unknown signal' using errcode='22023';end if;
    if v_signal.version<>v_version or v_signal.status<>'open' then
      raise exception 'Signal changed; reload and retry' using errcode='40001';
    end if;
    if v_status='converted' and not exists(select 1 from private.stockflow_lab_instruments i
      where i.id=v_instrument and i.customer_id=v_signal.customer_id) then
      raise exception 'Instrument must belong to the same lab' using errcode='22023';
    end if;
    update private.stockflow_instrument_signals set status=v_status,resolved_by=v_actor,resolved_at=now(),
      resolution_note=v_note,instrument_id=v_instrument,version=version+1
    where id=v_id returning * into v_signal;
    return jsonb_build_object('signal',jsonb_build_object('id',v_signal.id,'customerId',v_signal.customer_id,'kind',v_signal.kind,
      'area',v_signal.area,'tallyItemKey',v_signal.tally_item_key,'status',v_signal.status,'note',v_signal.resolution_note,
      'instrumentId',v_signal.instrument_id,'version',v_signal.version));

  end if;

  -- Item areas: the economics catalog of one company (default: the latest catalog observed).
  -- tallyItemKey carries the catalog product id.
  if p_payload ? 'companyId' then
    v_company:=private.stockflow_iw_text(p_payload,'companyId',240,true);
  else
    select c.company_id into v_company from private.stockflow_economic_item_catalogs c order by c.observed_at desc,c.id desc limit 1;
  end if;

  if p_action='instrument_item_areas' then
    perform private.stockflow_iw_keys(p_payload,array['page','filter','search','companyId']);
    v_page:=private.stockflow_iw_int(p_payload,'page',1,4000,true);
    -- filter: all | suggested | none (no area) | a lab area code.
    v_status:=coalesce(private.stockflow_iw_text(p_payload,'filter',40,false),'all');
    if v_status not in ('all','suggested','none') and not exists(select 1 from private.stockflow_lab_areas a where a.code=v_status) then
      raise exception 'Invalid filter' using errcode='22023';
    end if;
    v_search:=lower(private.stockflow_iw_text(p_payload,'search',120,false));
    with items as materialized (
      select m.* from private.stockflow_item_area_map(v_company) m
      where (v_status='all' or (v_status='suggested' and m.source='suggested') or (v_status='none' and m.area_code is null)
          or m.area_code=v_status)
        and (v_search is null or strpos(lower(m.item_name),v_search)>0 or strpos(lower(coalesce(m.item_group,'')),v_search)>0)
    ), selected as (
      select * from items order by item_name,product_id offset (v_page-1)*50 limit 50
    )
    select jsonb_build_object(
      'rows',(select coalesce(jsonb_agg(jsonb_build_object('tallyItemKey',s.product_id,'name',s.item_name,'itemGroup',s.item_group,
        'area',s.area_code,'source',s.source,'changedBy',s.recorded_by,'changedOn',(s.recorded_at at time zone 'Asia/Kolkata')::date)
        order by s.item_name,s.product_id),'[]'::jsonb) from selected s),
      'total',(select count(*) from items),'page',v_page,'pageSize',50,'labAreas',private.stockflow_iw_lab_areas()) into v_result;
    return v_result;
  end if;

  -- instrument_set_item_area: append a confirmed link (same table, lock and rules as economics set_item_areas).
  -- The UI sends area; areaCode is accepted as the same field (exactly one of them).
  perform private.stockflow_iw_keys(p_payload,array['tallyItemKey','area','areaCode','reason','expectedLinkId','companyId']);
  v_key:=private.stockflow_iw_text(p_payload,'tallyItemKey',240,true);
  if (p_payload ? 'area')=(p_payload ? 'areaCode') then raise exception 'Give area (or areaCode) once' using errcode='22023';end if;
  v_area:=private.stockflow_iw_area(p_payload,case when p_payload ? 'area' then 'area' else 'areaCode' end,false);
  v_note:=private.stockflow_iw_text(p_payload,'reason',300,true);
  if char_length(v_note)<3 then raise exception 'Reason must be 3 to 300 characters' using errcode='22023';end if;
  v_expected:=private.stockflow_iw_uuid(p_payload,'expectedLinkId',false);
  if v_company is null or not exists(select 1 from private.stockflow_item_area_map(v_company) m where m.product_id=v_key) then
    raise exception 'Unknown item' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('stockflow-item-area:'||v_company||':'||v_key,0));
  select l.id into v_link from private.stockflow_economic_item_area_links l
  where l.company_id=v_company and l.product_id=v_key order by l.recorded_at desc,l.id desc limit 1;
  if p_payload ? 'expectedLinkId' and v_link is distinct from v_expected then
    raise exception 'Item area changed; reload and retry' using errcode='40001';
  end if;
  insert into private.stockflow_economic_item_area_links(company_id,product_id,area_code,reason,recorded_by,recorded_at)
  values(v_company,v_key,v_area,v_note,v_actor,clock_timestamp()) returning * into v_item;
  return jsonb_build_object('tallyItemKey',v_key,'area',v_item.area_code,'source','confirmed','changedBy',v_item.recorded_by,
    'changedOn',(v_item.recorded_at at time zone 'Asia/Kolkata')::date);
end$$;

revoke all on function private.stockflow_item_area_rule(text,text),private.stockflow_item_area_map(text),
  private.stockflow_item_area(text,text),private.stockflow_iw_lab_areas(),private.stockflow_iw_area(jsonb,text,boolean),
  private.stockflow_instrument_due(date,date,integer,date),private.stockflow_instrument_step_rank(text),
  private.stockflow_instrument_expected_step(integer),private.stockflow_instrument_window_state(text,text,date,text,date),
  private.stockflow_instrument_watch_row(private.stockflow_lab_instruments,date),private.stockflow_instrument_signal_scan(),
  private.stockflow_iw_keys(jsonb,text[]),private.stockflow_iw_text(jsonb,text,integer,boolean),
  private.stockflow_iw_enum(jsonb,text,text[],boolean),private.stockflow_iw_date(jsonb,text),
  private.stockflow_iw_int(jsonb,text,integer,integer,boolean),private.stockflow_iw_uuid(jsonb,text,boolean),
  private.stockflow_iw_bool(jsonb,text,boolean)
  from public,anon,authenticated,service_role;
revoke all on function public.stockflow_instrument_watch_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stockflow_instrument_watch_gateway(text,text,text,jsonb) to service_role;

-- 8. Daily at 02:30 IST (21:00 UTC); 60 s statement timeout. Only where pg_cron exists.
do $cron$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('stockflow-instrument-signal-scan','0 21 * * *',$job$set statement_timeout='60s'; select private.stockflow_instrument_signal_scan()$job$);
  end if;
end $cron$;

commit;
notify pgrst,'reload schema';
