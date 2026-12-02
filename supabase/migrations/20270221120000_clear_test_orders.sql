begin;

create function private.stockflow_clear_test_orders(p_order_ids uuid[], p_approval text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, private set statement_timeout = '30s' as $$
declare v_run uuid; v_marker text; v_count integer;
begin
 if p_approval is null or length(btrim(p_approval)) not between 10 and 200
  or p_order_ids is null or cardinality(p_order_ids)=0 or cardinality(p_order_ids)>500
  or exists(select 1 from unnest(p_order_ids) x where x is null)
  or cardinality(p_order_ids)<>(select count(distinct x) from unnest(p_order_ids) x) then
  raise exception 'Invalid clearing request' using errcode='22023';
 end if;
 perform 1 from private.stockflow_orders where id = any(p_order_ids) order by id for update;
 if (select count(*) from private.stockflow_orders where id=any(p_order_ids) and archived_at is null)<>cardinality(p_order_ids) then
  raise exception 'Order is missing or already archived' using errcode='P0002';
 end if;
 v_run := gen_random_uuid();
 v_marker := 'test-order clearing (' || btrim(p_approval) || ')';
 update private.stockflow_orders
    set archived_at = now(),
        updated_at = now(),
        updated_by_email = v_marker
  where id = any(p_order_ids)
    and archived_at is null;
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_order_ids) then
  raise exception 'Clearing count mismatch' using errcode='P0001';
 end if;
 insert into private.stockflow_order_events(order_id,event_type,from_status,to_status,reason,actor_email,actor_role,metadata,created_at)
 select id,'archived_test_order',status,status,'Test order cleared at go-live','test-order-clearing','system',
  jsonb_build_object('runId',v_run,'approval',btrim(p_approval)),now()
 from private.stockflow_orders where id=any(p_order_ids);
 return jsonb_build_object('runId',v_run,'archived',v_count,'approval',btrim(p_approval));
end $$;
revoke all on function private.stockflow_clear_test_orders(uuid[],text) from public, anon, authenticated, service_role;
comment on function private.stockflow_clear_test_orders(uuid[],text) is 'Owner-approved go-live clearing: archives exactly the listed test orders with one audit event each. Never called by the app.';

create function private.stockflow_restore_test_orders(p_run_id uuid) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, private set statement_timeout = '30s' as $$
declare v_ids uuid[]; v_count integer;
begin
 select array_agg(distinct order_id) into v_ids from private.stockflow_order_events
 where event_type='archived_test_order' and metadata->>'runId'=p_run_id::text;
 if coalesce(cardinality(v_ids),0)=0 then
  raise exception 'Unknown clearing run' using errcode='P0002';
 end if;
 perform 1 from private.stockflow_orders where id=any(v_ids) order by id for update;
 with restored as (
  update private.stockflow_orders
     set archived_at = null,
         updated_at = now(),
         updated_by_email = 'test-order clearing undo'
   where id = any(v_ids)
     and archived_at is not null
     and updated_by_email like 'test-order clearing (%'
  returning id,status
 )
 insert into private.stockflow_order_events(order_id,event_type,from_status,to_status,reason,actor_email,actor_role,metadata,created_at)
 select id,'restored_test_order',status,status,'Test-order clearing undone','test-order-clearing','system',
  jsonb_build_object('runId',p_run_id),now() from restored;
 get diagnostics v_count=row_count;
 return jsonb_build_object('runId',p_run_id,'restored',v_count);
end $$;
revoke all on function private.stockflow_restore_test_orders(uuid) from public, anon, authenticated, service_role;
comment on function private.stockflow_restore_test_orders(uuid) is 'Undoes a test-order clearing run for orders still marked as cleared. Never called by the app.';

create function private.stockflow_clear_test_purchase_orders(p_po_ids uuid[], p_approval text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, private set statement_timeout = '30s' as $$
declare v_run uuid; v_count integer;
begin
 if p_approval is null or length(btrim(p_approval)) not between 10 and 200
  or p_po_ids is null or cardinality(p_po_ids)=0 or cardinality(p_po_ids)>500
  or exists(select 1 from unnest(p_po_ids) x where x is null)
  or cardinality(p_po_ids)<>(select count(distinct x) from unnest(p_po_ids) x) then
  raise exception 'Invalid clearing request' using errcode='22023';
 end if;
 perform 1 from private.stockflow_purchase_orders where id = any(p_po_ids) order by id for update;
 if (select count(*) from private.stockflow_purchase_orders where id=any(p_po_ids) and status in ('open','received'))<>cardinality(p_po_ids) then
  raise exception 'Purchase order is missing or already cancelled' using errcode='P0002';
 end if;
 v_run := gen_random_uuid();
 insert into private.stockflow_purchase_order_events(po_id,event_type,actor_email,metadata)
 select id,'cancel_purchase_order','test-order-clearing',
  jsonb_build_object('runId',v_run,'approval',btrim(p_approval),'previousStatus',status,'testClearing',true)
 from private.stockflow_purchase_orders where id=any(p_po_ids);
 update private.stockflow_purchase_orders
    set status = 'cancelled',
        cancelled_reason = 'Test PO, cleared at go-live (' || btrim(p_approval) || ')',
        version = version + 1,
        updated_at = now()
  where id = any(p_po_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_po_ids) then
  raise exception 'Clearing count mismatch' using errcode='P0001';
 end if;
 return jsonb_build_object('runId',v_run,'cancelled',v_count,'approval',btrim(p_approval));
end $$;
revoke all on function private.stockflow_clear_test_purchase_orders(uuid[],text) from public, anon, authenticated, service_role;
comment on function private.stockflow_clear_test_purchase_orders(uuid[],text) is 'Owner-approved go-live clearing of test purchase orders (open or received). Never called by the app.';

notify pgrst, 'reload schema';
commit;
