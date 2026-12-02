begin;
update private.stockflow_gateway_config set secret_sha256=encode(extensions.digest('amm-test-key','sha256'),'hex') where name='orders';
insert into public.stockflow_members(email,role,roles,status) values
 ('ops@amm.test','operations',array['operations'],'active'),
 ('management@amm.test','management',array['management'],'active'),
 ('admin@amm.test','administrator',array['administrator'],'active'),
 ('sales@amm.test','sales',array['sales'],'active'),
 ('pair@amm.test','operations',array['operations','sales'],'active');
insert into private.stockflow_customers(id,name,tally_key,created_by_email)
 values('a02e0000-0000-4000-8000-000000000001','AMM customer','AMM-CUSTOMER','admin@amm.test');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by)
 values('AMM','AMM-CUSTOMER','a02e0000-0000-4000-8000-000000000001','admin@amm.test');
-- The production completeness seam is still false. Enable only this company
-- inside the rolled-back fixture; its complete empty window has monthlyPaise=0.
create or replace function private.stockflow_sales_window_complete(p_company text,p_from date,p_to date)
returns boolean language sql stable as $$ select p_company='AMM' $$;

do $tests$
declare m jsonb; o jsonb; r jsonb; actor text; c record;
  old_state text; old_message text; new_state text; new_message text;
begin
  m:=public.stockflow_accounts_gateway('amm-test-key','management@amm.test','get_accounts','{"search":"AMM customer"}');
  o:=public.stockflow_accounts_gateway('amm-test-key','ops@amm.test','get_accounts','{"search":"AMM customer"}');
  if jsonb_array_length(m->'accounts')<>1
    or o->'page'->'total' is distinct from m->'page'->'total'
    or jsonb_array_length(o->'accounts') is distinct from jsonb_array_length(m->'accounts')
    or (select jsonb_agg(a->'id' order by a->>'id') from jsonb_array_elements(o->'accounts') a)
       is distinct from (select jsonb_agg(a->'id' order by a->>'id') from jsonb_array_elements(m->'accounts') a)
    or exists(select 1 from jsonb_array_elements(o->'accounts') a
      where a->'class'->'monthlyPaise' is distinct from 'null'::jsonb)
    or o->'classPolicy' is distinct from 'null'::jsonb
    or (select jsonb_agg(jsonb_build_array(a->'id',a->'class'->'state') order by a->>'id') from jsonb_array_elements(o->'accounts') a)
       is distinct from (select jsonb_agg(jsonb_build_array(a->'id',a->'class'->'state') order by a->>'id') from jsonb_array_elements(m->'accounts') a) then
    raise exception 'M1 Operations masking or account parity failed';
  end if;
  raise notice 'PASS M1';

  foreach actor in array array['management@amm.test','admin@amm.test','sales@amm.test','pair@amm.test'] loop
    r:=public.stockflow_accounts_gateway('amm-test-key',actor,'get_accounts','{"search":"AMM customer"}');
    if jsonb_array_length(r->'accounts')<>1 or r#>>'{accounts,0,class,monthlyPaise}' is null
      or jsonb_typeof(r->'classPolicy') is distinct from 'object'
      or r#>>'{classPolicy,aMinPaise}' is null or r#>>'{classPolicy,bMinPaise}' is null then
      raise exception 'M2 Missing money for %',actor;
    end if;
  end loop;
  raise notice 'PASS M2';

  for c in select * from (values ('wrong','{}'::jsonb,'42501'),('amm-test-key','[]'::jsonb,'22023')) x(key,payload,expected) loop
    old_state:=null; old_message:=null; new_state:=null; new_message:=null;
    begin
      perform public.stockflow_accounts_gateway_before_money_mask(c.key,'ops@amm.test','get_accounts',c.payload);
    exception when others then old_state:=sqlstate; old_message:=sqlerrm; end;
    begin
      perform public.stockflow_accounts_gateway(c.key,'ops@amm.test','get_accounts',c.payload);
    exception when others then new_state:=sqlstate; new_message:=sqlerrm; end;
    if old_state is distinct from c.expected or new_state is distinct from old_state
      or new_message is distinct from old_message then
      raise exception 'M3 Error changed: % / %, % / %',old_state,old_message,new_state,new_message;
    end if;
  end loop;
  raise notice 'PASS M3';

  if private.stockflow_mask_account_money('{"a":[{"class":{"state":"A","monthlyPaise":"5"}}],"classPolicy":{"aMinPaise":"1"}}')
    is distinct from '{"a":[{"class":{"state":"A","monthlyPaise":null}}],"classPolicy":null}'::jsonb
    or private.stockflow_mask_account_money('{"nested":[{"classPolicy":{}},{"class":{"monthlyPaise":5,"nested":{"classPolicy":{}}}},[],5,null]}')
    is distinct from '{"nested":[{"classPolicy":null},{"class":{"monthlyPaise":null,"nested":{"classPolicy":null}}},[],5,null]}'::jsonb then
    raise exception 'M4 Recursive money mask failed';
  end if;
  raise notice 'PASS M4';
  raise notice 'PASS accounts money mask';
end $tests$;
rollback;
