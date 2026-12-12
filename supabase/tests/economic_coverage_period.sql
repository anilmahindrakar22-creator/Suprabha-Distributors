begin;
-- Coverage period: later uploads count against coverage only when dated inside [p_from, p_to).

create function pg_temp.cp_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Economic coverage period assertion failed: %',label;end if;end$$;
create function pg_temp.cp_cov(company text,f date,t date,imported timestamptz) returns void language sql as $$
 insert into private.stockflow_economic_source_coverage(company_id,window_from,window_to,source_version,imported_at)
 values(company,f,t,to_char(imported,'YYYY-MM-DD"T"HH24:MI:SS.US'),imported) $$;
create function pg_temp.cp_voucher(company text,src text,d date,imported timestamptz) returns void language sql as $$
 insert into private.stockflow_economic_source_vouchers(company_id,source_id,source_revision,business_date,customer_source_id,kind,cancelled,evidence,imported_at)
 values(company,src,1,d,'lab','sale',false,'{}',imported) $$;
create function pg_temp.cp_exception(company text,d date,recorded timestamptz) returns void language sql as $$
 insert into private.stockflow_economic_import_exceptions(company_id,reason,evidence,recorded_at)
 values(company,'test exception',case when d is null then '{}'::jsonb else jsonb_build_object('date',d::text) end,recorded) $$;
-- Coverage from 1 Aug to the month start 1 Dec, imported an hour ago (current window fresh).
create function pg_temp.cp_setup(company text,cov_age interval default interval '1 hour') returns void language plpgsql as $$
begin
 perform pg_temp.cp_voucher(company,company||'-base','2026-09-01',now()-interval '12 hours');
 perform pg_temp.cp_cov(company,'2026-08-01','2026-12-01',now()-cov_age);
end$$;

do $checks$
declare run uuid;
begin
 insert into private.stockflow_economic_runs(actor,created_at) values('coverage-period-test',now()) returning id into run;

 -- CP-A: vouchers imported later but dated after p_to (daytime uploads) keep the period covered.
 perform pg_temp.cp_setup('cp-a');
 perform pg_temp.cp_voucher('cp-a','cp-a-day1','2026-12-10',now()-interval '30 minutes');
 perform pg_temp.cp_voucher('cp-a','cp-a-day2','2026-12-11',now()+interval '1 minute'); -- also after the run
 perform pg_temp.cp_voucher('cp-a','cp-a-edge','2026-12-01',now()-interval '20 minutes'); -- p_to itself is outside
 perform pg_temp.cp_assert(private.stockflow_economic_covered('cp-a','2026-11-01','2026-12-01',run),'CP-A later vouchers after p_to');
 raise notice 'PASS CP-A: later vouchers dated after the period keep coverage';

 -- CP-B: a later voucher dated inside the period fails closed (both ends of the range).
 perform pg_temp.cp_setup('cp-b');
 perform pg_temp.cp_voucher('cp-b','cp-b-late','2026-11-20',now()-interval '30 minutes');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-b','2026-11-01','2026-12-01',run),'CP-B later voucher inside period');
 perform pg_temp.cp_setup('cp-b2');
 perform pg_temp.cp_voucher('cp-b2','cp-b2-first','2026-11-01',now()-interval '30 minutes');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-b2','2026-11-01','2026-12-01',run),'CP-B later voucher on p_from');
 perform pg_temp.cp_setup('cp-b3');
 perform pg_temp.cp_voucher('cp-b3','cp-b3-after-run','2026-11-30',now()+interval '1 minute');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-b3','2026-11-01','2026-12-01',run),'CP-B voucher inside period after the run');
 raise notice 'PASS CP-B: later vouchers dated inside the period fail closed';

 -- CP-C: a later exception without a sales date fails closed.
 perform pg_temp.cp_setup('cp-c');
 perform pg_temp.cp_exception('cp-c',null,now()-interval '30 minutes');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-c','2026-11-01','2026-12-01',run),'CP-C undated later exception');
 raise notice 'PASS CP-C: undated later exception fails closed';

 -- CP-D: a later exception dated after p_to keeps coverage; one dated inside does not.
 perform pg_temp.cp_setup('cp-d');
 perform pg_temp.cp_exception('cp-d','2026-12-10',now()-interval '30 minutes');
 perform pg_temp.cp_assert(private.stockflow_economic_covered('cp-d','2026-11-01','2026-12-01',run),'CP-D exception after p_to');
 perform pg_temp.cp_setup('cp-d2');
 perform pg_temp.cp_exception('cp-d2','2026-11-15',now()-interval '30 minutes');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-d2','2026-11-01','2026-12-01',run),'CP-D exception inside period');
 raise notice 'PASS CP-D: later exceptions count only when dated inside the period';

 -- CP-E: coverage older than 48 hours is never covered, even with no later uploads.
 perform pg_temp.cp_setup('cp-e',interval '49 hours');
 perform pg_temp.cp_assert(not private.stockflow_economic_covered('cp-e','2026-11-01','2026-12-01',run),'CP-E stale coverage');
 raise notice 'PASS CP-E: coverage older than 48 hours fails closed';
end$checks$;

rollback;
