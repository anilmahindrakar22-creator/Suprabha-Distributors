begin;

do $guard$
begin
 if md5(replace(pg_get_functiondef('private.stockflow_economic_workspace_detail(text[])'::regprocedure),chr(13),'')) <> '32a9a52c78682fde1b7f95272fc6f840' then
  raise exception 'workspace_detail is not the expected version; re-derive the slim detail from the live definition';
 end if;
end $guard$;

-- Reconstructed from the workspace definition and its exact-substring migrations,
-- through 20270131110000 (including per-instrument health and open_exception_ids).
-- Only the target projection changes: owned and itemBreakdown retain their formulas.
-- All other detail expressions are byte-for-byte identical to the previous body.
-- Additive release: stockflow_economic_workspace_detail(text[]) is untouched, so an old client
-- (open tab or Worker rollback) keeps receiving full targets. The slim shape is a new function
-- reached only through the new gateway view 'detail_slim'.
create function private.stockflow_economic_workspace_detail_slim(p_roles text[]) returns jsonb language plpgsql stable
set search_path=pg_catalog,private,public as $$
declare p_summary constant boolean := false; result jsonb; open_exception_ids bigint[]; run uuid; period_from date:=(date_trunc('month',private.stockflow_economic_business_date())-interval '1 month')::date;period_to date:=date_trunc('month',private.stockflow_economic_business_date())::date;policy private.stockflow_economic_policy_versions%rowtype;
begin
 select id into run from private.stockflow_economic_runs where active;
 select coalesce(array_agg(e.id order by e.id),'{}') into open_exception_ids from private.stockflow_economic_import_exceptions e where private.stockflow_economic_import_exception_open(e.id);
 select * into policy from private.stockflow_economic_policy_versions order by recorded_at desc,id desc limit 1;
 with owned as(
select r.id result_id,r.target_id owner_id from private.stockflow_economic_results r
 join private.stockflow_economic_source_lines l on l.id=r.source_line_id
 join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
 where r.run_id=run and r.status<>'instrument_billing' and r.target_id is not null
union
select r.id,gm.group_id from private.stockflow_economic_results r
 join private.stockflow_economic_source_lines l on l.id=r.source_line_id
 join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
 join private.stockflow_economic_group_members gm on gm.placement_id=r.target_id
 join private.stockflow_economic_targets g on g.id=gm.group_id and g.approval='approved'
 where r.run_id=run and r.status<>'instrument_billing' and r.target_id is not null
 and gm.effective_from<=private.stockflow_economic_business_date()
 and r.recovery_origin_date<gm.effective_from and v.business_date>=gm.effective_from
)
 select jsonb_build_object('targets','[]'::jsonb,
  'targetExtras',coalesce(jsonb_agg(jsonb_build_object('id',t.id,
  'itemBreakdown',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object(
   'productId',items.product_id,'productName',items.product_name,'unit',items.unit,'quantity',items.quantity::text,
   'revenuePaise',items.revenue::text,'knownCostPaise',items.known_cost::text,'knownGpPaise',items.known_gp::text,
   'sourceLines',items.source_lines,'missingCostLines',items.missing_cost_lines) order by items.product_name,items.product_id,items.unit)
   from (select l.product_id,l.unit,
    (array_agg(coalesce(l.evidence->>'label',l.product_id) order by v.business_date desc,v.source_revision desc,r.id))[1] product_name,
    sum(r.quantity) quantity,sum(r.revenue_paise) revenue,sum(r.cost_paise) known_cost,sum(r.gp_paise) known_gp,
    count(*) source_lines,count(*) filter(where r.cost_paise is null) missing_cost_lines
    from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id
    join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
    where r.run_id=run and r.status<>'instrument_billing' and r.target_id is not null and r.id in(select o.result_id from owned o where o.owner_id=t.id)
    and v.business_date>=period_from and v.business_date<period_to
    group by l.product_id,l.unit) items),'[]'::jsonb) end) order by t.name,t.id),'[]'::jsonb)) into result
 from private.stockflow_economic_targets t join private.stockflow_customers c on c.id=t.customer_id;
 return result||jsonb_build_object(
  'labAreas',coalesce((select jsonb_agg(jsonb_build_object('code',a.code,'name',a.name) order by a.sort_order,a.code) from private.stockflow_lab_areas a where a.active),'[]'::jsonb),
  'itemAreas',coalesce((
   select jsonb_agg(jsonb_build_object('companyId',l.company_id,'productId',l.product_id,'areaCode',l.area_code,'linkId',l.id) order by l.company_id collate "C",l.product_id collate "C")
   from (select distinct on(company_id,product_id) * from private.stockflow_economic_item_area_links order by company_id,product_id,recorded_at desc,id desc) l
   join (select distinct on(company_id) * from private.stockflow_economic_item_catalogs order by company_id,observed_at desc,id desc) c on c.company_id=l.company_id
   where private.stockflow_economic_item_catalog_current(c.company_id)
    and exists(select 1 from jsonb_array_elements(c.content->'products') p where p->>'id'=l.product_id)
  ),'[]'::jsonb),
  'readView','detail',
  'todoCount',(select count(distinct l.id) from private.stockflow_economic_source_lines l
   join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id
   where v.kind='sale' and l.quantity>0 and not v.cancelled
   and not exists(select 1 from private.stockflow_economic_source_vouchers n
    where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)
   and exists(select 1 from private.stockflow_economic_results r where r.run_id=run and r.source_line_id=l.id
    and r.target_id is not null and r.status='cost_unavailable' and r.cost_paise is null))
   +(select count(*) from private.stockflow_economic_import_exceptions e where e.id = any(open_exception_ids)),

  'canManage',p_roles&&array['administrator','management'],'canApprove',p_roles&&array['administrator','management'],'canAct',p_roles&&array['administrator','management'],
  'businessDate',private.stockflow_economic_business_date(),'businessTimezone','Asia/Kolkata','reportingFrom',period_from,'reportingTo',period_to,'generation',run,'lastRebuiltAt',(select created_at from private.stockflow_economic_runs where id=run),
  'sourceImportedAt',(select max(imported_at) from private.stockflow_economic_source_vouchers),
  'sourceLineCount',(select count(distinct source_line_id) from private.stockflow_economic_results where run_id=run),
  'unattributedPaise',coalesce((select sum(r.revenue_paise)::text from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where r.run_id=run and r.status='unattributed' and v.business_date>=period_from and v.business_date<period_to),'0'),
  'reportingSummary',(select jsonb_build_object('netSalesPaise',coalesce(sum(r.revenue_paise),0)::text,'attributedSalesPaise',coalesce(sum(r.revenue_paise) filter(where r.target_id is not null and r.status<>'instrument_billing'),0)::text,'unattributedSalesPaise',coalesce(sum(r.revenue_paise) filter(where r.status='unattributed'),0)::text,'instrumentBillingSalesPaise',coalesce(sum(r.revenue_paise) filter(where r.status='instrument_billing'),0)::text,'excludedSalesPaise',coalesce(sum(r.revenue_paise) filter(where r.status='excluded'),0)::text,'verifiedCostPaise',coalesce(sum(r.cost_paise),0)::text,'knownGpPaise',coalesce(sum(r.gp_paise),0)::text,'missingCostLines',count(*) filter(where r.target_id is not null and r.status<>'instrument_billing' and r.cost_paise is null),'missingCostSalesPaise',coalesce(sum(r.revenue_paise) filter(where r.target_id is not null and r.status<>'instrument_billing' and r.cost_paise is null),0)::text) from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where r.run_id=run and v.business_date>=period_from and v.business_date<period_to),
  'instrumentBillings',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('billedRecoveryPaise',private.stockflow_economic_billed_recovery(b.target_id)::text,'current',private.stockflow_economic_billing_current(b.target_id))) from private.stockflow_economic_instrument_billings b),'[]'::jsonb) end,
  'acquisitionLinks',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('current',private.stockflow_economic_acquisition_current(a.target_id))) from private.stockflow_economic_acquisition_links a),'[]'::jsonb) end,
  'acquisitionReviews',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('amount_paise',r.amount_paise::text,'previous_amount_paise',r.previous_amount_paise::text) order by r.recorded_at desc,r.id desc) from private.stockflow_economic_acquisition_reviews r),'[]'::jsonb) end,
  'acquisitionReviewItems',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('targetId',a.target_id,'targetName',t.name,'expectedVersion',t.version,'voucherId',v.source_id,'expectedSourceRevision',v.source_revision::text,'changed',v.id<>coalesce(review.voucher_id,old.voucher_id),'cancelled',v.cancelled,'previousAmountPaise',coalesce(review.amount_paise,old.net_sales_paise)::text,'proposedAmountPaise',proposed.amount::text,'capitalDeltaPaise',(proposed.amount-coalesce(review.amount_paise,old.net_sales_paise))::text,'productId',old.product_id,'lineKey',old.line_key) order by t.name)
   from private.stockflow_economic_acquisition_links a join private.stockflow_economic_targets t on t.id=a.target_id join private.stockflow_economic_source_lines old on old.id=a.purchase_line_id
   join lateral(select * from private.stockflow_economic_source_vouchers s where s.company_id=a.company_id and s.source_id=a.source_id order by s.source_revision desc limit 1) v on true
   left join lateral(select * from private.stockflow_economic_acquisition_reviews r where r.target_id=a.target_id order by r.revision desc limit 1) review on true
   left join private.stockflow_economic_source_lines revised on revised.voucher_id=v.id and revised.line_key=a.line_key
   cross join lateral(select case when v.cancelled then 0 when v.kind='purchase' and revised.product_id=old.product_id and revised.unit=old.unit and revised.quantity=1 and revised.net_sales_paise>0 and v.business_date<=t.effective_from then revised.net_sales_paise else null end amount) proposed),'[]'::jsonb) end,
  'itemGroupCatalogs',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'companyId',c.company_id,'sourceVersion',c.source_version,'observedAt',c.observed_at,'current',private.stockflow_economic_item_catalog_current(c.company_id),'products',c.content->'products','groups',(select jsonb_agg(g||jsonb_build_object('itemCount',(select count(*) from private.stockflow_economic_group_products(c.content,g->>'id'))) order by g->>'name',g->>'id') from jsonb_array_elements(c.content->'groups') g))) from (select distinct on (company_id) * from private.stockflow_economic_item_catalogs order by company_id,observed_at desc,id desc) c),'[]'::jsonb) end,
  'itemGroupMappings',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',id,'companyId',company_id,'modelId',model_id,'groupId',group_id,'targetId',target_id,'effect',effect,'effectiveFrom',effective_from,'effectiveTo',effective_to,'catalogId',catalog_id,'reason',reason) order by recorded_at desc,id desc) from private.stockflow_economic_item_group_mappings),'[]'::jsonb) end,
  'groupMemberships',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',id,'groupId',group_id,'placementId',placement_id,'effectiveFrom',effective_from,'effectiveTo',effective_to)) from private.stockflow_economic_group_members),'[]'::jsonb) end,
  'allocations',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',id,'companyId',company_id,'customerSourceId',customer_source_id,'siteId',site_id,'productId',product_id,'effectiveFrom',effective_from,'effectiveTo',effective_to,'reason',reason,'shares',shares)) from private.stockflow_economic_allocations),'[]'::jsonb) end,
  'observations',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(o)) from private.stockflow_economic_consumption_observations o),'[]'::jsonb) end,
  'attributionLines',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'sourceLineId',r.source_line_id,'targetId',r.target_id,'status',r.status,'reason',r.reason,'shareBasisPoints',r.share_bps,'quantity',r.quantity::text,'revenuePaise',r.revenue_paise::text,'costPaise',r.cost_paise::text,'gpPaise',r.gp_paise::text,'date',v.business_date,'voucherId',v.source_id,'revision',v.source_revision::text,'productId',l.product_id,'productName',coalesce(l.evidence->>'label',l.product_id),'unit',l.unit,'costEvidence',case when exists(select 1 from private.stockflow_economic_auto_cost_links a where a.run_id=r.run_id and a.sale_line_id=r.source_line_id) then (select (case when r.cost_paise is null then 'Partial stock reservation (full cost unavailable) from Tally purchase ' else 'Auto from Tally purchase ' end)||string_agg(coalesce(nullif(btrim(apv.evidence->>'sourceReference'),''),apv.source_id)||' line '||apl.line_key||' · '||trim_scale(a.quantity)::text||' units · ₹'||to_char(a.cost_paise/100.0,'FM999999999990.00'),'; ' order by apv.business_date,apv.source_id,apl.line_key) from private.stockflow_economic_auto_cost_links a join private.stockflow_economic_source_lines apl on apl.id=a.purchase_line_id join private.stockflow_economic_source_vouchers apv on apv.id=apl.voucher_id where a.run_id=r.run_id and a.sale_line_id=r.source_line_id) when v.kind in ('return','credit') then 'Inherited original-sale attribution and cost; adjustment review retained' else (select cv.evidence_reference||' · policy '||cv.policy_version||' · '||coalesce((select string_agg(pv.source_id||' rev '||pv.source_revision::text||' / line '||pl.line_key, '; ' order by pv.source_id,pl.line_key) from private.stockflow_economic_cost_links cl join private.stockflow_economic_source_lines pl on pl.id=cl.purchase_line_id join private.stockflow_economic_source_vouchers pv on pv.id=pl.voucher_id where cl.verification_id=cv.id),'No purchase links') from private.stockflow_economic_cost_verifications cv where cv.sale_line_id=l.id order by cv.revision desc limit 1) end)) from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where r.run_id=run and (r.target_id is not null or r.reason is distinct from 'no_verified_compatible_placement' or exists(select 1 from private.stockflow_economic_targets kept where kept.company_id=v.company_id and kept.customer_source_id=v.customer_source_id))),'[]'::jsonb) end,
  'sourceLines',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'companyId',v.company_id,'voucherId',v.source_id,'revision',v.source_revision::text,'lineKey',l.line_key,'date',v.business_date,'kind',v.kind,'customerSourceId',v.customer_source_id,'productId',l.product_id,'productName',coalesce(l.evidence->>'label',l.product_id),'voucherNumber',nullif(btrim(v.evidence->>'sourceReference'),''),'quantity',l.quantity::text,'unit',l.unit,'netSalesPaise',l.net_sales_paise::text,'batchId',l.batch_id,
   'partyName',coalesce(nullif(v.evidence->>'partyName',''),nullif(v.evidence->>'supplierName',''),nullif(v.evidence->>'customerName',''),
    case when v.customer_source_id is not null and v.kind='sale' and l.quantity=1 and l.net_sales_paise>=5000000 then
     (select m.name from private.stockflow_economic_ledger_masters m join private.stockflow_economic_ledger_generations g on g.company_id=m.company_id and g.catalog_version=m.source_version where g.company_id=v.company_id and m.guid=v.customer_source_id order by g.observed_at desc limit 1) end),
   'usedByInstrument',exists(select 1 from private.stockflow_equipment_installations i where i.historical_sale_line_id=l.id or i.tally_key=v.company_id||':'||v.source_id||':'||l.line_key)
    or exists(select 1 from private.stockflow_economic_acquisition_links a where a.company_id=v.company_id and a.source_id=v.source_id and a.line_key=l.line_key)
    or exists(select 1 from private.stockflow_economic_instrument_billings b where b.company_id=v.company_id and b.source_id=v.source_id and b.line_key=l.line_key)
    or exists(select 1 from private.stockflow_economic_cost_links c join private.stockflow_economic_source_lines cl on cl.id=c.purchase_line_id join private.stockflow_economic_source_vouchers cv on cv.id=cl.voucher_id where cv.company_id=v.company_id and cv.source_id=v.source_id and cl.line_key=l.line_key))) from private.stockflow_economic_source_lines l join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where not v.cancelled and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision) and (v.kind<>'sale' or (l.quantity=1 and l.net_sales_paise>=5000000) or exists(select 1 from private.stockflow_economic_targets kept where kept.company_id=v.company_id and kept.customer_source_id=v.customer_source_id))),'[]'::jsonb) end,
  'sourceDocumentExclusionCount',(select count(*) from private.stockflow_economic_source_vouchers v where v.kind='non_economic' and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)),
  'sourceDocumentExclusions',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('sourceId',v.source_id,'revision',v.source_revision::text,'date',v.business_date,'voucherType',v.evidence->>'voucherType','reason',v.evidence->>'exclusionReason','cancelled',v.cancelled) order by v.business_date desc,v.source_id) from (select v.* from private.stockflow_economic_source_vouchers v where v.kind='non_economic' and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision) order by v.business_date desc,v.source_id limit 100) v),'[]'::jsonb) end,
  'ledger',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('amount_paise',e.amount_paise::text)) from (select * from private.stockflow_economic_events order by recorded_at desc,id desc limit 500) e),'[]'::jsonb) end,
  'expectationHistory',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'targetId',e.target_id,'effectiveFrom',e.effective_from,'monthlyRevenuePaise',e.monthly_revenue_paise::text,'monthlyGpPaise',e.monthly_gp_paise::text,'reason',e.reason,'actor',e.created_by,'recordedAt',e.recorded_at,'items',(select jsonb_agg(to_jsonb(i)||jsonb_build_object('expected_unit_price_paise',i.expected_unit_price_paise::text,'expected_unit_cost_paise',i.expected_unit_cost_paise::text)) from private.stockflow_economic_expectation_items i where i.expectation_id=e.id))) from private.stockflow_economic_expectations e),'[]'::jsonb) end,
  'policy',jsonb_build_object('attractiveMonths',policy.attractive_months,'reviewMonths',policy.review_months,'exceptionMonths',policy.exception_months,'forecastWindowMonths',policy.forecast_window_months,'watchRevenuePercent',policy.watch_revenue_percent,'criticalRevenuePercent',policy.critical_revenue_percent),
  'customers',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'city',city,'tallyIdentities',coalesce((select jsonb_agg(jsonb_build_object('companyId',i.company_id,'customerSourceId',i.source_id)) from private.stockflow_economic_customer_identities i where i.customer_id=stockflow_customers.id),'[]'::jsonb)) order by name) from private.stockflow_customers where active),'[]'::jsonb) end,
  'installations',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.item_name,'serialNumber',i.serial_number,'customerName',coalesce(o.customer_name,historical_customer.name),
  'instrumentId',i.instrument_id,
  'modelId',(select m.model_id from private.stockflow_instruments m where m.id=i.instrument_id),
  'movedFrom',(select coalesce(previous_order.customer_name,previous_customer.name)
   from private.stockflow_equipment_installations previous
   left join private.stockflow_orders previous_order on previous_order.id=previous.order_id
   left join private.stockflow_customers previous_customer on previous_customer.id=previous.customer_id
   where previous.instrument_id=i.instrument_id and previous.id<>i.id and previous.status='completed'
    and (coalesce(previous.installed_on,previous.completed_at::date),previous.completed_at)
      < (coalesce(i.installed_on,i.completed_at::date),i.completed_at)
   order by coalesce(previous.installed_on,previous.completed_at::date) desc,previous.completed_at desc
   limit 1)) order by i.completed_at desc) from private.stockflow_equipment_installations i left join private.stockflow_orders o on o.id=i.order_id left join private.stockflow_customers historical_customer on historical_customer.id=i.customer_id where i.status='completed'),'[]'::jsonb) end,
  'mappings',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',id,'companyId',company_id,'modelId',model_id,'productId',product_id,'targetId',target_id,'effect',effect,'effectiveFrom',effective_from,'effectiveTo',effective_to,'reason',reason) order by recorded_at desc) from private.stockflow_economic_mappings),'[]'::jsonb) end,
  'exceptions',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('sourceId',v.source_id||':'||l.line_key,'sourceLineId',l.id,'productId',l.product_id,'date',v.business_date,'netSalesPaise',sum(r.revenue_paise)::text,'status',r.status,'reason',r.reason) x
    from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where r.run_id=run and r.status not in ('verified','instrument_billing') and r.reason is distinct from 'no_verified_compatible_placement' group by v.source_id,l.id,v.business_date,r.status,r.reason
    union all select jsonb_build_object('sourceId','Customer '||v.customer_source_id,'productId',count(*)::text||' sales lines','date',max(v.business_date),'netSalesPaise',sum(r.revenue_paise)::text,'status','unattributed','reason','no_verified_compatible_placement','lineCount',count(*))
    from private.stockflow_economic_results r join private.stockflow_economic_source_lines l on l.id=r.source_line_id join private.stockflow_economic_source_vouchers v on v.id=l.voucher_id where r.run_id=run and r.status not in ('verified','instrument_billing') and r.reason='no_verified_compatible_placement' group by v.company_id,v.customer_source_id
    union all select jsonb_build_object('sourceId',coalesce(source_id,'import'),'productId','','date',private.stockflow_economic_business_date(recorded_at),'netSalesPaise','0','status','import_rejected','reason',reason,'voucherNumber',evidence->>'sourceReference','voucherType',evidence->>'voucherType','voucherDate',evidence->>'date','detail',evidence->>'error','kind',evidence->>'kind') from private.stockflow_economic_import_exceptions e where e.id = any(open_exception_ids)
   ) errors),'[]'::jsonb) end,
  'leakage',case when p_summary then '[]'::jsonb else private.stockflow_economic_leakage(run,period_from,period_to) end,
  'caseHistory',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'caseId',coalesce(cl.case_id,a.entity_id),'action',a.action,'actor',a.actor,'recordedAt',a.recorded_at,'payload',a.payload) order by a.recorded_at desc,a.id desc) from (select * from private.stockflow_economic_audit where action in ('create_case','update_case','claim_recovery') order by recorded_at desc,id desc limit 200) a left join private.stockflow_leakage_recovery_claims cl on a.action='claim_recovery' and cl.id=a.entity_id),'[]'::jsonb) end,
  'caseHistoryTruncated',(select count(*)>200 from private.stockflow_economic_audit where action in ('create_case','update_case','claim_recovery')),
  'cases',case when p_summary then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'targetId',c.target_id,'title',c.title,'evaluation',c.evaluation,'reason',c.reason,'primaryReason',c.primary_reason,'reasonCodes',c.reason_codes,'confidence',c.confidence,'evidenceReference',c.evidence_reference,'status',c.status,'owner',c.owner,'dueDate',c.due_date,'action',c.action,'outcome',c.outcome,'version',c.version,'potentialRevenuePaise',c.potential_revenue_paise::text,'potentialGpPaise',c.potential_gp_paise::text,
    'recoveredRevenuePaise',(private.stockflow_economic_case_recovery(c.id,run)->>'revenuePaise'),
    'recoveredGpPaise',(private.stockflow_economic_case_recovery(c.id,run)->>'gpPaise'),
    'recoveryReviewRequired',c.status in ('recovered','partially_recovered') and coalesce((private.stockflow_economic_case_recovery(c.id,run)->>'revenuePaise')::numeric,0)<=0
  ) order by c.created_at desc) from private.stockflow_leakage_cases c),'[]'::jsonb) end
 );
end$$;

-- The speed migration and FOC patch revoke all four roles; no direct grants.
revoke all on function private.stockflow_economic_workspace_detail_slim(text[]) from public, anon, authenticated, service_role;

-- Route view 'detail_slim' in the gateway. The get_instrument_economics branch lives in the
-- innermost original gateway (renamed to ..._before_data_checks by 20261206110000; the later
-- wrappers only intercept their own actions). Exact-substring, count-checked, fail closed.
do $gateway$
declare
 gateway text;
 piece text;
 check_old constant text := $a$if coalesce(p_payload->>'view','full') not in ('summary','detail','full') then$a$;
 check_new constant text := $a$if coalesce(p_payload->>'view','full') not in ('summary','detail','detail_slim','full') then$a$;
 route_old constant text := $a$  if p_payload->>'view'='detail' then return private.stockflow_economic_workspace_detail(roles); end if;$a$;
 route_new constant text := $a$  if p_payload->>'view'='detail_slim' then return private.stockflow_economic_workspace_detail_slim(roles); end if;
  if p_payload->>'view'='detail' then return private.stockflow_economic_workspace_detail(roles); end if;$a$;
begin
 gateway := replace(pg_get_functiondef('public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)'::regprocedure),chr(13),'');
 foreach piece in array array[check_old, route_old] loop
  if (length(gateway)-length(replace(gateway,piece,'')))/length(piece)<>1 then
   raise exception 'Unexpected economics read branch; stop slim detail migration: %',left(piece,60);
  end if;
 end loop;
 gateway := replace(replace(gateway,check_old,check_new),route_old,route_new);
 execute gateway;
end $gateway$;
revoke all on function public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb) from public,anon,authenticated;

commit;
