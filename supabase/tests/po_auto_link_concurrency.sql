-- Disposable replay database only. dblink sessions need committed fixtures.
-- Every fixture key carries a per-run suffix, so the file can run again on a kept database.
-- POs come from public.stockflow_purchase_gateway; Tally purchases from the economic snapshot import.
create extension if not exists dblink with schema public;
create temporary table pal_race_config as select secret_sha256 from private.stockflow_gateway_config where name='orders';
create temporary table pal_race as select substr(replace(gen_random_uuid()::text,'-',''),1,10) sfx;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('pal-race-key','sha256'),'hex') where name='orders';
insert into public.stockflow_snapshots(id,company,fetched_at,payload)
 values('suprabha','TEST COMPANY',now()::text,'{"catalog":[]}'::jsonb) on conflict(id) do nothing;

create or replace function public.test_pal_race_receive(p_id uuid,p_actor text,p_source text,p_item text) returns jsonb language plpgsql as $$
begin
 delete from private.stockflow_request_log where actor_email=p_actor;
 return public.stockflow_po_receipt_gateway('pal-race-key',p_actor,'receive_from_tally',jsonb_build_object(
  'id',p_id,'expectedVersion',1,'idempotencyKey',gen_random_uuid(),
  'links',jsonb_build_array(jsonb_build_object('itemKey',p_item,'sourceId',p_source,'lineKey','1'))));
exception when sqlstate 'PT409' then return jsonb_build_object('error',sqlstate,'message',sqlerrm);
-- Raw unique violations, deadlocks and all unrelated errors must fail the test.
end $$;
revoke all on function public.test_pal_race_receive(uuid,text,text,text) from public,anon,authenticated;

-- Imports one purchase voucher (quantity 2, party = the matching supplier) through the snapshot import.
create or replace function public.test_pal_race_import(p_sfx text,p_k text) returns void language plpgsql as $$
declare d date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 update public.stockflow_snapshots set payload=jsonb_build_object('catalog','[]'::jsonb,'economicEvidence',jsonb_build_object(
  'schemaVersion',1,'companyId','palr-company-'||p_sfx,'sourceVersion','palr-'||p_sfx||'-'||p_k,'completeWindow',false,
  'vouchers',jsonb_build_array(jsonb_build_object('sourceId','palr-v'||p_k||'-'||p_sfx,'revision','1','date',to_char(d,'YYYY-MM-DD'),
   'kind','purchase','amountStatus','verified','sourceReference','PALR/'||p_k,'voucherType','Purchase','classificationPolicy','native_economic_v1',
   'nativePartyName','PALR Match '||p_k||' '||p_sfx,
   'lines',jsonb_build_array(jsonb_build_object('lineKey','1','productId','palr-guid-'||p_k,'quantity','2','unit','Nos',
    'netSalesPaise','5000','label','PALR-'||p_k||'-'||p_sfx)))))) where id='suprabha';
 if not exists(select 1 from private.stockflow_economic_source_vouchers where company_id='palr-company-'||p_sfx and source_id='palr-v'||p_k||'-'||p_sfx) then
  raise exception 'PALR fixture import rejected: %',p_k; end if;
end $$;
revoke all on function public.test_pal_race_import(text,text) from public,anon,authenticated;

-- Committed fixtures. Literal checks: item/supplier 1-240/1-220 chars, rate>0, unit Nos = base unit,
-- effective date inside the 365-day supplier window, positive quantities, finite dates.
do $fixtures$
declare s text:=(select sfx from pal_race); d date:=(now() at time zone 'Asia/Kolkata')::date; k text; v jsonb;
begin
 insert into public.stockflow_members(email,role,roles,status) values
  ('pal-race-a-'||s||'@test.local','operations',array['operations'],'active'),
  ('pal-race-b-'||s||'@test.local','operations',array['operations'],'active');
 foreach k in array array['1','2','3','4'] loop
  insert into private.stockflow_products(tally_item_key,name,base_unit) values('PALR-'||k||'-'||s,'PALR item '||k,'Nos');
  insert into private.stockflow_supplier_prices(tally_item_key,supplier_name,rate,unit,effective_at,source_reference,source_id) values
   ('PALR-'||k||'-'||s,'PALR Match '||k||' '||s,25,'Nos',d-5,'PALR price '||k,'palr-price-'||k||'-'||s),
   ('PALR-'||k||'-'||s,'PALR Other '||k||' '||s,30,'Nos',d-5,'PALR other '||k,'palr-other-'||k||'-'||s);
  -- One PO to the matching supplier and one to another supplier, quantity 2 each.
  foreach v in array array[jsonb_build_object('n','Match'),jsonb_build_object('n','Other')] loop
   delete from private.stockflow_request_log where actor_email='pal-race-a-'||s||'@test.local';
   perform public.stockflow_purchase_gateway('pal-race-key','pal-race-a-'||s||'@test.local','create_purchase_orders',jsonb_build_object(
    'idempotencyKey',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object('itemKey','PALR-'||k||'-'||s,'quantity',2,
    'supplierName','PALR '||(v->>'n')||' '||k||' '||s))));
  end loop;
 end loop;
 perform public.test_pal_race_import(s,'1');
end $fixtures$;

do $race$
declare s text:=(select sfx from pal_race); v_a jsonb; v_b jsonb; v_pid integer; v_attempt integer;
 po_match1 uuid; po_other1 uuid; po_match2 uuid; po_other2 uuid; v_actor_b text;
begin
 v_actor_b:='pal-race-b-'||s||'@test.local';
 select id into po_match1 from private.stockflow_purchase_orders where supplier_name='PALR Match 1 '||s;
 select id into po_other1 from private.stockflow_purchase_orders where supplier_name='PALR Other 1 '||s;
 select id into po_match2 from private.stockflow_purchase_orders where supplier_name='PALR Match 2 '||s;
 select id into po_other2 from private.stockflow_purchase_orders where supplier_name='PALR Other 2 '||s;
 perform public.dblink_connect('pal_a','dbname='||current_database()||' user='||current_user||' options=-cstatement_timeout=15000');
 perform public.dblink_connect('pal_b','dbname='||current_database()||' user='||current_user||' options=-cstatement_timeout=15000');
 select pid into v_pid from public.dblink('pal_b','select pg_backend_pid()') as t(pid integer);

 -- C1: job first. The person (another PO) waits on the Tally line lock, then gets PT409.
 perform public.dblink_exec('pal_a','begin');
 select result into v_a from public.dblink('pal_a','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 if not exists(select 1 from public.dblink('pal_a',format($q$select 1 from private.stockflow_po_tally_receipt_links where po_id=%L$q$,po_match1)) as t(x integer)) then
  raise exception 'C1: job did not link the matching PO: %',v_a; end if;
 perform public.dblink_send_query('pal_b',format('select public.test_pal_race_receive(%L,%L,%L,%L)',
  po_other1,v_actor_b,'palr-v1-'||s,'PALR-1-'||s));
 for v_attempt in 1..500 loop
  exit when exists(select 1 from pg_locks where pid=v_pid and not granted);
  perform pg_sleep(0.01);
 end loop;
 if not exists(select 1 from pg_locks where pid=v_pid and locktype='advisory' and not granted) then
  raise exception 'C1: person did not wait on the Tally line lock'; end if;
 perform public.dblink_exec('pal_a','commit');
 select result into v_b from public.dblink_get_result('pal_b') as t(result jsonb);
 perform * from public.dblink_get_result('pal_b') as t(result jsonb);
 if v_b is distinct from '{"error":"PT409","message":"Already recorded on another PO"}'::jsonb then
  raise exception 'C1: expected PT409 for the person, got %',v_b; end if;
 if (select status<>'received' or version<>2 from private.stockflow_purchase_orders where id=po_match1)
  or (select status<>'open' or version<>1 from private.stockflow_purchase_orders where id=po_other1)
  or exists(select 1 from private.stockflow_purchase_order_events where po_id=po_other1 and event_type='receive_purchase_order') then
  raise exception 'C1: wrong PO outcome'; end if;
 raise notice 'PASS C1: job first, person waits and gets PT409';

 -- C2: person first. The job never waits and links nothing for that line.
 perform * from public.dblink('pal_b',format('select public.test_pal_race_import(%L,%L)::text',s,'2')) as t(x text);
 perform public.dblink_exec('pal_b','begin');
 select result into v_b from public.dblink('pal_b',format('select public.test_pal_race_receive(%L,%L,%L,%L)',
  po_other2,v_actor_b,'palr-v2-'||s,'PALR-2-'||s)) as t(result jsonb);
 if v_b->>'status' is distinct from 'received' then raise exception 'C2: person receipt failed: %',v_b; end if;
 select result into v_a from public.dblink('pal_a','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 if exists(select 1 from private.stockflow_po_tally_receipt_links where po_id=po_match2) then
  raise exception 'C2: job linked a line the person holds'; end if;
 perform public.dblink_exec('pal_b','commit');
 select result into v_a from public.dblink('pal_a','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 if exists(select 1 from private.stockflow_po_tally_receipt_links where po_id=po_match2)
  or (select count(*) from private.stockflow_po_tally_receipt_links l
   where l.company_id='palr-company-'||s and l.source_id='palr-v2-'||s)<>1
  or (select received_quantity<>0 from private.stockflow_purchase_order_lines where po_id=po_match2) then
  raise exception 'C2: double receipt after the person committed'; end if;
 raise notice 'PASS C2: person first, job skips without waiting';

 -- C3: job against job. The second run returns at once; the first links once.
 perform * from public.dblink('pal_b',format('select public.test_pal_race_import(%L,%L)::text',s,'3')) as t(x text);
 perform public.dblink_exec('pal_a','begin');
 select result into v_a from public.dblink('pal_a','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 select result into v_b from public.dblink('pal_b','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 perform public.dblink_exec('pal_a','commit');
 if v_b is distinct from '{"skipped":true}'::jsonb then raise exception 'C3: second job did not skip: %',v_b; end if;
 if (select count(*) from private.stockflow_po_tally_receipt_links where company_id='palr-company-'||s and source_id='palr-v3-'||s)<>1 then
  raise exception 'C3: job against job linked % times',(select count(*) from private.stockflow_po_tally_receipt_links
   where company_id='palr-company-'||s and source_id='palr-v3-'||s); end if;
 select result into v_b from public.dblink('pal_b','select private.stockflow_po_auto_link(5000)') as t(result jsonb);
 if (select count(*) from private.stockflow_po_tally_receipt_links where company_id='palr-company-'||s)<>3 then
  raise exception 'C3: re-run changed links'; end if;
 raise notice 'PASS C3: job against job never double-links';

 -- C5: person against person (no job). The line lock replaces the old source unique index.
 perform * from public.dblink('pal_b',format('select public.test_pal_race_import(%L,%L)::text',s,'4')) as t(x text);
 perform public.dblink_exec('pal_a','begin');
 select result into v_a from public.dblink('pal_a',format('select public.test_pal_race_receive(%L,%L,%L,%L)',
  (select id from private.stockflow_purchase_orders where supplier_name='PALR Match 4 '||s),'pal-race-a-'||s||'@test.local',
  'palr-v4-'||s,'PALR-4-'||s)) as t(result jsonb);
 if v_a->>'status' is distinct from 'received' then raise exception 'C5: first person failed: %',v_a; end if;
 perform public.dblink_send_query('pal_b',format('select public.test_pal_race_receive(%L,%L,%L,%L)',
  (select id from private.stockflow_purchase_orders where supplier_name='PALR Other 4 '||s),v_actor_b,'palr-v4-'||s,'PALR-4-'||s));
 for v_attempt in 1..500 loop
  exit when exists(select 1 from pg_locks where pid=v_pid and not granted);
  perform pg_sleep(0.01);
 end loop;
 if not exists(select 1 from pg_locks where pid=v_pid and locktype='advisory' and not granted) then
  raise exception 'C5: second person did not wait on the Tally line lock'; end if;
 perform public.dblink_exec('pal_a','commit');
 select result into v_b from public.dblink_get_result('pal_b') as t(result jsonb);
 perform * from public.dblink_get_result('pal_b') as t(result jsonb);
 if v_b is distinct from '{"error":"PT409","message":"Already recorded on another PO"}'::jsonb then
  raise exception 'C5: expected PT409 for the second person, got %',v_b; end if;
 if (select count(*) from private.stockflow_po_tally_receipt_links where company_id='palr-company-'||s and source_id='palr-v4-'||s)<>1
  or (select version<>1 or status<>'open' from private.stockflow_purchase_orders where supplier_name='PALR Other 4 '||s) then
  raise exception 'C5: person against person double-linked'; end if;
 raise notice 'PASS C5: person against person, exactly one link';

 -- Invariants: never over-received; received = manual + active links; no Tally line over-linked.
 if exists(select 1 from private.stockflow_purchase_order_lines pol where pol.received_quantity>pol.quantity
   or pol.received_quantity<>pol.manual_received_quantity+coalesce((select sum(l.quantity) from private.stockflow_po_tally_receipt_links l
    where l.po_id=pol.po_id and l.tally_item_key=pol.tally_item_key
     and not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)),0))
  or exists(select 1 from private.stockflow_po_tally_receipt_links l join private.stockflow_economic_source_lines pl on pl.id=l.source_line_id
   where not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)
   group by pl.id,pl.quantity having sum(l.quantity)>pl.quantity) then
  raise exception 'Race invariants broken'; end if;
 perform public.dblink_disconnect('pal_a');
 perform public.dblink_disconnect('pal_b');
 raise notice 'PASS C4: never over-received after all races';
end $race$;
drop function public.test_pal_race_receive(uuid,text,text,text);
drop function public.test_pal_race_import(text,text);
update private.stockflow_gateway_config set secret_sha256=(select secret_sha256 from pal_race_config) where name='orders';
drop table pal_race_config;
drop table pal_race;
