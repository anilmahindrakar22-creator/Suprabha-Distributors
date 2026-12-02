begin;

create function private.stockflow_mask_account_money(p jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; k text; v jsonb;
begin
  if jsonb_typeof(p)='object' then
    r:='{}'::jsonb;
    for k,v in select e.key,e.value from jsonb_each(p) e loop
      if k='classPolicy' then
        v:='null'::jsonb;
      else
        v:=private.stockflow_mask_account_money(v);
        if k='class' and jsonb_typeof(v)='object' and v ? 'monthlyPaise' then
          v:=jsonb_set(v,'{monthlyPaise}','null'::jsonb);
        end if;
      end if;
      r:=r||jsonb_build_object(k,v);
    end loop;
    return r;
  elsif jsonb_typeof(p)='array' then
    select coalesce(jsonb_agg(private.stockflow_mask_account_money(e.value) order by e.ordinality),'[]'::jsonb)
      into r from jsonb_array_elements(p) with ordinality e;
    return r;
  end if;
  return p;
end $$;
revoke all on function private.stockflow_mask_account_money(jsonb) from public,anon,authenticated,service_role;

alter function public.stockflow_accounts_gateway(text,text,text,jsonb)
  rename to stockflow_accounts_gateway_before_money_mask;

-- Attributes retained by the contact_decision_roles patch from customer_accounts:
-- jsonb, this search_path, and no function-level statement_timeout.
create function public.stockflow_accounts_gateway(p_gateway_key text,p_actor_email text,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,private,extensions as $$
declare r jsonb;
begin
  r:=public.stockflow_accounts_gateway_before_money_mask(p_gateway_key,p_actor_email,p_action,p_payload);
  if coalesce(private.stockflow_active_member_roles(lower(btrim(coalesce(p_actor_email,'')))) && array['administrator','management','sales'], false) then
    return r;
  end if;
  return private.stockflow_mask_account_money(r);
end $$;

revoke all on function public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.stockflow_accounts_gateway(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.stockflow_accounts_gateway(text,text,text,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
