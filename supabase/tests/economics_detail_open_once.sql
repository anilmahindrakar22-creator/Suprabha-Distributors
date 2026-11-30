-- Disposable fixtures adapted from import_exception_hygiene.sql; all writes roll back.
begin;
create function pg_temp.detail_open_assert(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'Detail open exceptions: %',label; end if;
 raise notice 'PASS: %',label;
end $$;

do $test$
declare
 definition text := replace(pg_get_functiondef('private.stockflow_economic_workspace_detail(text[])'::regprocedure),chr(13),'');
 marker text := 'import_exception_open(';
 company text := 'detail-open-'||extensions.gen_random_uuid()::text;
 open_id bigint; acknowledged_id bigint; baseline jsonb; detail jsonb;
begin
 perform pg_temp.detail_open_assert(strpos(definition,'open_exception_ids')>0,'detail declares cached open exception ids');
 perform pg_temp.detail_open_assert((length(definition)-length(replace(definition,marker,'')))/length(marker)=1,'detail evaluates open predicate in one statement');
 baseline := private.stockflow_economic_workspace_detail(array['management']);
 insert into private.stockflow_economic_import_exceptions(company_id,source_id,reason,evidence)
 values(company,company||'-open','detail-open-test','{}') returning id into open_id;
 insert into private.stockflow_economic_import_exceptions(company_id,source_id,reason,evidence)
 values(company,company||'-acknowledged','detail-open-test','{}') returning id into acknowledged_id;
 insert into private.stockflow_economic_import_exception_acks(exception_id,action_id,acknowledged_by,reason)
 values(acknowledged_id,extensions.gen_random_uuid(),'detail-open@test.local','Historical issue reviewed');
 perform pg_temp.detail_open_assert(private.stockflow_economic_import_exception_open(open_id)
  and not private.stockflow_economic_import_exception_open(acknowledged_id),'fixture has one open and one acknowledged exception');
 detail := private.stockflow_economic_workspace_detail(array['management']);
 perform pg_temp.detail_open_assert((detail->>'todoCount')::bigint=(baseline->>'todoCount')::bigint+1,'todoCount exception part counts only the open fixture');
 perform pg_temp.detail_open_assert(exists(select 1 from jsonb_array_elements(detail->'exceptions') x
  where x->>'sourceId'=company||'-open'),'exceptions includes open fixture');
 perform pg_temp.detail_open_assert(not exists(select 1 from jsonb_array_elements(detail->'exceptions') x
  where x->>'sourceId'=company||'-acknowledged'),'exceptions excludes acknowledged fixture');
end $test$;
rollback;
