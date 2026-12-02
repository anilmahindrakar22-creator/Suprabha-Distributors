begin;

alter table private.stockflow_company_letterhead
  add column dl_number text not null default '' check (char_length(dl_number) <= 120),
  add column email text not null default '' check (email = '' or (char_length(email) <= 120 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

create function public.stockflow_letterhead_ids_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,private,extensions as $$
declare
  v_actor text:=lower(btrim(coalesce(p_actor_email,''))); v_hash text; v_roles text[];
  v_key text; v_expected numeric; v_dl_number text; v_email text; v_before jsonb; v_result jsonb;
  v_row private.stockflow_company_letterhead%rowtype;
begin
  select secret_sha256 into v_hash from private.stockflow_gateway_config where name='orders';
  if v_hash is null or encode(extensions.digest(coalesce(p_gateway_key,''),'sha256'),'hex')<>v_hash then
    raise exception 'Unauthorized gateway' using errcode='42501'; end if;
  select roles into v_roles from public.stockflow_members where email=v_actor and status='active';
  if not private.stockflow_valid_roles(v_roles) or not coalesce(v_roles && array['administrator','management','operations'],false) then
    raise exception 'Role cannot manage purchase orders' using errcode='42501'; end if;
  if p_action is null or p_action not in ('get_letterhead_ids','set_letterhead_ids') then
    raise exception 'Invalid letterhead action' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('stockflow_purchase_actor:'||v_actor,0));
  if (select count(*) from private.stockflow_request_log where actor_email=v_actor and created_at>=now()-interval '1 minute')>=30 then
    raise exception 'Too many order requests' using errcode='54000'; end if;
  insert into private.stockflow_request_log(actor_email,action) values(v_actor,p_action);

  if p_action='get_letterhead_ids' then
    if p_payload is distinct from '{}'::jsonb then
      raise exception 'Invalid letterhead' using errcode='22023'; end if;
  else
    if not ('administrator'=any(v_roles)) then
      raise exception 'Only an administrator can change the letterhead' using errcode='42501'; end if;
    if jsonb_typeof(p_payload) is distinct from 'object' then
      raise exception 'Invalid letterhead' using errcode='22023'; end if;
    if not (p_payload ?& array['idempotencyKey','expectedVersion','dlNumber','email']) or
      p_payload-array['idempotencyKey','expectedVersion','dlNumber','email']<>'{}'::jsonb or
      jsonb_typeof(p_payload->'idempotencyKey') is distinct from 'string' or
      jsonb_typeof(p_payload->'expectedVersion') is distinct from 'number' or
      jsonb_typeof(p_payload->'dlNumber') is distinct from 'string' or
      jsonb_typeof(p_payload->'email') is distinct from 'string' then
      raise exception 'Invalid letterhead' using errcode='22023'; end if;
    v_key:=p_payload->>'idempotencyKey';
    v_expected:=(p_payload->>'expectedVersion')::numeric;
    v_dl_number:=btrim(p_payload->>'dlNumber');
    v_email:=lower(btrim(p_payload->>'email'));
    if v_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or
      v_expected<>trunc(v_expected) or v_expected not between 1 and 2147483647 or
      char_length(v_dl_number)>120 or
      (v_email<>'' and (char_length(v_email)>120 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')) then
      raise exception 'Invalid letterhead' using errcode='22023'; end if;
    v_result:=private.begin_stockflow_command(v_actor,p_action,v_key,p_payload);
    if v_result is not null then return v_result; end if;
  end if;
  select * into v_row from private.stockflow_company_letterhead where id=1 for update;
  if p_action='set_letterhead_ids' and v_row.version<>v_expected then
    raise exception 'Letterhead changed; reload' using errcode='PT409'; end if;
  v_result:=jsonb_build_object('dlNumber',v_row.dl_number,'email',v_row.email,
    'version',v_row.version,'updatedAt',to_jsonb(v_row.updated_at)#>>'{}');
  if p_action='get_letterhead_ids' then return v_result; end if;
  v_before:=v_result;
  update private.stockflow_company_letterhead set dl_number=v_dl_number,email=v_email,
    version=version+1,updated_by_email=v_actor,updated_at=now()
    where id=1 returning * into v_row;
  v_result:=jsonb_build_object('dlNumber',v_row.dl_number,'email',v_row.email,
    'version',v_row.version,'updatedAt',to_jsonb(v_row.updated_at)#>>'{}');
  insert into private.stockflow_letterhead_events(version,actor_email,before,after) values(v_row.version,v_actor,v_before,v_result);
  perform private.finish_stockflow_command(v_actor,p_action,v_key,p_payload,null,v_result);
  return v_result;
exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Invalid letterhead' using errcode='22023';
end $$;
revoke all on function public.stockflow_letterhead_ids_gateway(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stockflow_letterhead_ids_gateway(text,text,text,jsonb) to service_role;
commit;
notify pgrst, 'reload schema';
