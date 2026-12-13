-- Disposable fully migrated replay database only; every fixture rolls back.
begin;

create function pg_temp.rsp_assert(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message;end if;end$$;

create function pg_temp.rsp_line(company text,source text,revision bigint,day date,net bigint,
 rounding numeric default null,kind text default 'sale',cancelled boolean default false)
returns uuid language plpgsql as $$
declare voucher uuid;
begin
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,
  business_date,customer_source_id,kind,cancelled,evidence)
 values(company,source,revision,day,'rsp-ledger',kind,cancelled,'{}') returning id into voucher;
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(voucher,'1','rsp-product',case when net<0 then -1 else 1 end,'Nos',net,
  jsonb_strip_nulls(jsonb_build_object('roundingPaise',rounding)));
 return voucher;
end$$;

create function pg_temp.rsp_control(company text,m date,version text,net bigint,at_time timestamptz)
returns void language plpgsql as $$
begin
 insert into private.stockflow_sales_control_imports(company_id,source_version,valid_months,imported_at)
 values(company,version,array[m],at_time);
 insert into private.stockflow_sales_control_totals(company_id,month,kind,source_key,net_paise,source_version)
 values(company,m,'sales_ledger','rsp-sales',net,version);
end$$;

-- Compare the entire jsonb AND its text (numeric scale), and every requested row.
create function pg_temp.rsp_equal(company text,months date[]) returns void language plpgsql as $$
declare r record; expected jsonb; returned_months date[]:='{}';
begin
 for r in select * from private.stockflow_sales_reconciliations(company,months) loop
  expected:=private.stockflow_sales_reconciliation(company,r.month);
  perform pg_temp.rsp_assert(r.reconciliation is not distinct from expected
   and r.reconciliation::text is not distinct from expected::text,
   format('Reconciliation differs: %s %s: %s vs %s',company,r.month,r.reconciliation,expected));
  returned_months:=array_append(returned_months,r.month);
 end loop;
 perform pg_temp.rsp_assert(cardinality(returned_months)=cardinality(months)
  and not exists((select m from unnest(months) m) except all (select m from unnest(returned_months) m)),
  'Missing/duplicated requested month');
end$$;

create function pg_temp.rsp_error(company text,m date,expected_state text) returns void language plpgsql as $$
declare old_state text; new_state text; old_message text; new_message text;
begin
 begin perform private.stockflow_sales_reconciliation(company,m);
 exception when others then old_state:=sqlstate;old_message:=sqlerrm;end;
 begin perform * from private.stockflow_sales_reconciliations(company,array[m]);
 exception when others then new_state:=sqlstate;new_message:=sqlerrm;end;
 perform pg_temp.rsp_assert(old_state is not distinct from expected_state
  and new_state is not distinct from expected_state and old_message is not distinct from new_message,
  format('Error parity: expected %s; original %s/%s, batch %s/%s',expected_state,old_state,old_message,new_state,new_message));
end$$;

-- Independent legacy reader copies: only in pg_temp, with the old call sites.
-- Full response equality also protects all figures and wallet verification fields.
do $legacy$
declare definition text; old_text text; new_text text;
begin
 definition:=replace(pg_get_functiondef('private.stockflow_wallet_read(date)'::regprocedure),chr(13),'');
 definition:=replace(definition,'FUNCTION private.stockflow_wallet_read(','FUNCTION pg_temp.rsp_old_wallet(');
 perform pg_temp.rsp_assert(strpos(definition,'FUNCTION pg_temp.rsp_old_wallet(')>0,'Wallet temporary rename');
 definition:=replace(definition,'company text;','company text; month_index integer;');
 old_text:=$old$  for status in
   select r.reconciliation from private.stockflow_sales_reconciliations(company,
    array(select (window_start+n*interval '1 month')::date from generate_series(0,2) n order by n)) r
   order by r.month
  loop$old$;
 new_text:=$new$  for month_index in 0..2 loop
   status:=private.stockflow_sales_reconciliation(company,(window_start+month_index*interval '1 month')::date);$new$;
 perform pg_temp.rsp_assert((length(definition)-length(replace(definition,old_text,'')))/length(old_text)=1,'Wallet legacy anchor');
 execute replace(definition,old_text,new_text);

 definition:=replace(pg_get_functiondef('private.stockflow_recover_read(date)'::regprocedure),chr(13),'');
 definition:=replace(definition,'FUNCTION private.stockflow_recover_read(','FUNCTION pg_temp.rsp_old_recover(');
 perform pg_temp.rsp_assert(strpos(definition,'FUNCTION pg_temp.rsp_old_recover(')>0,'Recover temporary rename');
 old_text:=$old$ ), reconciliations as materialized (
  -- One revision selection per company for the entire policy window.
  select c.company_id,r.month,r.reconciliation from companies c
  cross join lateral private.stockflow_sales_reconciliations(c.company_id,
   array(select m.month_start from months m order by m.month_start)) r
 ), company_months as materialized (
  select c.company_id,m.month_start,
   private.stockflow_sales_coverage_status(c.company_id,m.month_start,(m.month_start+interval '1 month')::date-1) coverage,
   c.reconciliation
  from reconciliations c join months m on m.month_start=c.month
 ), certified_companies as materialized ($old$;
 new_text:=$new$ ), company_months as materialized (
  -- Evaluate both sources once per company/month, regardless of its lab count.
  select c.company_id,m.month_start,
   private.stockflow_sales_coverage_status(c.company_id,m.month_start,(m.month_start+interval '1 month')::date-1) coverage,
   private.stockflow_sales_reconciliation(c.company_id,m.month_start) reconciliation
  from companies c cross join months m
 ), certified_companies as materialized ($new$;
 perform pg_temp.rsp_assert((length(definition)-length(replace(definition,old_text,'')))/length(old_text)=1,'Recover legacy anchor');
 execute replace(definition,old_text,new_text);
end $legacy$;

insert into private.stockflow_customers(id,name,tally_key,created_by_email) values
 ('b2f70000-0000-4000-8000-000000000001','RSP Lab A','rsp-a','rsp-test'),
 ('b2f70000-0000-4000-8000-000000000002','RSP Lab B','rsp-b','rsp-test');
insert into private.stockflow_economic_customer_identities(company_id,source_id,customer_id,verified_by) values
 ('rsp-a','rsp-ledger','b2f70000-0000-4000-8000-000000000001','rsp-test'),
 ('rsp-b','rsp-ledger','b2f70000-0000-4000-8000-000000000002','rsp-test');
-- Fix policy inputs without depending on other suites' appended policies.
insert into private.stockflow_recover_policies(version,baseline_months,recent_months,min_baseline_paise,min_drop_bps,min_drop_paise,note,entered_by)
 select max(version)+1,6,3,2000000,3000,1000000,'Single-pass fixture','rsp-test' from private.stockflow_recover_policies;

do $fixtures$
declare m date; company text; months date[]; net bigint; voucher uuid;
begin
 for m in select d::date from generate_series(date '2026-01-01',date '2026-06-01',interval '1 month') d loop
  -- Same source IDs across companies must never cross company boundaries.
  perform pg_temp.rsp_line('rsp-a','baseline-'||m,1,m+9,6000000);
  perform pg_temp.rsp_line('rsp-b','baseline-'||m,1,m+9,4000000);
 end loop;
 perform pg_temp.rsp_line('rsp-a','revised',1,'2026-07-10',90000000);
 voucher:=pg_temp.rsp_line('rsp-a','revised',2,'2026-07-10',1100037,37);
 insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
 values(voucher,'2','rsp-product',1,'Nos',100000,'{"roundingPaise":null}');
 perform pg_temp.rsp_line('rsp-a','return',1,'2026-07-15',-100011,-11,'return');
 perform pg_temp.rsp_line('rsp-a','credit',1,'2026-07-20',-100000,null,'credit');
 perform pg_temp.rsp_line('rsp-a','moved',1,'2026-07-31',90000000);
 perform pg_temp.rsp_line('rsp-a','moved',2,'2026-08-01',999987,-13);
 perform pg_temp.rsp_line('rsp-a','cancelled',1,'2026-07-10',90000000);
 perform pg_temp.rsp_line('rsp-a','cancelled',2,'2026-07-10',90000000,0,'sale',true);
 perform pg_temp.rsp_line('rsp-a','changed-kind',1,'2026-07-10',90000000);
 perform pg_temp.rsp_line('rsp-a','changed-kind',2,'2026-07-10',90000000,0,'purchase');
 perform pg_temp.rsp_line('rsp-a','non-economic',1,'2026-07-10',90000000,0,'non_economic');
 perform pg_temp.rsp_line('rsp-a','moved-out',1,'2026-09-30',90000000);
 perform pg_temp.rsp_line('rsp-a','moved-out',2,'2026-10-01',90000000);
 perform pg_temp.rsp_line('rsp-a','before-window',1,'2025-12-31',90000000);
 perform pg_temp.rsp_line('rsp-b','revised',1,'2026-07-10',2000000);
 perform pg_temp.rsp_line('rsp-b','august',1,'2026-08-10',2000000);
 select array_agg(d::date order by d) into months
 from generate_series(date '2026-01-01',date '2026-09-01',interval '1 month') d;
 -- Other replay suites can leave linked companies. Certify their actual totals
 -- so the global Wallet flag is independent of those unrelated fixtures.
 for company in select distinct company_id from private.stockflow_economic_customer_identities loop
  insert into private.stockflow_economic_source_coverage(company_id,window_from,window_to,source_version,imported_at)
  values(company,'2026-01-01','2026-10-01','rsp-coverage',clock_timestamp()+interval '1 day');
  foreach m in array months loop
   if company='rsp-a' and m>='2026-07-01' then continue;end if;
   net:=case when company='rsp-a' then 6000000
    when company='rsp-b' then case when m<'2026-07-01' then 4000000 when m<'2026-09-01' then 2000000 else 0 end
    else (private.stockflow_sales_reconciliation(company,m)->>'appNetPaise')::bigint end;
   perform pg_temp.rsp_control(company,m,'rsp-base-'||m,net,clock_timestamp()+interval '1 day');
  end loop;
 end loop;
 perform pg_temp.rsp_control('rsp-a','2026-09-01','rsp-september-differs',1,clock_timestamp()+interval '1 day');
end $fixtures$;

-- Assert both readers on the first day AND an interior day of the same month.
create function pg_temp.rsp_readers(wallet_certified boolean,wallet_reason text,a_certified boolean,any_certified boolean default true)
returns void language plpgsql as $$
declare day date; wallet jsonb; recover jsonb; row_data jsonb; expected_rows jsonb;
begin
 foreach day in array array[date '2026-10-01',date '2026-10-17'] loop
  wallet:=private.stockflow_wallet_read(day);recover:=private.stockflow_recover_read(day);
  perform pg_temp.rsp_assert(wallet=pg_temp.rsp_old_wallet(day),'Full wallet response changed on '||day::text);
  perform pg_temp.rsp_assert(recover=pg_temp.rsp_old_recover(day),'Full recover response changed on '||day::text);
  perform pg_temp.rsp_assert(wallet#>'{coverage,certified}'=to_jsonb(wallet_certified)
   and wallet#>>'{coverage,reason}' is not distinct from wallet_reason
   and wallet#>>'{coverage,windowFrom}'='2026-07-01' and wallet#>>'{coverage,windowTo}'='2026-09-30',
   'Wallet certification/reason/window: '||(wallet->'coverage')::text);
  perform pg_temp.rsp_assert(recover->'certified'=to_jsonb(any_certified)
   and recover->>'reason' is not distinct from case when not any_certified then 'Recover signals need 9 certified months' end
   and recover->'months'='{"from":"2026-01-01","to":"2026-09-30"}'::jsonb,'Recover certification/reason/window: '||recover::text);
  select coalesce(jsonb_agg(r order by (r->>'dropPaise')::numeric desc,r->>'customerId'),'[]') into expected_rows
  from (values
   (jsonb_build_object('customerId','b2f70000-0000-4000-8000-000000000001','name','RSP Lab A',
    'baselinePaise',6000000,'recentPaise',666671,'dropPaise',5333329),a_certified),
   (jsonb_build_object('customerId','b2f70000-0000-4000-8000-000000000002','name','RSP Lab B',
    'baselinePaise',4000000,'recentPaise',1333333,'dropPaise',2666667),any_certified)
  ) expected(r,include) where include;
  perform pg_temp.rsp_assert((select coalesce(jsonb_agg(r order by (r->>'dropPaise')::numeric desc,r->>'customerId'),'[]')
   from jsonb_array_elements(recover->'rows') r where r->>'customerId' in
    ('b2f70000-0000-4000-8000-000000000001','b2f70000-0000-4000-8000-000000000002'))=expected_rows,'Recover fixture rows: '||recover::text);
  if not any_certified then perform pg_temp.rsp_assert(recover->'rows'='[]'::jsonb,'Uncertified Recover leaked rows');end if;
  for row_data in select r from jsonb_array_elements(wallet->'rows') r where r->>'customerId' in
   ('b2f70000-0000-4000-8000-000000000001','b2f70000-0000-4000-8000-000000000002') loop
   perform pg_temp.rsp_assert(row_data->'salesPaise'=case when not wallet_certified then 'null'::jsonb
    when row_data->>'name'='RSP Lab A' then '666671'::jsonb else '1333333'::jsonb end,'Wallet fixture sales: '||row_data::text);
  end loop;
  perform pg_temp.rsp_assert((select count(*) from jsonb_array_elements(wallet->'rows') r
   where r->>'customerId' in ('b2f70000-0000-4000-8000-000000000001','b2f70000-0000-4000-8000-000000000002'))=2,'Wallet missing/duplicate fixture rows');
 end loop;
end$$;

do $checks$
declare months date[]; company text; result jsonb; same_time timestamptz:=clock_timestamp()+interval '2 days';
begin
 select array_agg(d::date order by d desc) into months
 from generate_series(date '2026-01-01',date '2026-10-01',interval '1 month') d;
 -- Reverse order, a repeated month, and a truly empty month outside the window.
 months:=months||array[date '2026-07-01',date '2026-11-01'];
 foreach company in array array['rsp-a','rsp-b'] loop perform pg_temp.rsp_equal(company,months);end loop;
 perform pg_temp.rsp_equal(null,months);
 perform pg_temp.rsp_equal('rsp-a','{}'::date[]);
 select reconciliation into result from private.stockflow_sales_reconciliations('rsp-a',array[date '2026-07-01']);
 perform pg_temp.rsp_assert(result='{"month":"2026-07","appNetPaise":1000000,"tallyNetPaise":null,"roundOffPaise":26,"differencePaise":null,"state":"no_control"}'::jsonb,'July signed/latest/rounding totals: '||result::text);
 select reconciliation into result from private.stockflow_sales_reconciliations('rsp-a',array[date '2026-11-01']);
 perform pg_temp.rsp_assert(result @> '{"appNetPaise":0,"roundOffPaise":0,"tallyNetPaise":null,"state":"no_control"}','Empty month missing zero/null values');
 perform pg_temp.rsp_readers(false,'Sales reconciliation no_control: rsp-a 2026-07',false);

 -- Newest imported_at wins even when its source_version sorts before the old one.
 perform pg_temp.rsp_control('rsp-a','2026-07-01','rsp-z-old-july',99,same_time);
 perform pg_temp.rsp_control('rsp-a','2026-07-01','rsp-a-new-july',1000000,same_time+interval '1 second');
 -- A newer invalid import, with tempting totals, must not override a valid month.
 insert into private.stockflow_sales_control_imports(company_id,source_version,valid_months,imported_at)
 values('rsp-a','rsp-invalid','{}',same_time+interval '1 day');
 insert into private.stockflow_sales_control_totals(company_id,month,kind,source_key,net_paise,source_version) values
 ('rsp-a','2026-07-01','sales_ledger','ignored',123,'rsp-invalid'),
 ('rsp-a','2026-07-01','customer','ignored',999999,'rsp-a-new-july');
 perform pg_temp.rsp_equal('rsp-a',months);
 perform pg_temp.rsp_readers(false,'Sales reconciliation no_control: rsp-a 2026-08',false);

 -- imported_at ties break by id, not source_version.
 perform pg_temp.rsp_control('rsp-a','2026-08-01','rsp-z-old-august',99,same_time);
 perform pg_temp.rsp_control('rsp-a','2026-08-01','rsp-a-new-august',1000000,same_time);
 perform pg_temp.rsp_equal('rsp-a',months);
 perform pg_temp.rsp_readers(false,'Sales reconciliation differs: rsp-a 2026-09',false);
 -- Valid empty Sales Accounts set means zero, not no_control. No latest sales
 -- remain in September after the voucher moved into the current month.
 insert into private.stockflow_sales_control_imports(company_id,source_version,valid_months,imported_at)
 values('rsp-a','rsp-empty-september',array[date '2026-09-01'],same_time);
 perform pg_temp.rsp_equal('rsp-a',months);
 perform pg_temp.rsp_readers(true,null,true);

 -- Coverage still takes precedence over reconciliation in Wallet's first reason;
 -- Recover certifies each company separately and retains the unaffected lab.
 begin
  insert into private.stockflow_economic_import_exceptions(company_id,reason,evidence,recorded_at)
  values('rsp-a','RSP coverage blocker','{"date":"2026-07-10"}',clock_timestamp()+interval '3 days');
  perform pg_temp.rsp_readers(false,'Sales coverage incomplete: rsp-a',false);
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
 begin
  insert into private.stockflow_economic_import_exceptions(reason,evidence,recorded_at)
  values('RSP all-company blocker','{"date":"2026-07-10"}',clock_timestamp()+interval '3 days');
  select min(company_id) into company from private.stockflow_economic_customer_identities;
  perform pg_temp.rsp_readers(false,'Sales coverage incomplete: '||company,false,false);
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
end $checks$;

do $errors$
declare caught boolean:=false; voucher uuid;
begin
 perform pg_temp.rsp_error('rsp-a',null,'22023');
 perform pg_temp.rsp_error('rsp-a','2026-07-02','22023');
 begin perform * from private.stockflow_sales_reconciliations('rsp-a',null);
 exception when sqlstate '22023' then caught:=true;end;
 perform pg_temp.rsp_assert(caught,'Null month array accepted');
 caught:=false;
 begin perform * from private.stockflow_sales_reconciliations('rsp-a',array[date '2026-07-01',null]);
 exception when sqlstate '22023' then caught:=true;end;
 perform pg_temp.rsp_assert(caught,'Null element after a valid month accepted');
 caught:=false;
 begin perform * from private.stockflow_sales_reconciliations('rsp-a',array[date '2026-07-01',date '2026-08-02']);
 exception when sqlstate '22023' then caught:=true;end;
 perform pg_temp.rsp_assert(caught,'Non-month-start element after a valid month accepted');
 -- Unsafe app, unsafe control SUM, and unsafe difference each raise 22003.
 begin
  perform pg_temp.rsp_line('rsp-a','unsafe-app',1,'2025-01-01',9000000000000000);
  perform pg_temp.rsp_equal('rsp-a',array[date '2025-01-01']); -- inclusive safe limit
  perform pg_temp.rsp_line('rsp-a','unsafe-extra',1,'2025-01-01',1);
  perform pg_temp.rsp_error('rsp-a','2025-01-01','22003');
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
 begin
  perform pg_temp.rsp_control('rsp-a','2025-01-01','rsp-unsafe',9000000000000000,clock_timestamp());
  insert into private.stockflow_sales_control_totals(company_id,month,kind,source_key,net_paise,source_version)
  values('rsp-a','2025-01-01','sales_ledger','extra',1,'rsp-unsafe');
  perform pg_temp.rsp_error('rsp-a','2025-01-01','22003');
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
 begin
  perform pg_temp.rsp_line('rsp-a','unsafe-difference',1,'2025-01-01',9000000000000000);
  perform pg_temp.rsp_control('rsp-a','2025-01-01','rsp-difference',-1,clock_timestamp());
  perform pg_temp.rsp_error('rsp-a','2025-01-01','22003');
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
 -- The original does NOT bound roundOffPaise independently: retain that behavior.
 begin
  perform pg_temp.rsp_line('rsp-a','large-rounding',1,'2025-01-01',9000000000000001,9000000000000001);
  perform pg_temp.rsp_equal('rsp-a',array[date '2025-01-01']);
  perform pg_temp.rsp_line('rsp-a','fractional-rounding',1,'2025-02-01',100,0.25);
  perform pg_temp.rsp_equal('rsp-a',array[date '2025-02-01']);
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
 begin
  voucher:=pg_temp.rsp_line('rsp-a','malformed-rounding',1,'2025-01-01',100);
  insert into private.stockflow_economic_source_lines(voucher_id,line_key,product_id,quantity,unit,net_sales_paise,evidence)
  values(voucher,'bad','rsp-product',1,'Nos',100,'{"roundingPaise":"invalid"}');
  perform pg_temp.rsp_error('rsp-a','2025-01-01','22P02');
  -- Unrequested malformed evidence must never be cast while batching other months.
  perform pg_temp.rsp_equal('rsp-a',array[date '2026-07-01',date '2026-08-01']);
  raise sqlstate 'ZR001';
 exception when sqlstate 'ZR001' then null;end;
end $errors$;

do $access$
declare role_name text;
begin
 perform pg_temp.rsp_assert((select provolatile='s' and not prosecdef and proconfig=array['search_path=pg_catalog, private']
  from pg_proc where oid='private.stockflow_sales_reconciliations(text,date[])'::regprocedure),'Batch function attributes changed');
 foreach role_name in array array['anon','authenticated','service_role'] loop
  perform pg_temp.rsp_assert(has_function_privilege(role_name,'private.stockflow_sales_reconciliations(text,date[])','EXECUTE')=
   has_function_privilege(role_name,'private.stockflow_sales_reconciliation(text,date)','EXECUTE'),'Reconciliation execute privilege changed: '||role_name);
 end loop;
 raise notice 'PASS single-pass reconciliation: exact JSON, revisions, controls, errors, Wallet and Recover';
end $access$;

rollback;
