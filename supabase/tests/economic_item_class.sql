begin;
-- Item class for the instrument item checklist: instrument, part or reagent.

do $fixtures$
declare v_voucher uuid;
begin
 insert into private.stockflow_economic_item_catalogs(company_id,source_version,observed_at,content)
 values('ic-co','fixture',now(),jsonb_build_object('groups',jsonb_build_array(jsonb_build_object('id','ic-g','name','IC group')),
  'products',jsonb_build_array(
   jsonb_build_object('id','ic-1','name','XN-550 SUPPLY PARTS','unit','nos','groupId','ic-g'),
   jsonb_build_object('id','ic-2','name','Barcode Scanner','unit','nos','groupId','ic-g'),
   jsonb_build_object('id','ic-3','name','PRINTER MODERATE VOLUME','unit','nos','groupId','ic-g'),
   jsonb_build_object('id','ic-4','name','XN Haematology Analyser','unit','nos','groupId','ic-g'),
   jsonb_build_object('id','ic-5','name','Cell Pack','unit','pack','groupId','ic-g'),
   jsonb_build_object('id','ic-6','name','Spare Tubing Kit','unit','pack','groupId','ic-g'),
   jsonb_build_object('id','ic-7','name','Monitor Arm','unit','nos','groupId','ic-g'),
   jsonb_build_object('id','ic-8','name','Large Bench Unit','unit','nos','groupId','ic-g'))));
 -- ic-4 bought at Rs 30,000 (>= Rs 25,000) is an instrument; ic-5 bought at Rs 2,000 stays a reagent.
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,kind,cancelled,evidence)
 values('ic-co','ic-purchase',1,current_date-10,'purchase',false,'{}') returning id into v_voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence) values
  (v_voucher,'1','ic-4',1,'nos',3000000,'{}'),(v_voucher,'2','ic-5',2,'pack',400000,'{}');
 -- Overrides: a 'consumable' override on a part is a reagent; 'instrument' on a part-named item is a part.
 insert into private.stockflow_growth_item_kind_overrides(company_id,product_id,kind,reason,actor) values
  ('ic-co','ic-6','consumable','fixture reason','fixture'),
  ('ic-co','ic-7','instrument','fixture reason','fixture'),
  ('ic-co','ic-8','consumable','older reason','fixture');
 insert into private.stockflow_growth_item_kind_overrides(company_id,product_id,kind,reason,actor,recorded_at) values
  ('ic-co','ic-8','instrument','newer reason wins','fixture',clock_timestamp()+interval '1 second');
end$fixtures$;

do $classes$
declare v_actual jsonb; v_expected jsonb;
begin
 select jsonb_object_agg(item->>'id',private.stockflow_economic_item_class('ic-co',item->>'id',item->>'name')) into v_actual
 from private.stockflow_economic_item_catalogs c cross join lateral jsonb_array_elements(c.content->'products') item where c.company_id='ic-co';
 v_expected:='{"ic-1":"part","ic-2":"part","ic-3":"part","ic-4":"instrument","ic-5":"reagent","ic-6":"reagent","ic-7":"part","ic-8":"instrument"}';
 if v_actual<>v_expected then raise exception 'IC-A item classes %',v_actual;end if;
 -- Without its override, ic-6 would be a part by name.
 if private.stockflow_economic_item_class('ic-co','ic-unknown','Spare Tubing Kit')<>'part' then raise exception 'IC-A spare without override';end if;
 -- The cost rule agrees with the Growth item kind.
 if (select kind from private.stockflow_growth_item_kind('ic-co','ic-4'))<>'instrument'
  or (select kind from private.stockflow_growth_item_kind('ic-co','ic-5'))<>'consumable' then raise exception 'IC-A growth kind disagrees';end if;
 raise notice 'PASS IC-A: parts, instrument by cost, reagent, overrides';
end$classes$;

do $reads$
declare v_name text; v_def text; v_read jsonb; v_products jsonb; v_original jsonb;
begin
 foreach v_name in array array['private.stockflow_economic_workspace_read(text[],boolean)',
  'private.stockflow_economic_workspace_detail(text[])','private.stockflow_economic_workspace_detail_slim(text[])'] loop
  v_def:=pg_get_functiondef(v_name::regprocedure);
  if position('''products'',c.content->''products''' in v_def)>0
   or (length(v_def)-length(replace(v_def,'stockflow_economic_item_class(c.company_id,item->>''id'',item->>''name'')','')))
    /length('stockflow_economic_item_class(c.company_id,item->>''id'',item->>''name'')')<>1 then
   raise exception 'IC-B % not patched exactly once',v_name;
  end if;
 end loop;
 v_read:=private.stockflow_economic_workspace_read(array['management'],false);
 select x->'products' into v_products from jsonb_array_elements(v_read->'itemGroupCatalogs') x where x->>'companyId'='ic-co';
 select content->'products' into v_original from private.stockflow_economic_item_catalogs where company_id='ic-co';
 if v_products is null or (select jsonb_agg(p-'itemClass' order by o) from jsonb_array_elements(v_products) with ordinality t(p,o))<>v_original then
  raise exception 'IC-B read products changed beyond itemClass %',v_products;end if;
 if (select jsonb_object_agg(p->>'id',p->>'itemClass') from jsonb_array_elements(v_products) p)
  <>'{"ic-1":"part","ic-2":"part","ic-3":"part","ic-4":"instrument","ic-5":"reagent","ic-6":"reagent","ic-7":"part","ic-8":"instrument"}'::jsonb then
  raise exception 'IC-B read itemClass %',v_products;end if;
 if has_function_privilege('service_role','private.stockflow_economic_item_class(text,text,text)','execute')
  or has_function_privilege('authenticated','private.stockflow_economic_item_class(text,text,text)','execute') then
  raise exception 'IC-B item class grants';end if;
 raise notice 'PASS IC-B: workspace read, detail and slim detail carry itemClass; products otherwise unchanged';
end$reads$;
rollback;
