begin;
-- Accounts "This week" (owner, 11 Dec 2026; January release).
-- One read-only gateway: labs whose next visit (from the latest logged visit) is due within 7 days or overdue.
-- Additive only. The existing index stockflow_customer_visits_customer_idx
-- (customer_id, visited_on desc, created_at desc, id desc) already serves the latest-visit lookup.

create function public.stockflow_week_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,private,extensions as $$
declare
  v_actor text:=lower(btrim(coalesce(p_actor_email,'')));
  v_roles text[]; v_hash text; v_all boolean;
  v_today date:=(now() at time zone 'Asia/Kolkata')::date;
  v_result jsonb;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name='orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>v_hash then
    raise exception 'Unauthorized gateway' using errcode='42501';
  end if;
  v_roles:=private.stockflow_active_member_roles(v_actor);
  v_all:=coalesce(v_roles&&array['administrator','management'],false);
  if not v_all and not coalesce('sales'=any(v_roles),false) then
    raise exception 'Week visits access required' using errcode='42501';
  end if;
  if p_action is null or p_action<>'get_week_visits' then
    raise exception 'Unsupported week action' using errcode='22023';
  end if;
  if p_payload is null or p_payload<>'{}'::jsonb then
    raise exception 'Invalid week payload' using errcode='22023';
  end if;

  with latest as materialized (
    select c.id customer_id,c.name customer_name,coalesce(loc.town,c.city) town,
      lv.next_visit_on,lv.visited_on,lv.visited_by
    from private.stockflow_customers c
    cross join lateral (
      select v.next_visit_on,v.visited_on,v.visited_by
      from private.stockflow_customer_visits v
      where v.customer_id=c.id
      order by v.visited_on desc,v.created_at desc,v.id desc
      limit 1
    ) lv
    left join private.stockflow_customer_locations loc on loc.customer_id=c.id
    where c.active
      and lv.next_visit_on is not null
      and lv.next_visit_on<=v_today+7
      and (v_all
        or lower(lv.visited_by)=v_actor
        or exists(select 1 from private.stockflow_customer_assignments a
          where a.customer_id=c.id and a.effective_to is null and lower(a.owner_email)=v_actor))
  ), page as (
    select * from latest order by next_visit_on,customer_name,customer_id limit 50
  )
  select jsonb_build_object(
    'today',v_today,
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'customerId',p.customer_id,'customerName',p.customer_name,'town',p.town,
      'nextVisitOn',p.next_visit_on,'lastVisitOn',p.visited_on,'visitedBy',p.visited_by)
      order by p.next_visit_on,p.customer_name,p.customer_id) from page p),'[]'::jsonb),
    'total',(select count(*) from latest))
  into v_result;
  return v_result;
end $$;

revoke all on function public.stockflow_week_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stockflow_week_gateway(text,text,text,jsonb) to service_role;

commit;
notify pgrst,'reload schema';
