begin;
create function pg_temp.opportunity_ist_date_assert(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'Opportunity outcomes IST date: %',label; end if;
 raise notice 'PASS: %',label;
end $$;

do $test$
declare
 definition text := replace(pg_get_functiondef('public.stockflow_opportunity_gateway(text,text,text,jsonb)'::regprocedure),chr(13),'');
 old_cast text := 'opened_at::date';
 india_cast text := '(closed_rows.opened_at at time zone ''Asia/Kolkata'')::date';
begin
 perform pg_temp.opportunity_ist_date_assert((length(definition)-length(replace(definition,old_cast,'')))/length(old_cast)=0,'no session-time-zone opened_at date casts remain');
 perform pg_temp.opportunity_ist_date_assert((length(definition)-length(replace(definition,india_cast,'')))/length(india_cast)=2,'both opened date anchors use India time');
end $test$;
rollback;
