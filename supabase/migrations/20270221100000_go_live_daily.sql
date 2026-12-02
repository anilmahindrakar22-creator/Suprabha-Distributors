begin;

create function private.stockflow_go_live_daily_read(p_now timestamptz default now()) returns jsonb
language sql stable security definer
set search_path=pg_catalog,private,public set statement_timeout to '5s' as $$
with bounds as (
 select (p_now at time zone 'Asia/Kolkata')::date as today
), days as (
 select today-n as day from bounds cross join generate_series(0,13) n
), people as (
 select m.email,
 (select count(*) from private.stockflow_command_results c,bounds b where c.actor_email=m.email and c.completed_at>=b.today::timestamp at time zone 'Asia/Kolkata' and c.completed_at<(b.today+1)::timestamp at time zone 'Asia/Kolkata') as actions,
 (select count(*) from private.stockflow_customer_visits v,bounds b where v.visited_by=m.email and v.visited_on=b.today) as visits
 from public.stockflow_members m where m.status='active'
 order by actions desc,m.email limit 50
)
select jsonb_build_object(
 'days',(select jsonb_agg(jsonb_build_object(
 'day',d.day,
 'activePeople',(select count(distinct actor_email) from private.stockflow_command_results c where c.completed_at>=d.day::timestamp at time zone 'Asia/Kolkata' and c.completed_at<(d.day+1)::timestamp at time zone 'Asia/Kolkata'),
 'ordersEntered',(select count(*) from private.stockflow_orders o where o.archived_at is null and o.created_at>=d.day::timestamp at time zone 'Asia/Kolkata' and o.created_at<(d.day+1)::timestamp at time zone 'Asia/Kolkata'),
 'ordersLinkedToTally',(select count(*) from private.stockflow_orders o where o.archived_at is null and o.created_at>=d.day::timestamp at time zone 'Asia/Kolkata' and o.created_at<(d.day+1)::timestamp at time zone 'Asia/Kolkata' and exists(select 1 from private.stockflow_order_tally_invoices i where i.order_id=o.id)),
 'visitsLogged',(select count(*) from private.stockflow_customer_visits v where v.visited_on=d.day)
 ) order by d.day desc) from days d),
 'people',coalesce((select jsonb_agg(jsonb_build_object('email',email,'actionsToday',actions,'visitsToday',visits) order by actions desc,email) from people),'[]'::jsonb),
 'labsSized',jsonb_build_object(
 'total',(select count(distinct customer_id) from private.stockflow_lab_size_reports),
 'thisWeek',(select count(distinct customer_id) from private.stockflow_lab_size_reports where reported_at>=date_trunc('week',p_now at time zone 'Asia/Kolkata')::timestamp at time zone 'Asia/Kolkata')),
 'generatedAt',p_now)
$$;
revoke all on function private.stockflow_go_live_daily_read(timestamptz) from public,anon,authenticated,service_role;

create function public.stockflow_go_live_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,private,extensions set statement_timeout='20s' as $$
declare hash text; roles text[];
begin
 select secret_sha256 into hash from private.stockflow_gateway_config where name='orders';
 if hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>hash then
  raise exception 'Unauthorized gateway' using errcode='42501';
 end if;
 roles:=private.stockflow_active_member_roles(lower(btrim(coalesce(p_actor_email,''))));
 if not coalesce(roles&&array['administrator','management'],false) then
  raise exception 'Go-live view is restricted' using errcode='42501';
 end if;
 if p_action is distinct from 'get_go_live_daily' or p_payload is distinct from '{}'::jsonb then
  raise exception 'Invalid go-live request' using errcode='22023';
 end if;
 return private.stockflow_go_live_daily_read();
end $$;
revoke all on function public.stockflow_go_live_gateway(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stockflow_go_live_gateway(text,text,text,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
