begin;
-- Purchase auto-link (owner decision 10 Dec 2026: no typing in Tally).
-- Design: docs/PM-PO-NUMBER-MATCHING-DESIGN.md, advisor resolutions 1-6 and 9,
-- "Owner decision, 10 Dec 2026" and "Supplier-name check, 10 Dec 2026".

-- 1. Link identity and append-only reversals. An active link has no reversal row.
alter table private.stockflow_po_tally_receipt_links add column id uuid not null default gen_random_uuid();
alter table private.stockflow_po_tally_receipt_links add constraint stockflow_po_tally_receipt_links_pkey primary key(id);
create table private.stockflow_po_tally_receipt_reversals (
  link_id uuid primary key references private.stockflow_po_tally_receipt_links(id),
  reason text not null check (reason in ('Tally altered','Tally cancelled')),
  reversed_by text not null check (char_length(btrim(reversed_by))>0),
  reversed_at timestamptz not null default now()
);
alter table private.stockflow_po_tally_receipt_reversals enable row level security;
revoke all on private.stockflow_po_tally_receipt_reversals from public,anon,authenticated,service_role;
create trigger no_delete before delete on private.stockflow_po_tally_receipt_reversals
  for each row execute function private.prevent_business_delete();
create trigger immutable before update on private.stockflow_po_tally_receipt_reversals
  for each row execute function private.prevent_immutable_pricing_update();

-- 2. One Tally line revision may feed several POs, but each PO at most once.
-- The per-Tally-line advisory lock below replaces the old source identity index.
drop index private.stockflow_po_tally_receipt_source;
create unique index stockflow_po_tally_receipt_line_po on private.stockflow_po_tally_receipt_links(source_line_id,po_id);
create index stockflow_po_tally_receipt_tally_line on private.stockflow_po_tally_receipt_links(company_id,source_id,line_key);

create function private.stockflow_po_tally_line_lock_key(p_company text,p_source text,p_line text)
returns bigint language sql immutable set search_path=pg_catalog as $$
  select hashtextextended('po_tally_line:'||p_company||'|'||p_source||'|'||p_line,0)
$$;

create function private.stockflow_po_supplier_key(p_name text)
returns text language sql immutable set search_path=pg_catalog as $$
  select nullif(upper(btrim(regexp_replace(coalesce(p_name,''),'\s+',' ','g'))),'')
$$;

-- 3. Manual receipts are kept apart from Tally links.
alter table private.stockflow_purchase_order_lines add column manual_received_quantity numeric not null default 0;
update private.stockflow_purchase_order_lines pol set manual_received_quantity=pol.received_quantity-coalesce((
  select sum(l.quantity) from private.stockflow_po_tally_receipt_links l
  where l.po_id=pol.po_id and l.tally_item_key=pol.tally_item_key),0);
alter table private.stockflow_purchase_order_lines add constraint stockflow_po_lines_manual_received_check
  check (manual_received_quantity>=0 and manual_received_quantity<=received_quantity);

-- received_quantity = manual + active links, recomputed from scratch.
create function private.stockflow_po_refresh_received(p_po uuid,p_item text)
returns void language sql set search_path=pg_catalog,private as $$
  update private.stockflow_purchase_order_lines pol set received_quantity=pol.manual_received_quantity+coalesce((
    select sum(l.quantity) from private.stockflow_po_tally_receipt_links l
    where l.po_id=pol.po_id and l.tally_item_key=pol.tally_item_key
      and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id)),0)
  where pol.po_id=p_po and pol.tally_item_key=p_item
$$;
-- A cancelled PO keeps its status; every change bumps the version.
create function private.stockflow_po_refresh_status(p_po uuid)
returns void language sql set search_path=pg_catalog,private as $$
  update private.stockflow_purchase_orders po set status=case when po.status='cancelled' then po.status
      when exists(select 1 from private.stockflow_purchase_order_lines l where l.po_id=po.id and l.received_quantity<l.quantity) then 'open'
      else 'received' end,
    version=po.version+1,updated_at=now()
  where po.id=p_po
$$;
-- Manual receipt: caller holds the PO row lock. Stores manual = total - active links.
create function private.stockflow_po_set_manual_received(p_po uuid,p_item text,p_total numeric)
returns void language plpgsql set search_path=pg_catalog,private as $$
declare v_linked numeric;
begin
  select coalesce(sum(l.quantity),0) into v_linked from private.stockflow_po_tally_receipt_links l
  where l.po_id=p_po and l.tally_item_key=p_item
    and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id);
  if p_total-v_linked<0 then raise exception 'Less than already linked from Tally' using errcode='22023'; end if;
  update private.stockflow_purchase_order_lines set manual_received_quantity=p_total-v_linked,received_quantity=p_total
  where po_id=p_po and tally_item_key=p_item;
end $$;

-- 5. Problems (one row per Tally line revision) and the one-row run state.
create table private.stockflow_po_auto_link_problems (
  company_id text not null check (char_length(btrim(company_id)) between 1 and 240),
  source_line_id uuid primary key references private.stockflow_economic_source_lines(id),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  detail jsonb not null default '{}',
  seen_at timestamptz not null default now()
);
create index stockflow_po_auto_link_problems_seen on private.stockflow_po_auto_link_problems(seen_at);
create table private.stockflow_po_auto_link_state (
  id boolean primary key default true check (id),
  last_run_at timestamptz,
  linked integer not null default 0 check (linked>=0),
  reversed integer not null default 0 check (reversed>=0),
  problems integer not null default 0 check (problems>=0),
  error text check (error is null or char_length(error)<=500)
);
insert into private.stockflow_po_auto_link_state(id) values(true);
alter table private.stockflow_po_auto_link_problems enable row level security;
alter table private.stockflow_po_auto_link_state enable row level security;
revoke all on private.stockflow_po_auto_link_problems,private.stockflow_po_auto_link_state from public,anon,authenticated,service_role;

-- 4. Every existing reader uses active links only; the person path takes the line locks.
do $patch$
declare
  f text; pair text[]; v_count integer;
  patches text[][];
  targets text[]:=array['private.stockflow_po_receipt_candidates(uuid,text)','public.stockflow_po_receipt_gateway(text,text,text,jsonb)',
    'private.stockflow_unlinked_po_receipts(date,integer)','private.stockflow_purchase_order_json(uuid,boolean)',
    'public.stockflow_po_revision_gateway(text,text,text,jsonb)','public.stockflow_purchase_gateway_before_revisions(text,text,text,jsonb)'];
  t integer;
begin
  for t in 1..array_length(targets,1) loop
    f:=replace(pg_get_functiondef(targets[t]::regprocedure),chr(13),'');
    if t=1 then patches:=array[
      array[$a$where linked.company_id=pv.company_id and linked.source_id=pv.source_id and linked.line_key=pl.line_key)$a$,
        $a$where linked.company_id=pv.company_id and linked.source_id=pv.source_id and linked.line_key=pl.line_key
        and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=linked.id))$a$,'1']];
    elsif t=2 then patches:=array[
      array[$a$where linked.source_id=v_entry->>'sourceId' and linked.line_key=v_entry->>'lineKey' and linked.tally_item_key=v_entry->>'itemKey') then$a$,
        $a$where linked.source_id=v_entry->>'sourceId' and linked.line_key=v_entry->>'lineKey' and linked.tally_item_key=v_entry->>'itemKey'
        and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=linked.id)) then$a$,'1'],
      array[$a$if jsonb_typeof(p_payload->'links') is distinct from 'array' then raise exception 'Links required' using errcode='22023'; end if;$a$,
        $a$if jsonb_typeof(p_payload->'links') is distinct from 'array' then raise exception 'Links required' using errcode='22023'; end if;
  -- Per-Tally-line locks in one sorted order, after the PO row lock (the auto-link job uses the same order).
  declare v_line_lock record; begin
    for v_line_lock in select distinct v.company_id,e.source_id,e.line_key
      from (select value->>'sourceId' source_id,value->>'lineKey' line_key from jsonb_array_elements(p_payload->'links')
        where jsonb_typeof(value)='object') e
      join private.stockflow_economic_source_vouchers v on v.source_id=e.source_id and v.kind='purchase'
      where e.line_key is not null order by 1,2,3 loop
      perform pg_advisory_xact_lock(private.stockflow_po_tally_line_lock_key(v_line_lock.company_id,v_line_lock.source_id,v_line_lock.line_key));
    end loop;
  end;$a$,'1']];
    elsif t=3 then patches:=array[
      array[$a$where l.company_id=pv.company_id and l.source_id=pv.source_id and l.line_key=pl.line_key$a$,
        $a$where l.company_id=pv.company_id and l.source_id=pv.source_id and l.line_key=pl.line_key
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id)$a$,'1'],
      array[$a$pl.quantity,linked.quantity linked_quantity$a$,
        $a$(select pr.reason from private.stockflow_po_auto_link_problems pr where pr.source_line_id=pl.id) reason,
        pl.quantity,linked.quantity linked_quantity$a$,'1'],
      -- The key appears only when the job recorded a reason, so existing row shapes stay unchanged.
      array[$a$'openPo',open_po)$a$,$a$'openPo',open_po)||case when reason is null then '{}'::jsonb else jsonb_build_object('reason',reason) end$a$,'1']];
    elsif t=4 then patches:=array[
      array[$a$where k.po_id=l.po_id and k.tally_item_key=l.tally_item_key)$a$,
        $a$where k.po_id=l.po_id and k.tally_item_key=l.tally_item_key
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=k.id))$a$,'1']];
    elsif t=5 then patches:=array[
      array[$a$from private.stockflow_po_tally_receipt_links where po_id=v_id and tally_item_key=$a$,
        $a$from private.stockflow_po_tally_receipt_links k where not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=k.id) and po_id=v_id and tally_item_key=$a$,'2']];
    else patches:=array[
      array[$a$update private.stockflow_purchase_order_lines set received_quantity=v_qty where po_id=v_id and tally_item_key=v_entry->>'itemKey';$a$,
        $a$perform private.stockflow_po_set_manual_received(v_id,v_entry->>'itemKey',v_qty);$a$,'1']];
    end if;
    foreach pair slice 1 in array patches loop
      v_count:=(length(f)-length(replace(f,pair[1],'')))/length(pair[1]);
      if v_count<>pair[3]::integer then raise exception 'PO auto-link anchor changed in %: % (found %)',targets[t],pair[1],v_count; end if;
      f:=replace(f,pair[1],pair[2]);
    end loop;
    execute f;
  end loop;
end $patch$;

-- Matching stages for one Tally line; first failing rule gives the reason.
create function private.stockflow_po_auto_link_fit(p_line uuid,p_item text,p_unit text,p_party text,p_date date)
returns table(n_supplier bigint,n_item bigint,n_unit bigint,n_fit bigint,fit_names text,fit_id uuid)
language sql stable set search_path=pg_catalog,private as $$
  with supplier as (
    select po.id,po.po_number from private.stockflow_purchase_orders po
    where po.status='open' and private.stockflow_po_supplier_key(po.supplier_name)=p_party
      and (po.created_at at time zone 'Asia/Kolkata')::date<=p_date
  ), item as (
    select s.id,s.po_number,pol.quantity-pol.received_quantity due,
      coalesce(lower(btrim(p_unit))=lower(btrim(coalesce(pol.unit,p.base_unit))),false) same_unit
    from supplier s
    join private.stockflow_purchase_order_lines pol on pol.po_id=s.id and pol.tally_item_key=p_item
    left join private.stockflow_products p on p.tally_item_key=pol.tally_item_key
    where not exists(select 1 from private.stockflow_po_tally_receipt_links l where l.source_line_id=p_line and l.po_id=s.id)
  )
  select (select count(*) from supplier),(select count(*) from item),(select count(*) from item where same_unit),
    (select count(*) from item where same_unit and due>0),
    (select string_agg(po_number,', ' order by po_number) from item where same_unit and due>0),
    (select id from item where same_unit and due>0 order by po_number limit 1)
$$;

-- 6. The job. Never waits on a lock: busy POs/lines are skipped and retried next run.
create function private.stockflow_po_auto_link(p_limit integer default 200)
returns jsonb language plpgsql set search_path=pg_catalog,private,extensions as $$
declare
  c_actor constant text:='system:po-auto-link';
  v_started timestamptz:=clock_timestamp();
  v_budget constant interval:='12 seconds';
  v_today date:=(now() at time zone 'Asia/Kolkata')::date;
  v_from date;
  v_linked integer:=0; v_reversed integer:=0; v_errors integer:=0; v_error text; v_problems integer;
  v_rev record; v_line record; v_fit record; v_again record;
  v_po private.stockflow_purchase_orders%rowtype;
  v_reason text; v_detail jsonb; v_all_linked numeric; v_unlinked numeric; v_due numeric; v_qty numeric; v_linked_pos text;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'Invalid auto-link limit' using errcode='22023'; end if;
  if not pg_try_advisory_xact_lock(hashtext('stockflow_po_auto_link')) then
    return jsonb_build_object('skipped',true); end if;

  -- Step 1: reverse active links whose Tally line was altered or cancelled.
  for v_rev in
    select l.id,l.po_id,l.tally_item_key,l.company_id,l.source_id,l.line_key,l.quantity,
      case when pv.cancelled or lv.cancelled then 'Tally cancelled' else 'Tally altered' end reason
    from private.stockflow_po_tally_receipt_links l
    join private.stockflow_economic_source_lines pl on pl.id=l.source_line_id
    join private.stockflow_economic_source_vouchers pv on pv.id=pl.voucher_id
    cross join lateral (select v.id,v.cancelled from private.stockflow_economic_source_vouchers v
      where v.company_id=pv.company_id and v.source_id=pv.source_id order by v.source_revision desc limit 1) lv
    where not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id)
      and (pv.cancelled or lv.cancelled or lv.id<>pv.id)
    order by l.po_id,l.company_id,l.source_id,l.line_key
  loop
    exit when clock_timestamp()-v_started>v_budget;
    begin
      select * into v_po from private.stockflow_purchase_orders where id=v_rev.po_id for update skip locked;
      if not found then continue; end if;
      if not pg_try_advisory_xact_lock(private.stockflow_po_tally_line_lock_key(v_rev.company_id,v_rev.source_id,v_rev.line_key)) then
        continue; end if;
      if exists(select 1 from private.stockflow_po_tally_receipt_reversals where link_id=v_rev.id) then continue; end if;
      insert into private.stockflow_po_tally_receipt_reversals(link_id,reason,reversed_by) values(v_rev.id,v_rev.reason,c_actor);
      perform private.stockflow_po_refresh_received(v_rev.po_id,v_rev.tally_item_key);
      perform private.stockflow_po_refresh_status(v_rev.po_id);
      insert into private.stockflow_purchase_order_events(po_id,event_type,actor_email,metadata)
        values(v_rev.po_id,'receive_purchase_order',c_actor,jsonb_build_object('source','tally_reversal','reason',v_rev.reason,
          'linkId',v_rev.id,'itemKey',v_rev.tally_item_key,'sourceId',v_rev.source_id,'lineKey',v_rev.line_key,'quantity',v_rev.quantity));
      v_reversed:=v_reversed+1;
    exception when others then
      v_errors:=v_errors+1; v_error:=left(sqlerrm,300);
    end;
  end loop;

  v_from:=least(v_today-29,coalesce((select min((created_at at time zone 'Asia/Kolkata')::date)
    from private.stockflow_purchase_orders where status='open'),v_today-29));
  -- Problems only describe current, non-cancelled, in-window Tally line revisions that are not fully
  -- linked (a person may have linked the line through Mark received since the last run).
  delete from private.stockflow_po_auto_link_problems pr where not exists(
    select 1 from private.stockflow_economic_source_lines pl
    join private.stockflow_economic_source_vouchers pv on pv.id=pl.voucher_id
    where pl.id=pr.source_line_id and not pv.cancelled and pv.business_date>=v_from
      and not exists(select 1 from private.stockflow_economic_source_vouchers nv
        where nv.company_id=pv.company_id and nv.source_id=pv.source_id and nv.source_revision>pv.source_revision)
      and pl.quantity>(select coalesce(sum(l.quantity),0) from private.stockflow_po_tally_receipt_links l
        where l.source_line_id=pl.id
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id)));

  -- Step 2: link. Lines never seen first, then least recently seen; date and reference order within.
  for v_line in
    select pl.id,pv.company_id,pv.source_id,pl.line_key,pv.business_date,pl.quantity,pl.unit,pl.evidence->>'label' item_key,
      private.stockflow_po_supplier_key(pv.evidence->>'nativePartyName') party,
      coalesce(nullif(btrim(pv.evidence->>'sourceReference'),''),pv.source_id) reference
    from private.stockflow_economic_source_lines pl
    join private.stockflow_economic_source_vouchers pv on pv.id=pl.voucher_id
    left join private.stockflow_po_auto_link_problems pr on pr.source_line_id=pl.id
    where pv.kind='purchase' and not pv.cancelled and pl.quantity>0 and pv.business_date>=v_from
      and not exists(select 1 from private.stockflow_economic_source_vouchers nv
        where nv.company_id=pv.company_id and nv.source_id=pv.source_id and nv.source_revision>pv.source_revision)
      and pl.quantity>(select coalesce(sum(l.quantity),0) from private.stockflow_po_tally_receipt_links l
        where l.source_line_id=pl.id
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id))
    order by pr.seen_at nulls first,pv.business_date,coalesce(nullif(btrim(pv.evidence->>'sourceReference'),''),pv.source_id),
      pv.source_id,pl.line_key,pv.company_id
    limit p_limit
  loop
    exit when clock_timestamp()-v_started>v_budget;
    begin
      v_reason:=null; v_detail:='{}'::jsonb;
      -- A stale link from an older revision must be reversed first (it was busy in step 1).
      if exists(select 1 from private.stockflow_po_tally_receipt_links l
        where l.company_id=v_line.company_id and l.source_id=v_line.source_id and l.line_key=v_line.line_key
          and l.source_line_id<>v_line.id
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id)) then
        continue; end if;
      if v_line.party is null then
        v_reason:='Supplier not known (older Tally import)';
      else
        select * into v_fit from private.stockflow_po_auto_link_fit(v_line.id,v_line.item_key,v_line.unit,v_line.party,v_line.business_date);
        if v_fit.n_supplier=0 then v_reason:='No open PO to this supplier';
        elsif v_fit.n_item=0 then v_reason:='Item not on an open PO to this supplier';
        elsif v_fit.n_unit=0 then v_reason:='Different unit';
        elsif v_fit.n_fit=0 then v_reason:='PO already fully received';
        elsif v_fit.n_fit>1 then
          v_reason:=left('Several open POs fit: '||v_fit.fit_names,500); v_detail:=jsonb_build_object('poNumbers',v_fit.fit_names);
        else
          select * into v_po from private.stockflow_purchase_orders where id=v_fit.fit_id for update skip locked;
          if not found then continue; end if;
          if not pg_try_advisory_xact_lock(private.stockflow_po_tally_line_lock_key(v_line.company_id,v_line.source_id,v_line.line_key)) then
            continue; end if;
          -- Re-check everything under both locks with fresh statements.
          select * into v_again from private.stockflow_po_auto_link_fit(v_line.id,v_line.item_key,v_line.unit,v_line.party,v_line.business_date);
          if v_again.n_fit<>1 or v_again.fit_id is distinct from v_fit.fit_id then continue; end if;
          select coalesce(sum(l.quantity),0) into v_all_linked from private.stockflow_po_tally_receipt_links l
          where l.company_id=v_line.company_id and l.source_id=v_line.source_id and l.line_key=v_line.line_key
            and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id);
          v_unlinked:=v_line.quantity-v_all_linked;
          select pol.quantity-pol.received_quantity into v_due from private.stockflow_purchase_order_lines pol
          where pol.po_id=v_po.id and pol.tally_item_key=v_line.item_key;
          if v_unlinked<=0 or coalesce(v_due,0)<=0 then continue; end if;
          v_qty:=least(v_unlinked,v_due);
          insert into private.stockflow_po_tally_receipt_links(po_id,tally_item_key,company_id,source_id,line_key,source_line_id,
            business_date,quantity,unit,linked_by)
          values(v_po.id,v_line.item_key,v_line.company_id,v_line.source_id,v_line.line_key,v_line.id,
            v_line.business_date,v_qty,v_line.unit,c_actor);
          perform private.stockflow_po_refresh_received(v_po.id,v_line.item_key);
          perform private.stockflow_po_refresh_status(v_po.id);
          insert into private.stockflow_purchase_order_events(po_id,event_type,actor_email,metadata)
            values(v_po.id,'receive_purchase_order',c_actor,jsonb_build_object('source','tally_auto_link',
              'links',jsonb_build_array(jsonb_build_object('itemKey',v_line.item_key,'sourceId',v_line.source_id,
                'lineKey',v_line.line_key,'quantity',v_qty)),'reference',v_line.reference));
          v_linked:=v_linked+1;
          if v_unlinked>v_qty then
            v_reason:='More than ordered on '||v_po.po_number;
            v_detail:=jsonb_build_object('poNumbers',v_po.po_number,'unlinkedQuantity',v_unlinked-v_qty);
          end if;
        end if;
      end if;
      -- A partly linked line with nothing left to fit keeps the over-supply reason.
      if v_reason in ('No open PO to this supplier','Item not on an open PO to this supplier','Different unit','PO already fully received') then
        select string_agg(distinct po.po_number,', ') into v_linked_pos
        from private.stockflow_po_tally_receipt_links l join private.stockflow_purchase_orders po on po.id=l.po_id
        where l.source_line_id=v_line.id
          and not exists(select 1 from private.stockflow_po_tally_receipt_reversals rv where rv.link_id=l.id);
        if v_linked_pos is not null then
          v_reason:=left('More than ordered on '||v_linked_pos,500); v_detail:=jsonb_build_object('poNumbers',v_linked_pos);
        end if;
      end if;
      if v_reason is null then
        delete from private.stockflow_po_auto_link_problems where source_line_id=v_line.id;
      else
        insert into private.stockflow_po_auto_link_problems(company_id,source_line_id,reason,detail,seen_at)
          values(v_line.company_id,v_line.id,v_reason,v_detail,clock_timestamp())
        on conflict(source_line_id) do update set reason=excluded.reason,detail=excluded.detail,seen_at=excluded.seen_at;
      end if;
    exception when others then
      v_errors:=v_errors+1; v_error:=left(sqlerrm,300);
      begin
        insert into private.stockflow_po_auto_link_problems(company_id,source_line_id,reason,detail,seen_at)
          values(v_line.company_id,v_line.id,left('Could not link: '||sqlerrm,500),jsonb_build_object('sqlstate',sqlstate),clock_timestamp())
        on conflict(source_line_id) do update set reason=excluded.reason,detail=excluded.detail,seen_at=excluded.seen_at;
      exception when others then null;
      end;
    end;
  end loop;

  select count(*) into v_problems from private.stockflow_po_auto_link_problems;
  update private.stockflow_po_auto_link_state set last_run_at=clock_timestamp(),linked=v_linked,reversed=v_reversed,problems=v_problems,
    error=case when v_errors>0 then left(v_errors||' line(s) failed; last: '||v_error,500) end
  where id;
  return jsonb_build_object('linked',v_linked,'reversed',v_reversed,'problems',v_problems,'errors',v_errors);
end $$;

revoke all on function private.stockflow_po_tally_line_lock_key(text,text,text),private.stockflow_po_supplier_key(text),
  private.stockflow_po_refresh_received(uuid,text),private.stockflow_po_refresh_status(uuid),
  private.stockflow_po_set_manual_received(uuid,text,numeric),
  private.stockflow_po_auto_link_fit(uuid,text,text,text,date),private.stockflow_po_auto_link(integer)
  from public,anon,authenticated,service_role;

-- 7. Every 15 minutes; 20 s statement timeout, same pattern as the economic rebuild job.
do $cron$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('stockflow-po-auto-link','*/15 * * * *',$job$set statement_timeout='20s'; select private.stockflow_po_auto_link()$job$);
  end if;
end $cron$;

commit;
notify pgrst,'reload schema';
