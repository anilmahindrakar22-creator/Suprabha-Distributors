begin;

-- Same global latest month and best identity rank as customer_tier_gateway.
-- That gateway intentionally omits untiered/unmatched orders; keep its contract.
create function private.stockflow_customer_tier(customer uuid)
returns text language sql stable
set search_path=pg_catalog,private as $$
 select (array['diamond','platinum','gold','silver','untiered'])[
  min(case s.tier when 'diamond' then 1 when 'platinum' then 2
   when 'gold' then 3 when 'silver' then 4 when 'untiered' then 5 end)]
 from private.stockflow_economic_customer_identities i
 join private.stockflow_lab_tier_snapshots s
  on s.company_id=i.company_id and s.customer_source_id=i.source_id
 where i.customer_id=customer
  and s.month=(select max(month) from private.stockflow_lab_tier_snapshots)
$$;
revoke execute on function private.stockflow_customer_tier(uuid) from public,anon,authenticated,service_role;

-- Additive, counted anchors preserve the live functions and their ACLs. Marked
-- additions also allow the rollback test to reconstruct the pre-tier read.
do $patch$
declare f text; patch record; target regprocedure;
begin
 target:='public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb)'::regprocedure;
 f:=replace(pg_get_functiondef(target),chr(13),'');
 for patch in select * from (values
  ($old$  v_class text; v_a_min bigint;$old$,
   $new$  /* account_tiers:start */v_tier text; /* account_tiers:end */v_class text; v_a_min bigint;$new$),
  ($old$    v_class:=p_payload->>'class';$old$,
   $new$    /* account_tiers:start */v_tier:=p_payload->>'tier';
    if p_payload ? 'tier' and (jsonb_typeof(p_payload->'tier') is distinct from 'string'
      or v_tier not in ('diamond','platinum','gold','silver','untiered')) then
      raise exception 'Invalid account tier' using errcode='22023'; end if;
    /* account_tiers:end */v_class:=p_payload->>'class';$new$),
  ($old$      select c.*,case when v_class is not null then private.stockflow_account_class(c.id,v_today) end as account_class$old$,
   $new$      select c.*,/* account_tiers:start */case when v_tier is not null then private.stockflow_customer_tier(c.id) end as account_tier,
        /* account_tiers:end */case when v_class is not null then private.stockflow_account_class(c.id,v_today) end as account_class$new$),
  ($old$      select * from powered where (v_class is null or account_class->>'state'=v_class)$old$,
   $new$      select * from powered where /* account_tiers:start */(v_tier is null or account_tier=v_tier)
        and /* account_tiers:end */(v_class is null or account_class->>'state'=v_class)$new$),
  ($old$        'class',coalesce(s.account_class,private.stockflow_account_class(s.id,v_today)),$old$,
   $new$        /* account_tiers:start */'tier',case when v_tier is null then private.stockflow_customer_tier(s.id) else s.account_tier end,
        /* account_tiers:end */'class',coalesce(s.account_class,private.stockflow_account_class(s.id,v_today)),$new$),
  ($old$    select jsonb_build_object('accounts',coalesce(($old$,
   $new$    select jsonb_build_object(/* account_tiers:start */'tierMonth',(select to_char(max(month),'YYYY-MM-DD') from private.stockflow_lab_tier_snapshots),
      /* account_tiers:end */'accounts',coalesce(($new$)
 ) p(old_text,new_text) loop
  if (length(f)-length(replace(f,patch.old_text,'')))/length(patch.old_text)<>1 then
   raise exception 'Account tiers anchor count != 1 in %: %',target,patch.old_text;
  end if;
  f:=replace(f,patch.old_text,patch.new_text);
 end loop;
 execute f;

 target:='public.stockflow_customer_map_gateway(text,text,text,jsonb)'::regprocedure;
 f:=replace(pg_get_functiondef(target),chr(13),'');
 for patch in select * from (values
  ($old$jsonb_build_object('customerId',id,'name',name,'city',city) order by name,id$old$,
   $new$jsonb_build_object(/* account_tiers:start */'tier',private.stockflow_customer_tier(id),/* account_tiers:end */'customerId',id,'name',name,'city',city) order by name,id$new$),
  ($old$   'page',v_page,'pageSize',20,'total',(select count(*) from unplaced)$old$,
   $new$   /* account_tiers:start */'tierMonth',(select to_char(max(month),'YYYY-MM-DD') from private.stockflow_lab_tier_snapshots),
   /* account_tiers:end */'page',v_page,'pageSize',20,'total',(select count(*) from unplaced)$new$),
  ($old$   'customerId',id,'name',name,'city',city,'tone',tone)$old$,
   $new$   /* account_tiers:start */'tier',private.stockflow_customer_tier(id),/* account_tiers:end */'customerId',id,'name',name,'city',city,'tone',tone)$new$),
  ($old$   'page',v_page,'pageSize',20,'total',(select count(*) from members)$old$,
   $new$   /* account_tiers:start */'tierMonth',(select to_char(max(month),'YYYY-MM-DD') from private.stockflow_lab_tier_snapshots),
   /* account_tiers:end */'page',v_page,'pageSize',20,'total',(select count(*) from members)$new$),
  ($old$  select jsonb_build_object('coverage',jsonb_build_object($old$,
   $new$  select jsonb_build_object(/* account_tiers:start */'tierMonth',(select to_char(max(month),'YYYY-MM-DD') from private.stockflow_lab_tier_snapshots),
   /* account_tiers:end */'coverage',jsonb_build_object($new$),
  ($old$'pins',coalesce((select jsonb_agg(jsonb_build_object('customerId',s.id,$old$,
   $new$'pins',coalesce((select jsonb_agg(jsonb_build_object(/* account_tiers:start */'tier',private.stockflow_customer_tier(s.id),/* account_tiers:end */'customerId',s.id,$new$),
  ($old$ v_result:=jsonb_build_object('customerId',v_customer,'name',v_customer_row.name,'town',v_customer_row.city);$old$,
   $new$ v_result:=jsonb_build_object(/* account_tiers:start */'tier',private.stockflow_customer_tier(v_customer),
  'tierMonth',(select to_char(max(month),'YYYY-MM-DD') from private.stockflow_lab_tier_snapshots),
  /* account_tiers:end */'customerId',v_customer,'name',v_customer_row.name,'town',v_customer_row.city);$new$)
 ) p(old_text,new_text) loop
  if (length(f)-length(replace(f,patch.old_text,'')))/length(patch.old_text)<>1 then
   raise exception 'Account tiers anchor count != 1 in %: %',target,patch.old_text;
  end if;
  f:=replace(f,patch.old_text,patch.new_text);
 end loop;
 execute f;
end $patch$;

-- stockflow_accounts_gateway and stockflow_mask_account_money already pass all
-- non-money keys through, including tier/tierMonth for Operations. No ACL changes
-- or grants are needed on either existing gateway or on the map gateway.
notify pgrst, 'reload schema';
commit;
