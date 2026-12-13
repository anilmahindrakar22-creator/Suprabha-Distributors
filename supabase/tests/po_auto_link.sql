begin;
set local statement_timeout='120s';
-- PO auto-link (20270222090000_po_auto_link.sql). Everything rolls back.
-- POs are created through public.stockflow_purchase_gateway; Tally purchases through the
-- economic snapshot import (economicEvidence) with nativePartyName in voucher evidence.
-- Catalog master rows (products, supplier prices) are direct fixtures; their literals are
-- checked against the table constraints in PAL0 below.
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('pal-test-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,roles,status) values('pal-admin@test.local','administrator',array['administrator'],'active');
insert into public.stockflow_snapshots(id,company,fetched_at,payload)
 values('suprabha','TEST COMPANY',now()::text,'{"catalog":[]}'::jsonb) on conflict(id) do nothing;
create temp table pal_items(item text primary key,supplier text not null);
insert into pal_items values
 ('PAL-ONE','PAL Supplier One'),('PAL-PART','PAL Supplier Part'),('PAL-OVER','PAL Supplier Over'),
 ('PAL-WRONG','PAL Supplier W'),('PAL-AMB','PAL Supplier A'),('PAL-NOPARTY','PAL Supplier N'),
 ('PAL-LATE','PAL Supplier L'),('PAL-ALT','PAL Supplier Alt'),('PAL-CAN','PAL Supplier C'),
 ('PAL-MAN','PAL Supplier M'),('PAL-REV','PAL Supplier R');
insert into private.stockflow_products(tally_item_key,name,base_unit) select item,item||' name','Nos' from pal_items;
insert into private.stockflow_supplier_prices(tally_item_key,supplier_name,rate,unit,effective_at,source_reference,source_id)
 select item,supplier,25,'Nos',(now() at time zone 'Asia/Kolkata')::date-10,'PAL price '||item,'pal-price-'||lower(item) from pal_items;

create function pg_temp.pal_assert(p_ok boolean,p_message text) returns void language plpgsql as $$
begin if p_ok is distinct from true then raise exception 'PO auto-link: %',p_message; end if; end $$;
create function pg_temp.pal_today() returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.pal_po(p_item text,p_qty numeric) returns uuid language plpgsql as $$
declare v jsonb;
begin
 delete from private.stockflow_request_log where actor_email='pal-admin@test.local';
 v:=public.stockflow_purchase_gateway('pal-test-key','pal-admin@test.local','create_purchase_orders',jsonb_build_object(
  'idempotencyKey',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object('itemKey',p_item,'quantity',p_qty,
  'supplierName',(select supplier from pal_items where item=p_item)))));
 return (v->'purchaseOrders'->0->>'id')::uuid;
end $$;
create function pg_temp.pal_receive(p_po uuid,p_item text,p_total numeric) returns jsonb language plpgsql as $$
begin
 delete from private.stockflow_request_log where actor_email='pal-admin@test.local';
 return public.stockflow_purchase_gateway('pal-test-key','pal-admin@test.local','receive_purchase_order',jsonb_build_object(
  'id',p_po,'expectedVersion',(select version from private.stockflow_purchase_orders where id=p_po),'idempotencyKey',gen_random_uuid(),
  'lines',jsonb_build_array(jsonb_build_object('itemKey',p_item,'receivedQuantity',p_total))));
end $$;
-- One purchase voucher with one line through the real import path. p_party null omits nativePartyName.
create function pg_temp.pal_import(p_source text,p_revision integer,p_day date,p_party text,p_item text,p_qty numeric,
 p_unit text default 'Nos',p_cancelled boolean default false) returns void language plpgsql as $$
declare v_entry jsonb;
begin
 v_entry:=jsonb_build_object('sourceId',p_source,'revision',p_revision::text,'date',to_char(p_day,'YYYY-MM-DD'),'kind','purchase',
  'amountStatus','verified','sourceReference','PAL/'||p_source,'voucherType','Purchase','classificationPolicy','native_economic_v1',
  'cancelled',p_cancelled,
  'lines',case when p_cancelled then '[]'::jsonb else jsonb_build_array(jsonb_build_object('lineKey','1','productId','pal-guid-'||lower(p_item),
   'quantity',p_qty::text,'unit',p_unit,'netSalesPaise',(p_qty*2500)::bigint::text,'label',p_item)) end);
 if p_party is not null then v_entry:=v_entry||jsonb_build_object('nativePartyName',p_party); end if;
 update public.stockflow_snapshots set payload=jsonb_build_object('catalog','[]'::jsonb,'economicEvidence',jsonb_build_object(
  'schemaVersion',1,'companyId','pal-company','sourceVersion','pal-'||p_source||'-'||p_revision,'completeWindow',false,
  'vouchers',jsonb_build_array(v_entry))) where id='suprabha';
 perform pg_temp.pal_assert(exists(select 1 from private.stockflow_economic_source_vouchers where company_id='pal-company'
  and source_id=p_source and source_revision=p_revision),'import rejected '||p_source||' rev '||p_revision);
end $$;
create function pg_temp.pal_line(p_source text) returns uuid language sql as $$
 select l.id from private.stockflow_economic_source_lines l join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
 where v.company_id='pal-company' and v.source_id=p_source order by v.source_revision desc limit 1
$$;
create function pg_temp.pal_reason(p_source text) returns text language sql as $$
 select reason from private.stockflow_po_auto_link_problems where source_line_id=pg_temp.pal_line(p_source)
$$;
create function pg_temp.pal_active(p_po uuid) returns numeric language sql as $$
 select coalesce(sum(l.quantity),0) from private.stockflow_po_tally_receipt_links l where l.po_id=p_po
  and not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)
$$;
create function pg_temp.pal_run() returns jsonb language sql as $$ select private.stockflow_po_auto_link(5000) $$;
create function pg_temp.pal_np_row(p_source text) returns jsonb language plpgsql as $$
declare v_page integer; v jsonb; r jsonb;
begin
 for v_page in 1..20 loop
  v:=private.stockflow_unlinked_po_receipts(pg_temp.pal_today(),v_page);
  select x into r from jsonb_array_elements(v->'rows') x where x->>'sourceId'=p_source;
  if r is not null or jsonb_array_length(v->'rows')=0 then return r; end if;
 end loop;
 return null;
end $$;

do $tests$
declare a uuid; b uuid; c uuid; v jsonb; v_code text; v_message text; v_counts jsonb; v_before jsonb; d date:=pg_temp.pal_today();
begin
 -- PAL0: static check that direct catalog literals satisfy their table constraints.
 perform pg_temp.pal_assert((select bool_and(char_length(btrim(item)) between 1 and 240 and char_length(btrim(supplier)) between 1 and 220
  and char_length(btrim('PAL price '||item)) between 1 and 160 and char_length('pal-price-'||lower(item)) between 1 and 240) from pal_items)
  and isfinite(d-10) and 25>0,'PAL0 fixture literals');
 perform pg_temp.pal_assert((select bool_and(s.effective_at between d-365 and d and lower(btrim(s.unit))=lower(btrim(p.base_unit)))
  from private.stockflow_supplier_prices s join private.stockflow_products p using(tally_item_key) join pal_items i on i.item=s.tally_item_key),'PAL0 supplier option window');
 raise notice 'PASS PAL0: fixture literals satisfy constraints';

 -- PAL1: single fit links; supplier name compared after normalisation.
 a:=pg_temp.pal_po('PAL-ONE',10);
 perform pg_temp.pal_import('one',1,d,'  pal   supplier ONE ','PAL-ONE',10);
 v:=pg_temp.pal_run();
 perform pg_temp.pal_assert((v->>'linked')::integer>=1,'PAL1 run linked nothing');
 perform pg_temp.pal_assert((select status='received' and version=2 from private.stockflow_purchase_orders where id=a),'PAL1 status/version');
 perform pg_temp.pal_assert((select received_quantity=10 and manual_received_quantity=0 from private.stockflow_purchase_order_lines where po_id=a),'PAL1 received');
 perform pg_temp.pal_assert((select count(*)=1 and bool_and(linked_by='system:po-auto-link' and source_line_id=pg_temp.pal_line('one') and quantity=10)
  from private.stockflow_po_tally_receipt_links where po_id=a),'PAL1 link');
 perform pg_temp.pal_assert((select count(*)=1 from private.stockflow_purchase_order_events where po_id=a and event_type='receive_purchase_order'
  and actor_email='system:po-auto-link' and metadata->>'source'='tally_auto_link'),'PAL1 event');
 perform pg_temp.pal_assert(pg_temp.pal_reason('one') is null and pg_temp.pal_np_row('one') is null,'PAL1 still listed');
 raise notice 'PASS PAL1: single fit links';

 -- PAL2: 4 then 6 of 10 ends Received.
 a:=pg_temp.pal_po('PAL-PART',10);
 perform pg_temp.pal_import('part-1',1,d,'PAL Supplier Part','PAL-PART',4);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert((select status='open' from private.stockflow_purchase_orders where id=a)
  and (select received_quantity=4 from private.stockflow_purchase_order_lines where po_id=a),'PAL2 first part');
 perform pg_temp.pal_import('part-2',1,d,'PAL Supplier Part','PAL-PART',6);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert((select status='received' and version=3 from private.stockflow_purchase_orders where id=a)
  and (select received_quantity=10 and manual_received_quantity=0 from private.stockflow_purchase_order_lines where po_id=a),'PAL2 completion');
 raise notice 'PASS PAL2: part supplies end Received';

 -- PAL3: 12 against 10 links 10 and leaves 2 with the over-supply reason, also after re-runs.
 a:=pg_temp.pal_po('PAL-OVER',10);
 perform pg_temp.pal_import('over',1,d,'PAL Supplier Over','PAL-OVER',12);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=10 and (select status='received' from private.stockflow_purchase_orders where id=a),'PAL3 link 10');
 perform pg_temp.pal_assert(pg_temp.pal_reason('over')='More than ordered on '||(select po_number from private.stockflow_purchase_orders where id=a),'PAL3 reason: '||coalesce(pg_temp.pal_reason('over'),'none'));
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_reason('over') like 'More than ordered on PO/%' and pg_temp.pal_active(a)=10,'PAL3 reason after re-run');
 v:=pg_temp.pal_np_row('over');
 perform pg_temp.pal_assert((v->>'unlinkedQuantity')::numeric=2 and (v->>'linkedQuantity')::numeric=10 and v->>'reason' like 'More than ordered on PO/%','PAL3 NP row: '||coalesce(v::text,'missing'));
 raise notice 'PASS PAL3: over-supply links ordered quantity only';

 -- PAL4: wrong supplier, item not on PO, different unit.
 a:=pg_temp.pal_po('PAL-WRONG',5);
 perform pg_temp.pal_import('wrong',1,d,'PAL Someone Else','PAL-WRONG',5);
 perform pg_temp.pal_import('not-on',1,d,'PAL Supplier W','PAL-NOT-ON-PO',5);
 perform pg_temp.pal_import('unit',1,d,'PAL Supplier W','PAL-WRONG',5,'Box');
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0,'PAL4 linked something');
 perform pg_temp.pal_assert(pg_temp.pal_reason('wrong')='No open PO to this supplier','PAL4 wrong supplier reason');
 perform pg_temp.pal_assert(pg_temp.pal_reason('not-on')='Item not on an open PO to this supplier','PAL4 item reason');
 perform pg_temp.pal_assert(pg_temp.pal_reason('unit')='Different unit','PAL4 unit reason');
 perform pg_temp.pal_assert(pg_temp.pal_np_row('wrong')->>'reason'='No open PO to this supplier','PAL4 NP reason');
 raise notice 'PASS PAL4: wrong supplier, item and unit not linked';

 -- PAL5: two open POs to the same supplier for the same item are ambiguous.
 a:=pg_temp.pal_po('PAL-AMB',5); b:=pg_temp.pal_po('PAL-AMB',5);
 perform pg_temp.pal_import('amb',1,d,'PAL Supplier A','PAL-AMB',3);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0 and pg_temp.pal_active(b)=0,'PAL5 ambiguous linked');
 perform pg_temp.pal_assert(pg_temp.pal_reason('amb')='Several open POs fit: '||(select string_agg(po_number,', ' order by po_number)
  from private.stockflow_purchase_orders where id in (a,b)),'PAL5 reason: '||coalesce(pg_temp.pal_reason('amb'),'none'));
 raise notice 'PASS PAL5: ambiguous POs not linked';

 -- PAL6: no nativePartyName (older import).
 a:=pg_temp.pal_po('PAL-NOPARTY',5);
 perform pg_temp.pal_import('noparty',1,d,null,'PAL-NOPARTY',5);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0 and pg_temp.pal_reason('noparty')='Supplier not known (older Tally import)','PAL6');
 raise notice 'PASS PAL6: unknown supplier not linked';

 -- PAL7: PO created after the voucher date.
 a:=pg_temp.pal_po('PAL-LATE',5);
 perform pg_temp.pal_import('late',1,d-1,'PAL Supplier L','PAL-LATE',5);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0 and pg_temp.pal_reason('late')='No open PO to this supplier','PAL7');
 raise notice 'PASS PAL7: newer PO not linked';

 -- PAL8: a re-run adds nothing (links, reversals, events, versions, received).
 select jsonb_build_object('links',(select count(*) from private.stockflow_po_tally_receipt_links),
  'reversals',(select count(*) from private.stockflow_po_tally_receipt_reversals),
  'events',(select count(*) from private.stockflow_purchase_order_events),
  'po',(select jsonb_agg(jsonb_build_array(id,version,status) order by id) from private.stockflow_purchase_orders),
  'lines',(select jsonb_agg(jsonb_build_array(po_id,tally_item_key,received_quantity,manual_received_quantity) order by po_id,tally_item_key) from private.stockflow_purchase_order_lines),
  'reasons',(select jsonb_agg(jsonb_build_array(source_line_id,reason) order by source_line_id) from private.stockflow_po_auto_link_problems)) into v_before;
 v:=pg_temp.pal_run();
 perform pg_temp.pal_assert((v->>'linked')::integer=0 and (v->>'reversed')::integer=0,'PAL8 run result '||v::text);
 perform pg_temp.pal_assert(v_before=jsonb_build_object('links',(select count(*) from private.stockflow_po_tally_receipt_links),
  'reversals',(select count(*) from private.stockflow_po_tally_receipt_reversals),
  'events',(select count(*) from private.stockflow_purchase_order_events),
  'po',(select jsonb_agg(jsonb_build_array(id,version,status) order by id) from private.stockflow_purchase_orders),
  'lines',(select jsonb_agg(jsonb_build_array(po_id,tally_item_key,received_quantity,manual_received_quantity) order by po_id,tally_item_key) from private.stockflow_purchase_order_lines),
  'reasons',(select jsonb_agg(jsonb_build_array(source_line_id,reason) order by source_line_id) from private.stockflow_po_auto_link_problems)),'PAL8 re-run changed state');
 perform pg_temp.pal_assert((select last_run_at is not null and linked=0 and error is null from private.stockflow_po_auto_link_state),'PAL8 state row');
 raise notice 'PASS PAL8: re-run adds nothing';

 -- PAL9: a Tally alteration reverses and relinks.
 a:=pg_temp.pal_po('PAL-ALT',10);
 perform pg_temp.pal_import('alt',1,d,'PAL Supplier Alt','PAL-ALT',3);
 perform pg_temp.pal_run();
 c:=pg_temp.pal_line('alt');
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=3,'PAL9 first link');
 perform pg_temp.pal_import('alt',2,d,'PAL Supplier Alt','PAL-ALT',5);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert((select count(*)=1 from private.stockflow_po_tally_receipt_reversals r join private.stockflow_po_tally_receipt_links l on l.id=r.link_id
  where l.source_line_id=c and r.reason='Tally altered' and r.reversed_by='system:po-auto-link'),'PAL9 reversal');
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=5 and (select bool_and(source_line_id=pg_temp.pal_line('alt')) from private.stockflow_po_tally_receipt_links l
  where l.po_id=a and not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)),'PAL9 relink');
 perform pg_temp.pal_assert((select received_quantity=5 and manual_received_quantity=0 from private.stockflow_purchase_order_lines where po_id=a)
  and (select status='open' and version=4 from private.stockflow_purchase_orders where id=a),'PAL9 totals/version');
 perform pg_temp.pal_assert((select count(*) filter(where metadata->>'source'='tally_reversal')=1 and count(*) filter(where metadata->>'source'='tally_auto_link')=2
  from private.stockflow_purchase_order_events where po_id=a and event_type='receive_purchase_order'),'PAL9 events');
 raise notice 'PASS PAL9: alteration reverses and relinks';

 -- PAL10: a cancellation reverses and reopens the PO.
 a:=pg_temp.pal_po('PAL-CAN',4);
 perform pg_temp.pal_import('can',1,d,'PAL Supplier C','PAL-CAN',4);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert((select status='received' from private.stockflow_purchase_orders where id=a),'PAL10 first link');
 perform pg_temp.pal_import('can',2,d,'PAL Supplier C','PAL-CAN',4,'Nos',true);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0 and (select status='open' and version=3 from private.stockflow_purchase_orders where id=a)
  and (select received_quantity=0 from private.stockflow_purchase_order_lines where po_id=a),'PAL10 reopen');
 perform pg_temp.pal_assert((select r.reason='Tally cancelled' from private.stockflow_po_tally_receipt_reversals r
  join private.stockflow_po_tally_receipt_links l on l.id=r.link_id where l.po_id=a),'PAL10 reason');
 raise notice 'PASS PAL10: cancellation reverses and reopens';

 -- PAL11: manual receipt below the linked quantity is refused; above it keeps manual separate.
 a:=pg_temp.pal_po('PAL-MAN',10);
 perform pg_temp.pal_import('man',1,d,'PAL Supplier M','PAL-MAN',6);
 perform pg_temp.pal_run();
 begin perform pg_temp.pal_receive(a,'PAL-MAN',4);
 exception when others then get stacked diagnostics v_code=returned_sqlstate,v_message=message_text; end;
 perform pg_temp.pal_assert(v_code='22023' and v_message='Less than already linked from Tally','PAL11 expected 22023, got '||coalesce(v_code,'success')||' '||coalesce(v_message,''));
 perform pg_temp.pal_receive(a,'PAL-MAN',8);
 perform pg_temp.pal_assert((select received_quantity=8 and manual_received_quantity=2 from private.stockflow_purchase_order_lines where po_id=a),'PAL11 manual split');
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert((select received_quantity=8 and manual_received_quantity=2 from private.stockflow_purchase_order_lines where po_id=a),'PAL11 job changed manual');
 raise notice 'PASS PAL11: manual receipt below linked refused';

 -- PAL12: a reversed, unmatched line is listed again in NP and offered to a person.
 a:=pg_temp.pal_po('PAL-REV',10);
 perform pg_temp.pal_import('rev',1,d,'PAL Supplier R','PAL-REV',5);
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=5 and pg_temp.pal_np_row('rev') is null,'PAL12 first link');
 perform pg_temp.pal_import('rev',2,d,'PAL Other Party','PAL-REV',5);
 perform pg_temp.pal_run();
 v:=pg_temp.pal_np_row('rev');
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=0 and (v->>'unlinkedQuantity')::numeric=5 and (v->>'linkedQuantity')::numeric=0
  and v->>'reason'='No open PO to this supplier','PAL12 NP row: '||coalesce(v::text,'missing'));
 delete from private.stockflow_request_log where actor_email='pal-admin@test.local';
 v:=public.stockflow_po_receipt_gateway('pal-test-key','pal-admin@test.local','get_tally_receipts',jsonb_build_object('id',a));
 perform pg_temp.pal_assert(v->'lines'->0->'candidates' @> '[{"sourceId":"rev","selectable":true}]','PAL12 candidates: '||v::text);
 -- A person links it through Mark received; the next run clears its problem row.
 delete from private.stockflow_request_log where actor_email='pal-admin@test.local';
 v:=public.stockflow_po_receipt_gateway('pal-test-key','pal-admin@test.local','receive_from_tally',jsonb_build_object('id',a,
  'expectedVersion',(select version from private.stockflow_purchase_orders where id=a),'idempotencyKey',gen_random_uuid(),
  'links',jsonb_build_array(jsonb_build_object('itemKey','PAL-REV','sourceId','rev','lineKey','1'))));
 perform pg_temp.pal_assert(pg_temp.pal_active(a)=5 and pg_temp.pal_reason('rev') is not null,'PAL12 person link');
 perform pg_temp.pal_run();
 perform pg_temp.pal_assert(pg_temp.pal_reason('rev') is null and pg_temp.pal_np_row('rev') is null
  and (select received_quantity=5 from private.stockflow_purchase_order_lines where po_id=a),'PAL12 problem row kept after person link');
 raise notice 'PASS PAL12: reversed line listed and offered again';

 -- PAL13: invariants over every PO: received = manual + active links; links never exceed a Tally line.
 perform pg_temp.pal_assert(not exists(select 1 from private.stockflow_purchase_order_lines pol
  where pol.received_quantity<>pol.manual_received_quantity+coalesce((select sum(l.quantity) from private.stockflow_po_tally_receipt_links l
   where l.po_id=pol.po_id and l.tally_item_key=pol.tally_item_key
    and not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)),0)),'PAL13 received invariant');
 perform pg_temp.pal_assert(not exists(select 1 from private.stockflow_po_tally_receipt_links l
  join private.stockflow_economic_source_lines pl on pl.id=l.source_line_id
  where not exists(select 1 from private.stockflow_po_tally_receipt_reversals r where r.link_id=l.id)
  group by pl.id,pl.quantity having sum(l.quantity)>pl.quantity),'PAL13 over-linked Tally line');
 -- Reversals are append-only and private.
 begin update private.stockflow_po_tally_receipt_reversals set reason='Tally altered';
 exception when others then get stacked diagnostics v_code=returned_sqlstate; end;
 perform pg_temp.pal_assert(v_code='55000','PAL13 reversal immutable trigger');
 v_code:=null;
 begin delete from private.stockflow_po_tally_receipt_reversals;
 exception when others then get stacked diagnostics v_code=returned_sqlstate; end;
 perform pg_temp.pal_assert(v_code='42501','PAL13 reversal no_delete trigger');
 perform pg_temp.pal_assert(not has_table_privilege('authenticated','private.stockflow_po_auto_link_problems','select')
  and not has_table_privilege('authenticated','private.stockflow_po_tally_receipt_reversals','select')
  and not has_function_privilege('authenticated','private.stockflow_po_auto_link(integer)','execute'),'PAL13 private access');
 raise notice 'PASS PAL13: invariants and private append-only reversals';
end $tests$;
rollback;
