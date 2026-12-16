import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// Test-only read-only migration evidence checker.
import { pricingReleasePreflight } from '../pricing-release-preflight.mjs';

const directory = new URL('../../supabase/migrations/', import.meta.url);
const current = JSON.parse(readFileSync(new URL('../../supabase/migration-history-map.json', import.meta.url), 'utf8'));
current.migrations.push({
  localFile: '20270304090000_order_kpi_gateway.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270304090000_order_kpi_gateway.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305090000_balance_orders.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305090000_balance_orders.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305100000_balance_order_read_model.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305100000_balance_order_read_model.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305110000_balance_order_kpi.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305110000_balance_order_kpi.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305120000_balance_order_attention.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305120000_balance_order_attention.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305130000_balance_split_reason.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305130000_balance_split_reason.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
current.migrations.push({
  localFile: '20270305140000_backlog_filter.sql',
  localSha256: createHash('sha256').update(readFileSync(new URL('../../supabase/migrations/20270305140000_backlog_filter.sql', import.meta.url), 'utf8').replace(/\r/g, '').trim(), 'utf8').digest('hex'),
  status: 'not_deployed',
  remoteVersion: null,
  remoteSha256: null,
});
// Keep the historical 185-migration scenarios separate from the current live cutover.
const original = structuredClone(current);
for (const entry of original.migrations) {
  if (entry.remoteVersion && entry.remoteVersion > '20261106083351') {
    Object.assign(entry, { status: 'not_deployed', remoteVersion: null, remoteSha256: null });
  }
}
const source = new Map(readdirSync(fileURLToPath(directory)).filter((name) => name.endsWith('.sql')).map((name) => [name, readFileSync(new URL(name, directory), 'utf8')]));

const releaseOrder = (result: { deployed: { localFile: string }[]; pending: string[] }) => [...result.deployed.map((entry) => entry.localFile), ...result.pending];

describe('read-only pricing release preflight', () => {
  it('replays split reason and backlog filter after attention, each before its SQL test', () => {
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    let previous = runner.indexOf("Write-Output 'PASS: balance order attention'");
    expect(previous).toBeGreaterThan(-1);
    for (const [migration, test, label] of [
      ['20270305130000_balance_split_reason.sql', 'balance_split_reason.sql', 'balance split reason'],
      ['20270305140000_backlog_filter.sql', 'balance_backlog_filter.sql', 'balance backlog filter'],
    ]) {
      expect(runner).toContain("$salesNames += '" + migration + "'");
      expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(migration);
      const invocation = "Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '" + migration + "'),'-f',(Join-Path $repository 'supabase/tests/" + test + "'))";
      expect(runner).toContain(invocation + "\n  Write-Output 'PASS: " + label + "'");
      expect(runner.indexOf(invocation)).toBeGreaterThan(previous);
      previous = runner.indexOf("Write-Output 'PASS: " + label + "'");
    }
  });
  it('applies the balance order read model after balance orders and before its SQL test', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270305100000_balance_order_read_model.sql';
    expect(result.pending.slice(-6)).toEqual(['20270305090000_balance_orders.sql', name, '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-6)).toEqual(['supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20270305090000_balance_orders.sql'\n  $salesNames += '" + name + "'");
    expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(name);
    const invocation = "Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '" + name + "'))";
    const coreInvocation = "Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305090000_balance_orders.sql'))";
    const testInvocation = "Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/balance_order.sql'))";
    expect(runner).toContain(coreInvocation + "\n  " + invocation + "\n  Write-Output 'PASS: balance order read model'\n  " + testInvocation + "\n  Write-Output 'PASS: balance orders'");
    expect(runner.indexOf(invocation)).toBeLessThan(runner.indexOf("'supabase/tests/balance_order.sql'"));
    // Historical catalog tests run before balance columns and must retain the old projections.
    expect(runner.indexOf("'supabase/tests/catalog_source_version.sql'")).toBeLessThan(runner.indexOf(invocation));
  });
  it('registers balance orders after order KPI and applies its migration before its SQL test', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270305090000_balance_orders.sql';
    expect(result.pending.slice(-7)).toEqual(['20270304090000_order_kpi_gateway.sql', name, '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-6)).toEqual(['supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20270304090000_order_kpi_gateway.sql'\n  $salesNames += '" + name + "'");
    expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(name);
    const invocation = "Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '" + name + "'))";
    expect(runner).toContain(invocation);
    expect(runner).toContain("Write-Output 'PASS: order KPI gateway'\n  " + invocation);
    expect(runner.indexOf(invocation)).toBeLessThan(runner.indexOf("'supabase/tests/balance_order.sql'"));
  });
  it('registers account tiers last and captures its catalog before migration and test in one session', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270303090000_account_tiers.sql';
    expect(result.pending.slice(-9)).toEqual(['20270302090000_economic_payback_trend.sql', name, '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-8)).toEqual(['supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(name);
    const capture = `create temp table pg_temp.account_tiers_preapply as
select p.proname::text as name,p.oid,replace(pg_get_functiondef(p.oid),chr(13),'') as definition,
 p.proacl as acl,p.proowner as owner,p.proconfig as config
from pg_proc p where p.oid in (
 'public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb)'::regprocedure,
 'public.stockflow_customer_map_gateway(text,text,text,jsonb)'::regprocedure,
 'public.stockflow_accounts_gateway(text,text,text,jsonb)'::regprocedure,
 'private.stockflow_mask_account_money(jsonb)'::regprocedure,
 'public.stockflow_customer_tier_gateway(text,text,text,jsonb)'::regprocedure);`;
    expect(runner).toContain("$accountTiersBaselineSql = @'\n" + capture + "\n'@");
    const invocation = runner.split('\n').find(line => line.includes("(Join-Path $work '" + name + "')"))!;
    expect(invocation).toContain("'-c',$accountTiersBaselineSql,'-f',(Join-Path $work '" + name + "'),'-f',(Join-Path $repository 'supabase/tests/account_tiers.sql')");
    expect(runner.indexOf(invocation)).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: economic payback trend'"));
    const fixture = readFileSync(new URL('../../supabase/tests/account_tiers.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('pg_temp.account_tiers_preapply');
    expect(fixture.trim()).toMatch(/rollback;$/);
  });
  it('registers payback before account tiers and captures its baseline before migration and test in one session', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270302090000_economic_payback_trend.sql';
    expect(result.pending.at(-9)).toBe(name);
    expect(result.sqlTests.at(-8)).toBe('supabase/tests/economic_payback_trend.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(name);
    const fixture = readFileSync(new URL('../../supabase/tests/economic_payback_trend.sql', import.meta.url), 'utf8').replace(/\r/g, '');
    const capture = fixture.split('\n').slice(2, 5).map(line => line.slice(3)).join('\n');
    expect(runner).toContain("$paybackBaselineSql = @'\n" + capture + "\n'@");
    const invocation = runner.split('\n').find(line => line.includes("(Join-Path $work '" + name + "')"))!;
    expect(invocation).toContain("'-c',$paybackBaselineSql,'-f',(Join-Path $work '" + name + "'),'-f',(Join-Path $repository 'supabase/tests/economic_payback_trend.sql')");
    expect(runner.indexOf(invocation)).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: economic results compaction'"));
    expect(fixture.trim()).toMatch(/rollback;$/);
  });
  it('registers last bought after lab size segments and preserves the account read contract', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270226090000_growth_account_last_bought.sql';
    expect(result.pending.slice(-14)).toEqual(['20270225090000_lab_size_segments.sql', '20270226090000_growth_account_last_bought.sql', '20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-15)).toEqual(['supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const sql = source.get(name)!.replace(/\r/g, '');
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    const guard = "if to_regprocedure('private.stockflow_growth_account_read(date,uuid)') is null then";
    expect(sql).toContain(guard);
    expect(sql).toContain("raise exception 'Missing private.stockflow_growth_account_read(date,uuid)';");
    expect(sql.indexOf(guard)).toBeLessThan(sql.indexOf('create or replace function'));
    expect(sql).toContain('create or replace function private.stockflow_growth_account_read(p_today date,p_customer uuid)');
    expect(sql).toContain('revoke all on function private.stockflow_growth_account_read(date,uuid) from public,anon,authenticated,service_role;');
    expect(sql).not.toMatch(/stockflow_growth_account_gateway|grant |alter role/i);
    const body = (text: string) => text.replace(/\r/g, '').split('language sql stable security definer')[1].split('$$;')[0];
    // Removing only the last-purchase additions must recover the exact original body.
    const identityFilter = " and exists(select 1 from identities i where i.company_id=v.company_id and i.source_id=v.customer_source_id)";
    const latestIdentityFilter = "\n" + identityFilter + "\n and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)";
    expect(body(sql).split(latestIdentityFilter).length - 1).toBe(2);
    const withoutDates = body(sql)
      .replaceAll(latestIdentityFilter, "\n and not exists(select 1 from private.stockflow_economic_source_vouchers n where n.company_id=v.company_id and n.source_id=v.source_id and n.source_revision>v.source_revision)")
      .replace('select v.business_date,v.kind,l.net_sales_paise', 'select v.business_date,l.net_sales_paise')
      .replace(",\n max(business_date) filter(where kind='sale' and net_sales_paise>0) last_bought_on", '')
      .replaceAll(",'lastBoughtOn',s.last_bought_on", '');
    expect(withoutDates).toBe(body(source.get('20270207100000_growth_account_read.sql')!));
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.split('\n').find(line => line.includes('if ($migration.Name -in @('))).toContain(name);
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: lab size by segment"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/growth_account_last_bought.sql')")).toBeGreaterThan(apply);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_account_last_bought.sql', import.meta.url), 'utf8');
    for (const check of ['LB-1', 'LB-2', 'LB-3', 'LB-4']) expect(fixture).toContain('PASS ' + check);
    expect(fixture.trim()).toMatch(/rollback;$/);
  });
  it('registers reconciliation single pass after growth account last bought as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270227090000_reconciliation_single_pass.sql';
    expect(result.pending.slice(-13)).toEqual(['20270226090000_growth_account_last_bought.sql', name, '20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-14)).toEqual(['supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("(Join-Path $repository 'supabase/tests/growth_account_last_bought.sql')"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/reconciliation_single_pass.sql')")).toBeGreaterThan(apply);
    const fixture = readFileSync(new URL('../../supabase/tests/reconciliation_single_pass.sql', import.meta.url), 'utf8');
    expect(fixture.trim()).toMatch(/rollback;$/);
  });
  it('registers stock daily history and economic results compaction in order as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const stock = '20270228090000_stock_daily_history.sql';
    const economics = '20270301090000_economic_results_compaction.sql';
    expect(result.pending.slice(-11)).toEqual([stock, economics, '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-12)).toEqual(['supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    for (const name of [stock, economics]) {
      expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)).toMatchObject({ status: 'not_deployed', remoteVersion: null, remoteSha256: null });
      expect(source.get(name)!.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    }
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + stock + "'");
    expect(runner).toContain("$salesNames += '" + economics + "'");
    const stockApply = runner.indexOf("(Join-Path $work '" + stock + "')");
    const economicsApply = runner.indexOf("(Join-Path $work '" + economics + "')");
    expect(economicsApply).toBeGreaterThan(stockApply);
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/stock_daily_history.sql')")).toBeGreaterThan(stockApply);
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/economic_results_compaction.sql')")).toBeGreaterThan(economicsApply);
    for (const fixturePath of ['../../supabase/tests/stock_daily_history.sql', '../../supabase/tests/economic_results_compaction.sql']) {
      expect(readFileSync(new URL(fixturePath, import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
    }
  });
  it('registers lab size by segment after the economics item class as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270225090000_lab_size_segments.sql';
    expect(result.pending.at(-14)).toBe(name);
    expect(result.pending.at(-15)).toBe('20270224100000_economic_item_class.sql');
    expect(result.sqlTests.slice(-16)).toEqual(['supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const sql = source.get(name)!;
    expect(sql).toContain('create table private.stockflow_lab_mix_report_specials (');
    expect(sql).toContain('create function private.stockflow_lab_segment_suggestions(p_customer uuid)');
    expect(sql).toContain("revoke all on function private.stockflow_record_lab_profile(text,text[],jsonb) from public,anon,authenticated,service_role;");
    expect(sql).toContain("revoke all on function private.stockflow_add_lab_special_test(text,text[],jsonb) from public,anon,authenticated,service_role;");
    expect(sql).toContain("raise exception 'Unexpected accounts gateway anchor: %',old_text;");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: economics item class (economic_item_class.sql) and patched workspace reads'"));
    const check = runner.indexOf("(Join-Path $repository 'supabase/tests/lab_size_segments.sql')");
    expect(check).toBeGreaterThan(apply);
    for (const earlier of ['lab_mix_reports.sql', 'lab_size_reports.sql', 'lab_size_specials.sql', 'brand_prospects.sql', 'wallet_special_tests.sql', 'wallet_test_volume.sql']) {
      expect(runner.indexOf("(Join-Path $repository 'supabase/tests/" + earlier + "')", check)).toBeGreaterThan(check);
    }
  });
  it('registers the economics item class after the coverage period fix as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270224100000_economic_item_class.sql';
    expect(result.pending.at(-15)).toBe(name);
    expect(result.pending.at(-16)).toBe('20270224090000_economic_coverage_period.sql');
    expect(result.sqlTests.slice(-17)).toEqual(['supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const sql = source.get(name)!;
    expect(sql).toContain('create function private.stockflow_economic_item_class(p_company text,p_product_id text,p_name text) returns text');
    expect(sql).toContain("raise exception 'Expected exactly one catalog products expression in %, found %'");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: economics coverage period (economic_coverage_period.sql, economic_covered_segments.sql)'"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/economic_item_class.sql')")).toBeGreaterThan(apply);
  });
  it('registers the economics coverage period fix after week visits as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270224090000_economic_coverage_period.sql';
    expect(result.pending.at(-16)).toBe(name);
    expect(result.pending.at(-17)).toBe('20270223100000_week_visits.sql');
    expect(result.sqlTests.slice(-18)).toEqual(['supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const sql = source.get(name)!;
    expect(sql).toContain('v.business_date>=p_from and v.business_date<p_to');
    expect(sql).toContain('e.evidence_sales_date is null or (e.evidence_sales_date>=p_from and e.evidence_sales_date<p_to)');
    expect(sql).toContain('revoke all on function private.stockflow_economic_covered(text,date,date,uuid) from public,anon,authenticated,service_role;');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: week visits (week_visits.sql)'"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/economic_coverage_period.sql')")).toBeGreaterThan(apply);
  });
  it('registers the week visits read after the instrument upgrade watch as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270223100000_week_visits.sql';
    expect(result.pending.at(-17)).toBe(name);
    expect(result.pending.at(-18)).toBe('20270223090000_instrument_watch.sql');
    expect(result.sqlTests.slice(-18)).toEqual(['supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;\s*notify pgrst,'reload schema';$/);
    expect(sql).not.toMatch(/create or replace function|alter table|drop /i);
    expect(sql).toContain('revoke all on function public.stockflow_week_gateway(text,text,text,jsonb) from public,anon,authenticated,service_role;');
    expect(sql).toContain('grant execute on function public.stockflow_week_gateway(text,text,text,jsonb) to service_role;');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: instrument upgrade watch (instrument_watch.sql)'"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/week_visits.sql')")).toBeGreaterThan(apply);
  });
  it('registers the instrument upgrade watch after PO auto-link as not deployed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270223090000_instrument_watch.sql';
    expect(result.pending.at(-18)).toBe(name);
    expect(result.pending.at(-19)).toBe('20270222090000_po_auto_link.sql');
    expect(result.sqlTests.slice(-20)).toEqual(['supabase/tests/po_auto_link.sql', 'supabase/tests/instrument_watch.sql', 'supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const sql = source.get(name)!;
    expect(sql).not.toContain('stockflow_contract_window_gateway');
    expect(sql).toContain("cron.schedule('stockflow-instrument-signal-scan','0 21 * * *'");
    expect(sql).toContain('grant execute on function public.stockflow_instrument_watch_gateway(text,text,text,jsonb) to service_role;');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: PO auto-link (po_auto_link.sql) and patched PO receipt readers'"));
    expect(runner.indexOf("(Join-Path $repository 'supabase/tests/instrument_watch.sql')")).toBeGreaterThan(apply);
  });
  it('registers pending PO auto-link after the live deferred commands hotfix', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270222090000_po_auto_link.sql';
    expect(result.pending.at(-19)).toBe(name);
    expect(releaseOrder(result).at(-20)).toBe('20270221140000_economics_deferred_commands.sql');
    expect(result.sqlTests.slice(-20)).toEqual(['supabase/tests/po_auto_link.sql', 'supabase/tests/instrument_watch.sql', 'supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: letterhead ids'"));
  });
  it('registers deferred commands, their replay and a single-transaction cron command', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221140000_economics_deferred_commands.sql';
    expect(result.deployed.find((entry) => entry.localFile === name)?.remoteVersion).toBe('20261212144526');
    expect(result.sqlTests.at(-21)).toBe('supabase/tests/economics_deferred_commands.sql');
    const migration = source.get(name)!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(migration).toContain('defer_commands boolean not null default false');
    expect(migration).not.toMatch(/set defer_commands\s*=\s*true/);
    expect(migration).toContain("set transaction isolation level repeatable read; set local statement_timeout='120s'; select private.stockflow_run_pending_economic_rebuild();");
    expect(migration).toContain('delete from private.stockflow_economic_rebuild_requests where id=any(ids)');
    expect(migration).toContain('exception when serialization_failure then');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: letterhead ids'"));
    expect(runner).toContain('supabase/tests/economics_deferred_commands.sql');
    const fixture = readFileSync(new URL('../../supabase/tests/economics_deferred_commands.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('begin isolation level repeatable read;');
    expect(fixture).toContain('rollback;');
    expect(fixture).toContain("public.dblink_connect('ec_worker'");
  });
  it('registers letterhead ids after clear test orders', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221130000_letterhead_ids.sql';
    expect(result.deployed.find((entry) => entry.localFile === name)?.remoteVersion).toBe('20261210070638');
    expect(releaseOrder(result).at(-22)).toBe('20270221120000_clear_test_orders.sql');
    expect(result.sqlTests.slice(-23)).toEqual(['supabase/tests/clear_test_orders.sql', 'supabase/tests/letterhead_ids.sql', 'supabase/tests/economics_deferred_commands.sql', 'supabase/tests/po_auto_link.sql', 'supabase/tests/instrument_watch.sql', 'supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;\s*notify pgrst, 'reload schema';$/);
    expect(sql.toLowerCase()).not.toContain('create or replace function public.stockflow_letterhead_gateway');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: clear test orders'"));
    expect(runner.indexOf('supabase/tests/letterhead_ids.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf("Write-Output 'PASS: letterhead ids'")).toBeGreaterThan(runner.indexOf('supabase/tests/letterhead_ids.sql'));
    expect(readFileSync(new URL('../../supabase/tests/letterhead_ids.sql', import.meta.url), 'utf8').trim()).toMatch(/^begin;[\s\S]*rollback;$/);
  });
  it('registers clear test orders after usage events', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221120000_clear_test_orders.sql';
    expect(result.deployed.find((entry) => entry.localFile === name)?.remoteVersion).toBe('20261210070632');
    expect(releaseOrder(result).at(-23)).toBe('20270221110000_usage_events.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(sql.toLowerCase()).not.toContain('alter ');
    expect(sql.toLowerCase()).not.toContain('create table');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Write-Output 'PASS: clear test orders'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("Write-Output 'PASS: usage events'"));
    expect(runner.indexOf('supabase/tests/clear_test_orders.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('supabase/tests/role_money_sweep.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/clear_test_orders.sql'));
    expect(readFileSync(new URL('../../supabase/tests/clear_test_orders.sql', import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
  });
  it('registers usage events after go-live daily', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221110000_usage_events.sql';
    expect(result.deployed.find((entry) => entry.localFile === name)?.remoteVersion).toBe('20261210070623');
    expect(releaseOrder(result).at(-24)).toBe('20270221100000_go_live_daily.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(sql).not.toContain('alter function');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("Write-Output 'PASS: usage events'");
    expect(runner.indexOf('supabase/tests/usage_events.sql')).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(runner.indexOf('supabase/tests/role_money_sweep.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/usage_events.sql'));
    expect(readFileSync(new URL('../../supabase/tests/usage_events.sql', import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
  });
  it('registers the accounts money mask after the growth account read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221090000_accounts_money_mask.sql';
    expect(releaseOrder(result).at(-25)).toBe(name);
    expect(releaseOrder(result).at(-26)).toBe('20270207100000_growth_account_read.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(sql).toContain('rename to stockflow_accounts_gateway_before_money_mask');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Write-Output 'PASS: accounts money mask'");
    expect(runner.indexOf('supabase/tests/accounts_money_mask.sql')).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(readFileSync(new URL('../../supabase/tests/accounts_money_mask.sql', import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
  });
  it('registers the go-live daily read last with the role money sweep', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270221100000_go_live_daily.sql';
    expect(releaseOrder(result).at(-24)).toBe(name);
    expect(result.sqlTests.slice(-26)).toEqual([
      'supabase/tests/accounts_money_mask.sql',
      'supabase/tests/go_live_daily.sql',
      'supabase/tests/usage_events.sql',
      'supabase/tests/clear_test_orders.sql',
      'supabase/tests/letterhead_ids.sql', 'supabase/tests/economics_deferred_commands.sql',
      'supabase/tests/po_auto_link.sql',
      'supabase/tests/instrument_watch.sql',
      'supabase/tests/week_visits.sql',
      'supabase/tests/economic_coverage_period.sql',
      'supabase/tests/economic_item_class.sql',
      'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql',
      'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql',
      'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql',
    ]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(sql.match(/create function /g)).toHaveLength(2);
    expect(sql).not.toContain('alter function');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Write-Output 'PASS: go-live daily'");
    expect(runner).toContain("Write-Output 'PASS: role money sweep");
    expect(runner.indexOf('supabase/tests/go_live_daily.sql')).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    for (const fixture of ['go_live_daily', 'role_money_sweep']) {
      expect(readFileSync(new URL('../../supabase/tests/' + fixture + '.sql', import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
    }
  });
  it('registers the dedicated growth account read and rolled-back fixture', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270207100000_growth_account_read.sql';
    expect(releaseOrder(result).at(-26)).toBe(name);
    expect(result.sqlTests.at(-27)).toBe('supabase/tests/growth_account_read.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const sql = source.get(name)!;
    expect(sql.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(sql).toContain('stockflow_growth_account_gateway');
    expect(sql).not.toContain('stockflow_growth_gateway(');
    expect(sql.match(/create function /g)).toHaveLength(2);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Write-Output 'PASS: growth account read'");
    expect(runner.indexOf('supabase/tests/growth_account_read.sql')).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(readFileSync(new URL('../../supabase/tests/growth_account_read.sql', import.meta.url), 'utf8').trim()).toMatch(/rollback;$/);
  });
  it('registers opportunity outcomes India date patch and source test', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270131130000_opportunity_outcomes_ist_date.sql';
    expect(releaseOrder(result).at(-27)).toBe(name);
    expect(result.sqlTests.at(-28)).toBe('supabase/tests/opportunity_outcomes_ist_date.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql'");
    const test = readFileSync(new URL('../../supabase/tests/opportunity_outcomes_ist_date.sql', import.meta.url), 'utf8');
    expect(test.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers slim detail targets after the open-exceptions patch', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270131120000_economics_detail_slim_targets.sql';
    expect(releaseOrder(result).at(-28)).toBe(name);
    expect(result.sqlTests.at(-29)).toBe('supabase/tests/economics_detail_slim_targets.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    const guard = `do $guard$
begin
 if md5(replace(pg_get_functiondef('private.stockflow_economic_workspace_detail(text[])'::regprocedure),chr(13),'')) <> '32a9a52c78682fde1b7f95272fc6f840' then
  raise exception 'workspace_detail is not the expected version; re-derive the slim detail from the live definition';
 end if;
end $guard$;`;
    expect(migration.replace(/\r/g, '')).toContain(guard);
    expect(migration.indexOf('do $guard$')).toBeGreaterThan(migration.indexOf('begin;'));
    expect(migration.indexOf('end $guard$;')).toBeLessThan(migration.indexOf('create function'));
    expect(migration).not.toContain('rename to');
    expect(migration).not.toContain('before_slim');
    expect(migration).toContain('create function private.stockflow_economic_workspace_detail_slim(p_roles text[])');
    expect(migration).not.toContain('create function private.stockflow_economic_workspace_detail(');
    expect(migration).not.toContain('revoke all on function private.stockflow_economic_workspace_detail(text[])');
    // Additive gateway routing: exact-substring, count-checked, fail closed.
    expect(migration).toContain("public.stockflow_economics_gateway_before_data_checks(text,text,text,jsonb)'::regprocedure");
    expect(migration).toContain("not in ('summary','detail','detail_slim','full') then");
    expect(migration).toContain("if p_payload->>'view'='detail_slim' then return private.stockflow_economic_workspace_detail_slim(roles); end if;");
    expect(migration).toContain("raise exception 'Unexpected economics read branch; stop slim detail migration");
    expect(migration).toContain("'targets','[]'::jsonb");
    expect(migration).toContain("'targetExtras',coalesce(jsonb_agg(jsonb_build_object('id',t.id,");
    expect(migration).toContain('order by t.name,t.id');
    expect(migration).toContain('open_exception_ids bigint[];');
    expect(migration.match(/import_exception_open\(/g)).toHaveLength(1);
    expect(migration).toContain('from private.stockflow_economic_targets t join private.stockflow_customers c on c.id=t.customer_id;');
    expect(migration).not.toContain('stockflow_economic_workspace_read');
    expect(migration).not.toContain('stockflow_economic_covered(');
    for (const cte of ['owned_totals', 'window_events', 'event_owners', 'trailing_totals', 'facts', 'enriched', 'reviewed', 'forecast_ready', 'projected']) {
      expect(migration).not.toMatch(new RegExp('\\b' + cte + ' as(?: materialized)?\\('));
    }
    expect(migration).toContain('revoke all on function private.stockflow_economic_workspace_detail_slim(text[]) from public, anon, authenticated, service_role;');
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270131110000_economics_detail_open_exceptions_once.sql','" + name + "','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: detail open exceptions computed once'));
    expect(runner.indexOf('supabase/tests/economics_detail_slim_targets.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('supabase/tests/economics_candidate_rebuild.sql')).toBeGreaterThan(apply);
    const fixture = readFileSync(new URL('../../supabase/tests/economics_detail_slim_targets.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture.match(/stockflow_rebuild_instrument_economics\(/g)).toHaveLength(1);
    expect(fixture).toContain("array['management','accounts']");
    expect(fixture).toContain("new_read-'targets'-'targetExtras'-'sourceLines'-'exceptions'=old_read-'targets'-'sourceLines'-'exceptions'");
    expect(fixture).toContain("new_read->'sourceLines'='[]'::jsonb and new_read->'exceptions'='[]'::jsonb");
    expect(migration).toContain("'sourceLines','[]'::jsonb,");
    expect(migration).toContain("'exceptions','[]'::jsonb,");
    expect(fixture).not.toContain('before_slim');
    expect(fixture).toContain("'{\"view\":\"detail_slim\"}'");
  });

  it('registers detail open exceptions once after deterministic read ordering', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270131110000_economics_detail_open_exceptions_once.sql';
    expect(releaseOrder(result).at(-29)).toBe(name);
    expect(result.sqlTests.at(-30)).toBe('supabase/tests/economics_detail_open_once.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain('open_exception_ids bigint[];');
    expect(migration).toContain('Expected exactly two detail import exception filter anchors');
    expect(migration).toContain('Expected exactly one detail import_exception_open call after patch');
    expect(migration).not.toContain('stockflow_economic_workspace_read');
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf("(Join-Path $work '20270131100000_economics_read_deterministic_order.sql')"));
    expect(runner.indexOf('supabase/tests/economics_detail_open_once.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('supabase/tests/economics_candidate_rebuild.sql')).toBeGreaterThan(apply);
    expect(readFileSync(new URL('../../supabase/tests/economics_detail_open_once.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });

  it('registers deterministic full-read ordering before the candidate rebuild replay', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270131100000_economics_read_deterministic_order.sql';
    expect(releaseOrder(result).at(-30)).toBe(name);
    expect(result.sqlTests).not.toContain('supabase/tests/economics_read_deterministic_order.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    const foundation = source.get('20261007180000_instrument_economics_foundation.sql')!;
    for (const table of ['instrument_billings', 'acquisition_links']) {
      const ddl = foundation.split('create table private.stockflow_economic_' + table + ' (')[1].split(');')[0];
      expect(ddl).toMatch(/target_id uuid primary key/);
      expect(ddl).not.toMatch(/\bid uuid/);
    }
    expect(migration).toContain('order by b.target_id) from private.stockflow_economic_instrument_billings b');
    expect(migration).toContain('order by a.target_id) from private.stockflow_economic_acquisition_links a');
    expect(migration).toContain('order by t.name,a.target_id)');
    expect(migration).toContain("pg_get_functiondef('private.stockflow_economic_leakage(uuid,date,date)'::regprocedure)");
    expect(migration).toContain('Expected exactly one leakage ordering anchor');
    expect(migration).toContain('order by target_id,product_id,base_unit,segment_from,segment_to,id,gaps::text');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: errored voucher exclusion'));
    expect(runner.indexOf('supabase/tests/economics_candidate_rebuild.sql')).toBeGreaterThan(apply);
  });
  it('registers the errored voucher exclusion after per-instrument health with a fail-closed patch', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270124100000_errored_voucher_exclusion.sql';
    expect(releaseOrder(result).at(-31)).toBe(name);
    expect(result.sqlTests.at(-31)).toBe('supabase/tests/errored_voucher_exclusion.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_economic_errored_voucher_exclusions');
    expect(migration).toContain('Expected one incomplete-voucher anchor');
    expect(migration).toContain('pg_get_functiondef');
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: health per instrument'));
    expect(runner.indexOf('supabase/tests/errored_voucher_exclusion.sql')).toBeGreaterThan(apply);
    expect(readFileSync(new URL('../../supabase/tests/errored_voucher_exclusion.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });
  it('registers per-instrument health after quarterly lab tiers with a fail-closed patch', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270117130000_health_per_instrument.sql';
    expect(releaseOrder(result).at(-32)).toBe(name);
    expect(result.sqlTests.at(-32)).toBe('supabase/tests/health_per_instrument.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain('r.target_id is null');
    expect(migration).toContain('pg_get_functiondef');
    expect(migration).toContain('raise exception');
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: lab tiers quarterly'));
    expect(runner.indexOf('supabase/tests/health_per_instrument.sql')).toBeGreaterThan(apply);
    expect(readFileSync(new URL('../../supabase/tests/health_per_instrument.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });
  it('registers quarterly lab tiers after customer tiers and keeps the read body', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270117120000_lab_tiers_quarterly.sql';
    expect(releaseOrder(result).at(-33)).toBe(name);
    expect(result.sqlTests.at(-33)).toBe('supabase/tests/lab_tiers_quarterly.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain("date_trunc('quarter'");
    expect(migration).toContain("interval '3 months'");
    expect(migration).toContain("pg_advisory_xact_lock(hashtext('stockflow-lab-tiers-refresh'))");
    expect(migration).not.toMatch(/function private\.stockflow_compute_lab_tiers/);
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: customer tiers'));
    expect(runner.indexOf('supabase/tests/lab_tiers_quarterly.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: lab tiers quarterly')).toBeGreaterThan(runner.indexOf('supabase/tests/lab_tiers_quarterly.sql'));
    expect(readFileSync(new URL('../../supabase/tests/lab_tiers_quarterly.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the order-visible customer tiers gateway after go-live adoption', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270117110000_customer_tiers.sql';
    expect(releaseOrder(result).slice(-35)).toEqual(['20270117100000_go_live_adoption.sql', name, '20270117120000_lab_tiers_quarterly.sql', '20270117130000_health_per_instrument.sql', '20270124100000_errored_voucher_exclusion.sql', '20270131100000_economics_read_deterministic_order.sql', '20270131110000_economics_detail_open_exceptions_once.sql', '20270131120000_economics_detail_slim_targets.sql', '20270131130000_opportunity_outcomes_ist_date.sql', '20270207100000_growth_account_read.sql', '20270221090000_accounts_money_mask.sql', '20270221100000_go_live_daily.sql', '20270221110000_usage_events.sql', '20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql']);
    expect(result.sqlTests.slice(-35, -33)).toEqual(['supabase/tests/go_live_adoption.sql', 'supabase/tests/customer_tiers.sql']);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_role_can_read_order(v_email, v_roles, o.created_by_email)');
    expect(migration).toContain("set statement_timeout to '5s'");
    expect(migration).not.toMatch(/paise|alter function|rename to/i);
    const changed = new Map(source);
    changed.set(name, migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270117100000_go_live_adoption.sql','" + name + "','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: go-live adoption'));
    expect(runner.indexOf('supabase/tests/customer_tiers.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: customer tiers')).toBeGreaterThan(runner.indexOf('supabase/tests/customer_tiers.sql'));
    expect(readFileSync(new URL('../../supabase/tests/customer_tiers.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });
  it('registers go-live adoption after FOC', () => {
    const result = pricingReleasePreflight(current, source);
    expect(result.deployed.find(entry => entry.localFile === '20270110110000_foc_cost_charged.sql')?.remoteVersion).toBe('20261127140500');
    expect(releaseOrder(result).at(-35)).toBe('20270117100000_go_live_adoption.sql');
    expect(result.sqlTests.at(-35)).toBe('supabase/tests/go_live_adoption.sql');
    const migration = source.get('20270117100000_go_live_adoption.sql')!;
    expect(migration).toContain('stockflow_economics_gateway_before_go_live');
    expect(migration).toContain('get_go_live');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === '20270117100000_go_live_adoption.sql')?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set('20270117100000_go_live_adoption.sql', migration + '\nselect 1;');
    expect(() => pricingReleasePreflight(original, changed)).toThrow('Migration hash changed: 20270117100000_go_live_adoption.sql');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20270117100000_go_live_adoption.sql'");
    const apply = runner.indexOf("(Join-Path $work '20270117100000_go_live_adoption.sql')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: foc cost charged'));
    expect(runner.indexOf('supabase/tests/go_live_adoption.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: go-live adoption')).toBeGreaterThan(runner.indexOf('supabase/tests/go_live_adoption.sql'));
    expect(readFileSync(new URL('../../supabase/tests/go_live_adoption.sql', import.meta.url), 'utf8').trimEnd()).toMatch(/rollback;$/);
  });
  it('registers FOC cost charged immediately after economic delta upload', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270110110000_foc_cost_charged.sql';
    const sqlTest = 'supabase/tests/foc_cost_charged.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270110100000_economic_delta_upload.sql')?.remoteVersion).toBe('20261127140455');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140500');
    expect(result.sqlTests.slice(-37, -35)).toEqual(['supabase/tests/economic_delta_upload.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270110100000_economic_delta_upload.sql','" + name + "','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: economic delta upload'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: foc cost charged')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    expect(migration).toContain("'cost charged'");
    expect(migration).toContain("'freeCostPaise'");
    expect(migration).toContain('Expected one FOC status anchor');
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).not.toMatch(/update\s+private\.stockflow_economic_source_/i);
  });
  it('registers economic delta upload immediately after lab tiers', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270110100000_economic_delta_upload.sql';
    const sqlTest = 'supabase/tests/economic_delta_upload.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103180000_lab_tiers.sql')?.remoteVersion).toBe('20261127140450');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140455');
    expect(result.sqlTests.slice(-38, -36)).toEqual(['supabase/tests/lab_tiers.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103180000_lab_tiers.sql','" + name + "','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: lab tiers'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: economic delta upload')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_00_expand_economic_delta');
    expect(migration).toContain('Expected two complete-window omission id anchors');
    expect(migration).toContain('Expected one evidence cap anchor');
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).not.toMatch(/update\s+private\.stockflow_economic_source_/i);
  });
  it('registers lab tiers immediately after growth new labs', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103180000_lab_tiers.sql';
    const sqlTest = 'supabase/tests/lab_tiers.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103170000_growth_new_labs.sql')?.remoteVersion).toBe('20261127140445');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140450');
    expect(result.sqlTests.slice(-39, -37)).toEqual(['supabase/tests/growth_new_labs.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103170000_growth_new_labs.sql','" + name + "','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: growth new labs'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: lab tiers')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_growth_gateway_before_lab_tiers');
    expect(migration).toContain("stockflow-lab-tiers-refresh','35 21 * * *'");
    expect(migration).toContain('execute function private.stockflow_economic_exception_ack_append_only()');
    expect(migration).toContain("set statement_timeout to '20s'");
    const prior = source.get('20270103170000_growth_new_labs.sql')!.replace(/\r/g, '');
    expect(migration).toContain(prior.slice(prior.indexOf('  select secret_sha256 into hash'), prior.indexOf('  return private.stockflow_growth_new_labs_read')));
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).not.toMatch(/update\s+private\.stockflow_economic_source_/i);
  });
  it('registers growth new labs immediately after item demand estimates', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103170000_growth_new_labs.sql';
    const sqlTest = 'supabase/tests/growth_new_labs.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103160000_item_demand_estimates.sql')?.remoteVersion).toBe('20261127140442');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140445');
    expect(result.sqlTests.slice(-40, -38)).toEqual(['supabase/tests/item_demand_estimates.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103160000_item_demand_estimates.sql','" + name + "','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: item demand estimates'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: growth new labs')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!.replace(/\r/g, '');
    const cohorts = source.get('20270103140000_growth_cohorts.sql')!.replace(/\r/g, '');
    expect(migration).toContain(cohorts.slice(cohorts.indexOf('sale_latest as materialized ('), cohorts.indexOf('), history as (')));
    expect(migration).toContain(cohorts.slice(cohorts.indexOf('  select secret_sha256 into hash'), cohorts.indexOf('  if jsonb_typeof(p_payload)')));
    expect(migration).toContain('stockflow_growth_gateway_before_new_labs');
    expect(migration).toContain("set statement_timeout to '20s'");
    expect(migration).toContain('private.stockflow_growth_integer_paise(jsonb_build_object(');
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).not.toMatch(/update\s+private\.stockflow_economic_source_/i);
  });
  it('registers item demand estimates immediately after reorder point', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103160000_item_demand_estimates.sql';
    const sqlTest = 'supabase/tests/item_demand_estimates.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103150000_reorder_point.sql')?.remoteVersion).toBe('20261127140438');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140442');
    expect(result.sqlTests.slice(-41, -39)).toEqual(['supabase/tests/reorder_point.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103150000_reorder_point.sql','" + name + "','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: reorder point'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: item demand estimates')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_requirements_gateway_before_item_estimates');
    expect(migration).toContain('execute function private.stockflow_economic_exception_ack_append_only()');
    expect(migration).toContain("array['administrator','management']");
    expect(migration).toContain('left join estimates e on e.item_key=d.item_key and f.is_new');
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers reorder point immediately after growth cohorts', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103150000_reorder_point.sql';
    const sqlTest = 'supabase/tests/reorder_point.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103140000_growth_cohorts.sql')?.remoteVersion).toBe('20261127140434');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140438');
    expect(result.sqlTests.slice(-42, -40)).toEqual(['supabase/tests/growth_cohorts.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103140000_growth_cohorts.sql','" + name + "','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: growth cohorts'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: reorder point')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!.replace(/\r/g, '');
    const prior = source.get('20261217100000_reorder_check.sql')!.replace(/\r/g, '');
    expect(migration).toContain(prior.slice(prior.indexOf('with policy as ('), prior.indexOf('), steady as (')));
    expect(migration).toContain('percentile_cont(0.95)');
    expect(migration).toContain('generate_series(0,179)');
    expect(migration).toContain('held<=reorder_point');
    expect(migration).toContain('language sql stable security definer set search_path=pg_catalog,private,public,extensions');
    expect(migration).toContain('revoke all on function private.stockflow_reorder_check(date) from public,anon,authenticated,service_role;');
    expect(migration).not.toContain('stockflow_requirements_gateway');
    expect(migration).not.toContain("'target'");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers growth cohorts immediately after voucher exclusions', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103140000_growth_cohorts.sql';
    const sqlTest = 'supabase/tests/growth_cohorts.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103130000_voucher_exclusions.sql')?.remoteVersion).toBe('20261127140430');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140434');
    expect(result.sqlTests.slice(-43, -41)).toEqual(['supabase/tests/voucher_exclusions.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103130000_voucher_exclusions.sql','" + name + "','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: omission scope against voucher exclusions'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: growth cohorts')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    const lapsing = source.get('20261201110000_growth_lapsing_labs.sql')!.replace(/\r/g, '');
    const sales = lapsing.slice(lapsing.indexOf('sale_latest as materialized ('), lapsing.indexOf('), positive_sales as ('));
    expect(migration.replace(/\r/g, '')).toContain(sales);
    expect(migration).toContain('stockflow_growth_gateway_before_cohorts');
    expect(migration).toContain("set statement_timeout to '20s'");
    expect(migration).toContain("array['administrator','management']");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers voucher exclusions immediately after import exception hygiene', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103130000_voucher_exclusions.sql';
    const sqlTest = 'supabase/tests/voucher_exclusions.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103120000_import_exception_hygiene.sql')?.remoteVersion).toBe('20261127140426');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140430');
    expect(result.sqlTests.slice(-44, -42)).toEqual(['supabase/tests/import_exception_hygiene.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain('PASS: omission scope against voucher exclusions');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103120000_import_exception_hygiene.sql','" + name + "','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: import exception hygiene'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner.indexOf('PASS: voucher exclusions')).toBeGreaterThan(runner.indexOf(sqlTest));
    const migration = source.get(name)!;
    const importer = source.get('20261007181000_instrument_economic_import_and_rebuild.sql')!.replace(/\r/g, '');
    const anchors = [...migration.matchAll(/old_text:=\$old\$([\s\S]*?)\$old\$;/g)].map(match => match[1]);
    expect(anchors).toHaveLength(2);
    for (const anchor of anchors) expect(importer.split(anchor), anchor).toHaveLength(2);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(2);
    expect(migration).toContain('owner_excluded_v1');
    expect(migration).toContain('stockflow_economics_gateway_before_voucher_exclusions');
    expect(migration).toContain("set statement_timeout='20s'");
    expect(migration).toContain("array['administrator','management']");
    const edge = readFileSync(new URL('../../supabase/functions/stockflow-orders/index.ts', import.meta.url), 'utf8');
    expect(edge.split('\n').find(line => line.startsWith('const economicActions ='))).toContain("'exclude_accounting_only_sale'");
    expect(edge).not.toContain("readActions.add('exclude_accounting_only_sale')");
    const client = readFileSync(new URL('../../lib/order-gateway.ts', import.meta.url), 'utf8');
    expect(client).toContain("| 'exclude_accounting_only_sale'");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers import exception hygiene immediately after the item forecast trial', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103120000_import_exception_hygiene.sql';
    const sqlTest = 'supabase/tests/import_exception_hygiene.sql';
    expect(result.deployed.find(entry => entry.localFile === '20270103100000_item_forecast_trial.sql')?.remoteVersion).toBe('20261127140422');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140426');
    expect(result.sqlTests.slice(-45, -43)).toEqual(['supabase/tests/item_forecast_trial.sql', sqlTest]);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103100000_item_forecast_trial.sql','" + name + "','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: voucher lookup indexes'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain("Write-Output 'PASS: import exception hygiene'");
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_economics_gateway_before_exception_acks');
    expect(migration).toContain('ff35ef0318676ffbbee5abfb51ab5e2b');
    expect(migration).toContain("set statement_timeout='20s'");
    const edge = readFileSync(new URL('../../supabase/functions/stockflow-orders/index.ts', import.meta.url), 'utf8');
    expect(edge.split('\n').find(line => line.startsWith('const economicActions ='))).toContain("'acknowledge_economic_exceptions'");
    expect(edge).not.toContain("readActions.add('acknowledge_economic_exceptions')");
    const client = readFileSync(new URL('../../lib/order-gateway.ts', import.meta.url), 'utf8');
    expect(client).toContain("| 'acknowledge_economic_exceptions'");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the item forecast trial immediately after PO quantity corrections', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103100000_item_forecast_trial.sql';
    const sqlTest = 'supabase/tests/item_forecast_trial.sql';
    const changed = new Map(source);
    changed.set(name, source.get(name)! + '\nselect 1;');
    expect(() => pricingReleasePreflight(current, changed)).toThrow('Migration hash changed: ' + name);
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140422');
    expect(result.deployed.find(entry => entry.localFile === '20270103090000_po_quantity_corrections.sql')?.remoteVersion).toBe('20261127140417');
    expect(result.sqlTests.at(-45)).toBe(sqlTest);
    expect(result.sqlTests.at(-46)).toBe('supabase/tests/po_quantity_corrections.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20270103090000_po_quantity_corrections.sql','" + name + "','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    // The runner re-runs this test after the PO auto-link migration; compare with the earlier run only.
    expect(apply).toBeGreaterThan(runner.lastIndexOf('supabase/tests/po_tally_receipts.sql', runner.indexOf("(Join-Path $work '20270222090000_po_auto_link.sql')")));
    expect(apply).toBeGreaterThan(runner.indexOf('PASS: PO Tally receipts against quantity corrections schema'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain('PASS: item forecast trial');
  });
  it('registers the deployed voucher lookup indexes hotfix', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261130175000_voucher_lookup_indexes.sql';
    expect(result.pending).not.toContain(name);
    expect(result.sqlTests).toContain('supabase/tests/voucher_lookup_indexes.sql');
    const entry = current.migrations.find((entry: { localFile: string }) => entry.localFile === name);
    expect(entry?.status).toBe('exact_normalized_match');
    expect(entry?.remoteVersion).toBe('20261126061559');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("Write-Output 'PASS: voucher lookup indexes'");
  });
  it('registers PO quantity corrections immediately after the data and speed report', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20270103090000_po_quantity_corrections.sql';
    const sqlTest = 'supabase/tests/po_quantity_corrections.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140417');
    expect(result.deployed.find(entry => entry.localFile === '20261227130000_data_speed_report.sql')?.remoteVersion).toBe('20261127140409');
    expect(result.sqlTests.at(-46)).toBe(sqlTest);
    expect(result.sqlTests.at(-47)).toBe('supabase/tests/data_speed_report.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'20261227130000_data_speed_report.sql','" + name + "','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('supabase/tests/data_speed_report.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain('PASS: PO quantity corrections');
    expect(runner.lastIndexOf('supabase/tests/po_tally_receipts.sql')).toBeGreaterThan(apply);
    expect(runner.indexOf('supabase/tests/supplier_purchase_orders.sql')).toBeGreaterThan(apply);
  });
  it('registers the data and speed report after the economics cost review read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261227130000_data_speed_report.sql';
    const sqlTest = 'supabase/tests/data_speed_report.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140409');
    expect(result.deployed.find(entry => entry.localFile === '20261227120000_economic_cost_review.sql')?.remoteVersion).toBe('20261127140313');
    expect(result.sqlTests.at(-47)).toBe(sqlTest);
    expect(result.sqlTests.at(-48)).toBe('supabase/tests/economic_cost_review.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'" + name + "','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('supabase/tests/economic_cost_review.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain('PASS: data and speed report, window maths, exceptions, snapshot and access');
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_economics_gateway_before_speed_report');
    expect(migration).toContain("set statement_timeout='20s'");
    expect(migration).toContain("'stockflow-speed-snapshot','55 20 * * 0'");
    expect(migration).toContain('language sql immutable');
    expect(migration).toContain('language plpgsql volatile security definer');
    const edge = readFileSync(new URL('../../supabase/functions/stockflow-orders/index.ts', import.meta.url), 'utf8');
    expect(edge.split('\n').find(line => line.startsWith('const economicActions ='))).toContain("'get_data_speed_report'");
    expect(edge).toContain("readActions.add('get_data_speed_report');");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the economics cost review read after the economics products read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261227120000_economic_cost_review.sql';
    const sqlTest = 'supabase/tests/economic_cost_review.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140313');
    expect(result.deployed.find(entry => entry.localFile === '20261227110000_economic_products_read.sql')?.remoteVersion).toBe('20261127140308');
    expect(result.sqlTests.at(-48)).toBe(sqlTest);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'" + name + "','20261227130000_data_speed_report.sql','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('supabase/tests/economic_products_read.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain('PASS: economics cost review and line refs reads, scope, parity and access');
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_economics_gateway_before_cost_review');
    expect(migration).toContain("r.target_id is not null and r.status='cost_unavailable' and r.cost_paise is null");
    expect(migration).toContain("set statement_timeout='20s'");
    const edge = readFileSync(new URL('../../supabase/functions/stockflow-orders/index.ts', import.meta.url), 'utf8');
    for (const action of ['get_economic_cost_review', 'get_economic_line_refs']) {
      expect(edge.split('\n').find(line => line.startsWith('const economicActions ='))).toContain("'" + action + "'");
      expect(edge).toContain("readActions.add('" + action + "');");
    }
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });

  it('registers the economics products read after the economics line reads', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261227110000_economic_products_read.sql';
    const sqlTest = 'supabase/tests/economic_products_read.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140308');
    expect(result.deployed.find(entry => entry.localFile === '20261227100000_economic_line_reads.sql')?.remoteVersion).toBe('20261127140302');
    expect(result.sqlTests.at(-49)).toBe(sqlTest);
    expect(result.sqlTests.at(-50)).toBe('supabase/tests/economic_line_reads.sql');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'" + name + "','20261227120000_economic_cost_review.sql','20261227130000_data_speed_report.sql','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    const apply = runner.indexOf("(Join-Path $work '" + name + "')");
    expect(apply).toBeGreaterThan(runner.indexOf('supabase/tests/economic_line_reads.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(apply);
    expect(runner).toContain('PASS: economics products read, latest names, filters and access');
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_economics_gateway_before_products');
    expect(migration).toContain("set statement_timeout='20s'");
    const lineRead = source.get('20261227100000_economic_line_reads.sql')!;
    const wordsBuilder = lineRead.split('\n').find(line => line.includes("select array_agg('%'||replace"))!;
    expect(migration.replace(/\r/g, '').split('\n')).toContain(wordsBuilder.replace(/\r$/, ''));
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the economics line reads after the economics read speed', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261227100000_economic_line_reads.sql';
    const sqlTest = 'supabase/tests/economic_line_reads.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127140302');
    expect(result.deployed.find(entry => entry.localFile === '20261227090000_economics_read_speed.sql')?.remoteVersion).toBe('20261127135222');
    expect(result.sqlTests.at(-50)).toBe(sqlTest);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'" + name + "','20261227110000_economic_products_read.sql','20261227120000_economic_cost_review.sql','20261227130000_data_speed_report.sql','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf('supabase/tests/economics_read_speed.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(runner).toContain('PASS: economics line reads, filters, paging, exceptions and access');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(source.get(name)).toContain('stockflow_economics_gateway_before_line_reads');
    expect(source.get(name)).toContain("set statement_timeout='20s'");
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain('get_economic_exceptions');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the economics read speed after the growth period profit', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261227090000_economics_read_speed.sql';
    const sqlTest = 'supabase/tests/economics_read_speed.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135222');
    expect(result.deployed.find(entry => entry.localFile === '20261220110000_growth_period_profit.sql')?.remoteVersion).toBe('20261127135151');
    expect(result.sqlTests.at(-51)).toBe(sqlTest);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("'" + name + "','20261227100000_economic_line_reads.sql','20261227110000_economic_products_read.sql','20261227120000_economic_cost_review.sql','20261227130000_data_speed_report.sql','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf('supabase/tests/growth_period_profit.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(runner).toContain('PASS: economics read speed parity, ownership set and privileges');
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    for (const hash of ['a905a56040342ffa75d92713ba2d961d', 'a0f40fc9c3de4378643a259fe51439f3', '089ed11cc35532fab8a31e6a50ea26db']) {
      expect(migration).toContain(hash);
    }
    expect(migration).toContain('stockflow_economic_workspace_read_before_speed');
    expect(migration).toContain('stockflow_economic_workspace_detail_before_speed');
    expect(migration).toContain('if occurrences<>expected_count then');
    expect(migration).toContain('revoke all on function %s from public, anon, authenticated, service_role');
    const fixture = readFileSync(new URL('../../' + sqlTest, import.meta.url), 'utf8');
    expect(fixture).toContain('stockflow_economic_workspace_detail_before_speed');
    expect(fixture).toContain("set local statement_timeout='120s'");
    expect(fixture).toContain("set local lock_timeout='10s'");
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the growth period profit after the growth period labs', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261220110000_growth_period_profit.sql';
    const sqlTest = 'supabase/tests/growth_period_profit.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135151');
    expect(result.deployed.find(entry => entry.localFile === '20261220100000_growth_period_labs.sql')?.remoteVersion).toBe('20261127135146');
    expect(result.sqlTests.at(-52)).toBe(sqlTest);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf('supabase/tests/growth_period_labs.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(source.get(name)).toContain('stockflow_growth_gateway_before_period_profit');
    expect(source.get(name)).toContain('stockflow_growth_costed_lines_window');
    expect(source.get(name)).toContain('statement_timeout');
  });
  it('registers the growth period labs after the growth period', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261220100000_growth_period_labs.sql';
    const sqlTest = 'supabase/tests/growth_period_labs.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135146');
    expect(result.deployed.find(entry => entry.localFile === '20261220090000_growth_period.sql')?.remoteVersion).toBe('20261127135142');
    expect(result.sqlTests.at(-53)).toBe(sqlTest);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf('supabase/tests/growth_period.sql'));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(source.get(name)).toContain('stockflow_growth_gateway_before_period_labs');
    expect(source.get(name)).toContain('statement_timeout');
  });
  it('registers the growth period read after the idle buyers', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261220090000_growth_period.sql';
    const sqlTest = 'supabase/tests/growth_period.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135142');
    expect(result.deployed.find(entry => entry.localFile === '20261217110000_idle_buyers.sql')?.remoteVersion).toBe('20261127135138');
    expect(result.sqlTests.at(-54)).toBe(sqlTest);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(runner.indexOf("(Join-Path $work '" + name + "')")).toBeGreaterThan(runner.indexOf("(Join-Path $work '20261217110000_idle_buyers.sql')"));
    expect(runner.indexOf(sqlTest)).toBeGreaterThan(runner.indexOf("(Join-Path $work '" + name + "')"));
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(source.get(name)).toContain('stockflow_growth_gateway_before_period');
    expect(source.get(name)).toContain('statement_timeout');
  });
  it('registers the idle buyers read after the reorder check', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261217110000_idle_buyers.sql';
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135138');
    expect(result.deployed.find(entry => entry.localFile === '20261217100000_reorder_check.sql')?.remoteVersion).toBe('20261127135133');
    expect(result.sqlTests.at(-55)).toBe('supabase/tests/idle_buyers.sql');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain(name);
    expect(runner).toContain('supabase/tests/idle_buyers.sql');
    expect(source.get(name)).toContain('stockflow_requirements_gateway_before_idle_buyers');
    expect(source.get(name)).not.toContain('rate');
  });
  it('registers the reorder check after late purchase orders', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261217100000_reorder_check.sql';
    const sqlTest = 'supabase/tests/reorder_check.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135133');
    expect(result.deployed.find(entry => entry.localFile === '20261217090000_late_pos.sql')?.remoteVersion).toBe('20261127135128');
    expect(result.sqlTests.at(-56)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/late_pos.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(source.get(name)).toContain('stockflow_requirements_gateway_before_reorder_check');
    expect(source.get(name)).not.toContain('rate');
  });
  it('registers the late purchase orders read after the idle stock speed fix', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261217090000_late_pos.sql';
    const sqlTest = 'supabase/tests/late_pos.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135128');
    expect(result.deployed.find(entry => entry.localFile === '20261216110000_idle_stock_speed.sql')?.remoteVersion).toBe('20261127135124');
    expect(result.sqlTests.at(-57)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/idle_stock_speed.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(source.get(name)).toContain('stockflow_requirements_gateway_before_late_pos');
    expect(source.get(name)).not.toContain('rate');
  });
  it('registers the idle stock speed fix after the stock item detail', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261216110000_idle_stock_speed.sql';
    const sqlTest = 'supabase/tests/idle_stock_speed.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135124');
    expect(result.deployed.find(entry => entry.localFile === '20261216100000_stock_item_detail.sql')?.remoteVersion).toBe('20261127135120');
    expect(result.sqlTests.at(-58)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/stock_item_detail.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(source.get(name)).toContain('sale_lines as materialized');
    expect(source.get(name)).not.toContain('buyerCount');
  });
  it('registers the stock item detail after the stock on-PO read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261216100000_stock_item_detail.sql';
    const sqlTest = 'supabase/tests/stock_item_detail.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135120');
    expect(result.deployed.find(entry => entry.localFile === '20261216090000_stock_on_po.sql')?.remoteVersion).toBe('20261127135114');
    expect(result.sqlTests.at(-59)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/stock_on_po.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(source.get(name)).toContain('stockflow_requirements_gateway_before_item_detail');
    expect(source.get(name)).toContain("array['administrator','management']");
  });
  it('registers the stock on-PO read after the letterhead extras', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261216090000_stock_on_po.sql';
    const sqlTest = 'supabase/tests/stock_on_po.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135114');
    expect(result.deployed.find(entry => entry.localFile === '20261215100000_letterhead_extras.sql')?.remoteVersion).toBe('20261127135109');
    expect(result.sqlTests.at(-60)).toBe(sqlTest);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain(sqlTest);
    expect(source.get(name)).toContain('stockflow_requirements_gateway_before_on_po');
    expect(source.get(name)).not.toContain('rate');
  });
  it('registers the letterhead extras after the growth declining labs', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261215100000_letterhead_extras.sql';
    const sqlTest = 'supabase/tests/letterhead_extras.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135109');
    expect(result.deployed.find(entry => entry.localFile === '20261215090000_growth_declining_labs.sql')?.remoteVersion).toBe('20261127135105');
    expect(result.sqlTests.at(-61)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/growth_declining_labs.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository '" + sqlTest + "'))");
    const migration = source.get(name)!;
    expect(migration).toContain('begin_stockflow_command');
    expect(migration).toContain('set_letterhead_extras');
    expect(migration).toContain('stockflow_letterhead_extras_events');
  });
  it('registers the growth declining labs after the company letterhead', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261215090000_growth_declining_labs.sql';
    const sqlTest = 'supabase/tests/growth_declining_labs.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135105');
    expect(result.deployed.find(entry => entry.localFile === '20261214100000_company_letterhead.sql')?.remoteVersion).toBe('20261127135100');
    expect(result.sqlTests.at(-62)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/company_letterhead.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository '" + sqlTest + "'))");
    const migration = source.get(name)!;
    expect(migration).toContain("raise exception 'Unexpected growth declining seam'");
    expect(migration).toContain("'statement_timeout=20s'=any(proconfig)");
    expect(migration).not.toMatch(/\b(insert into|update|delete from)\s+private\./i);
  });
  it('registers the company letterhead after the unlinked PO receipts read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261214100000_company_letterhead.sql';
    const sqlTest = 'supabase/tests/company_letterhead.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135100');
    expect(result.deployed.find(entry => entry.localFile === '20261214090000_unlinked_po_receipts.sql')?.remoteVersion).toBe('20261127135055');
    expect(result.sqlTests.at(-63)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/unlinked_po_receipts.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository '" + sqlTest + "'))");
  });
  it('registers the unlinked PO receipts read after the observed price changes read', () => {
    const result = pricingReleasePreflight(current, source);
    const name = '20261214090000_unlinked_po_receipts.sql';
    const sqlTest = 'supabase/tests/unlinked_po_receipts.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261127135055');
    expect(result.deployed.find(entry => entry.localFile === '20261213090000_observed_price_changes.sql')?.remoteVersion).toBe('20261122091936');
    expect(result.sqlTests.at(-64)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/observed_price_changes.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository '" + sqlTest + "'))");
  });
  it('registers the observed price changes read after the idle stock read', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261213090000_observed_price_changes.sql';
    const sqlTest = 'supabase/tests/observed_price_changes.sql';
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(result.pending.at(-65)).toBe(name);
    expect(result.pending.at(-66)).toBe('20261206120000_idle_stock.sql');
    expect(result.sqlTests.at(-65)).toBe(sqlTest);
    expect(result.sqlTests.indexOf(sqlTest)).toBe(result.sqlTests.indexOf('supabase/tests/idle_stock.sql') + 1);
    expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(runner).toContain("$salesNames += '" + name + "'");
    expect(runner).toContain("Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository '" + sqlTest + "'))");
  });
  it('registers train 29 Nov Growth reads after the prune schedule with their SQL checks', () => {
    const result = pricingReleasePreflight(original, source);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    const names = [
      '20261201090000_growth_target_margin_lift.sql',
      '20261201100000_growth_detail_by_tally_item.sql',
      '20261201110000_growth_lapsing_labs.sql',
    ];
    const sqlTests = [
      'supabase/tests/growth_target_margin_lift.sql',
      'supabase/tests/growth_detail_by_tally_item.sql',
      'supabase/tests/growth_lapsing_labs.sql',
    ];
    expect(result.pending.at(-73)).toBe('20261130200000_economic_prune_schedule.sql');
    expect(result.pending.at(-72)).toBe(names[0]);
    expect(result.pending.at(-71)).toBe(names[1]);
    expect(result.pending.at(-70)).toBe(names[2]);
    for (const [index, name] of names.entries()) {
      expect(current.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
      const previous = index === 0 ? 'supabase/tests/economic_prune_schedule.sql' : sqlTests[index - 1];
      expect(result.sqlTests.indexOf(sqlTests[index])).toBe(result.sqlTests.indexOf(previous) + 1);
      expect(runner).toContain("$salesNames += '" + name + "'");
      expect(runner).toContain(sqlTests[index]);
    }
  });
  it('registers train 6 Dec Stock, Pricing and Accounts reads after the lapsing labs read', () => {
    const result = pricingReleasePreflight(original, source);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    const names = [
      '20261206090000_stock_cover.sql',
      '20261206100000_price_outcomes.sql',
      '20261206110000_data_checks.sql',
      '20261206120000_idle_stock.sql',
    ];
    const sqlTests = [
      'supabase/tests/stock_cover.sql',
      'supabase/tests/price_outcomes.sql',
      'supabase/tests/data_checks.sql',
      'supabase/tests/idle_stock.sql',
    ];
    for (let index = 0; index < names.length; index++) {
      expect(result.pending.at(-69 + index)).toBe(names[index]);
      const previous = index === 0 ? 'supabase/tests/growth_lapsing_labs.sql' : sqlTests[index - 1];
      expect(result.sqlTests.indexOf(sqlTests[index])).toBe(result.sqlTests.indexOf(previous) + 1);
      expect(runner).toContain("$salesNames += '" + names[index] + "'");
      expect(runner).toContain("'" + sqlTests[index] + "'");
      expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === names[index])?.status).toBe('not_deployed');
    }
  });
it('registers billed-below after margin with guarded read-only dispatch', () => {
    const name = '20261129180000_growth_billed_below.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-88)).toBe(name);
    expect(result.pending.at(-89)).toBe('20261129170000_growth_margin.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    expect(result.sqlTests.indexOf('supabase/tests/growth_billed_below.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_margin.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129170000_growth_margin.sql'\n  $salesNames += '20261129180000_growth_billed_below.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('growth_billed_below.sql')).toBe(tests.indexOf('growth_margin.sql') + 1);
    const migration = source.get(name)!;
    expect(migration).toContain("p_action='get_growth_billed_below'");
    expect(migration).toContain('/length(anchor)<>1');
    expect(migration).toContain('revoke all on function private.stockflow_growth_billed_below(date,jsonb) from public,anon,authenticated,service_role');
    expect(migration).not.toMatch(/\b(insert into|update|delete from)\s+private\./i);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_billed_below.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS growth billed below B1-B9');
    expect(fixture).toContain('rollback;');
  });
  it('registers price cards after billed-below with guarded read-only dispatch', () => {
    const name = '20261129190000_growth_price_cards.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-87)).toBe(name);
    expect(result.pending.at(-88)).toBe('20261129180000_growth_billed_below.sql');
    expect(result.sqlTests.indexOf('supabase/tests/growth_price_cards.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_billed_below.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129180000_growth_billed_below.sql'\n  $salesNames += '20261129190000_growth_price_cards.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('growth_price_cards.sql')).toBe(tests.indexOf('growth_billed_below.sql') + 1);
    const migration = source.get(name)!;
    expect(migration).toContain('private.stockflow_growth_price_cards(p_today)');
    expect(migration).not.toMatch(/\b(insert into|update|delete from)\s+private\./i);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_price_cards.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS growth price cards P1-P13');
    expect(fixture).toContain('rollback;');
  });
  it('registers Growth margin after item kinds and includes its SQL check', () => {
    const name = '20261129170000_growth_margin.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-89)).toBe(name);
    expect(result.pending.at(-90)).toBe('20261129160000_growth_item_kind.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    expect(result.sqlTests.indexOf('supabase/tests/growth_margin.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_item_kind.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129160000_growth_item_kind.sql'\n  $salesNames += '20261129170000_growth_margin.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('growth_margin.sql')).toBe(tests.indexOf('growth_item_kind.sql') + 1);
    const migration = source.get(name)!;
    expect(migration).toContain("p_action='get_growth_margin'");
    expect(migration).toContain("p_action='get_growth_margin_detail'");
    expect(migration).toContain('private.stockflow_growth_costed_lines(p_today)');
    expect(migration).toContain("/length(anchor)<>1");
    expect(migration).not.toMatch(/\b(insert into|update|delete from) private\.stockflow_customer_product_prices/i);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_margin.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('get_growth_margin');
    expect(fixture).toContain('get_growth_margin_detail');
    expect(fixture).toContain('PASS growth margin M1-M12');
  });
  it('registers item kinds after GP and guards every gateway and GP patch', () => {
    const name = '20261129160000_growth_item_kind.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-90)).toBe(name);
    expect(result.pending.at(-91)).toBe('20261129150000_growth_gp.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    expect(result.sqlTests.indexOf('supabase/tests/growth_item_kind.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_gp.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129150000_growth_gp.sql'\n  $salesNames += '20261129160000_growth_item_kind.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('growth_item_kind.sql')).toBe(tests.indexOf('growth_gp.sql') + 1);
    expect(runner).toContain('create table public.test_growth_item_kind_before');
    const migration = source.get(name)!.replace(/\r/g, '');
    const anchors = [...migration.matchAll(/old_text:=\$old\$([\s\S]*?)\$old\$;\n new_text:=\$new\$([\s\S]*?)\$new\$/g)];
    expect(anchors).toHaveLength(12);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(anchors.length);
    let gateway = source.get('20261116100000_brand_mapping.sql')!.replace(/\r/g, '');
    let gp = source.get('20261129150000_growth_gp.sql')!.replace(/\r/g, '');
    for (const [index, [, before, after]] of anchors.entries()) {
      if (index < 4) {
        expect(gateway.split(before), before).toHaveLength(2);
        gateway = gateway.replace(before, after);
      } else {
        expect(gp.split(before), before).toHaveLength(2);
        gp = gp.replace(before, after);
      }
    }
    expect(migration).toContain('prevent_business_delete()');
    expect(migration).toContain('prevent_immutable_pricing_update()');
    expect(migration).toContain('enable row level security');
    expect(migration).toContain('private.begin_stockflow_command(v_actor,p_action,v_key,p_payload)');
    expect(migration).toContain('private.finish_stockflow_command(v_actor,p_action,v_key,p_payload,v_id,v_result)');
    expect(migration).toContain("p_payload-array['requestId','companyId','productId','kind','reason']");
    expect(migration).toContain("v_roles&&array['administrator','management']");
    expect(migration).toContain('i.average_cost_paise>=2500000');
    expect(migration).toContain("'companyId',sk.company_id,'productId',sk.product_id,'autoKind',sk.auto_kind");
    expect(migration).toContain("case when k.average_cost_paise>=2500000 then 'instrument' else 'consumable' end auto_kind");
    expect(migration).not.toMatch(/create or replace function private\.stockflow_economic_|update private\.stockflow_economic_|delete from private\.stockflow_economic_/i);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_item_kind.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS growth item kind K1-K8');
    expect(fixture).toContain('pg_temp.before_gp');
    expect(fixture).toContain('pg_temp.before_gateway');
    expect(fixture).toContain("array['companyId','productId','autoKind','kind','kindSource']");
    expect(fixture).toContain('rollback;');
  });
  it('registers private Growth GP after tree lists with a single additive read seam', () => {
    const name = '20261129150000_growth_gp.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-91)).toBe(name);
    expect(result.pending.at(-92)).toBe('20261129140000_growth_inbox.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    expect(result.sqlTests.indexOf('supabase/tests/growth_gp.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_inbox.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129140000_growth_inbox.sql'\n  $salesNames += '20261129150000_growth_gp.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('growth_gp.sql')).toBe(tests.indexOf('growth_tree_lists.sql') + 1);
    const migration = source.get(name)!;
    const anchor = migration.match(/anchor text:='((?:[^']|'')*)';/)![1].replace(/''/g, "'");
    const read = source.get('20261129110000_growth_read.sql')!.replace(
      'return result||jsonb_build_object',
      "return result||(private.stockflow_growth_p1b_model(p_today)-'labs'-'purchases')||jsonb_build_object",
    );
    expect(read.split(anchor)).toHaveLength(2);
    expect(migration.match(/\/length\(anchor\)<>1/g)).toHaveLength(1);
    expect(migration).toContain("pg_get_functiondef('private.stockflow_growth_read(date,text[])'::regprocedure)");
    expect(migration).toContain('average_purchase_cost_to_date');
    expect(migration).toContain('partition by company_id,product_id,unit');
    expect(migration).toContain("order by business_date,(kind='purchase') desc range between unbounded preceding and current row");
    expect(migration).toContain('revoke all on function private.stockflow_growth_gp(date) from public,anon,authenticated,service_role;');
    expect([...new Set(migration.match(/stockflow_economic_\w+/g))].sort()).toEqual(['stockflow_economic_source_lines', 'stockflow_economic_source_vouchers']);
    expect(migration).not.toMatch(/\blateral\b|\bcreate\s+table\b|\bgrant\b|stockflow_growth_gateway/i);
    expect([...migration.matchAll(/create function\s+([\w.]+)/g)].map(match => match[1])).toEqual(['private.stockflow_growth_gp']);
    const fixture = readFileSync(new URL('../../supabase/tests/growth_gp.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS growth gp GP1-GP10');
    expect(fixture).toContain('pg_temp.gp_economics_snapshot()');
    expect(fixture).toContain('rollback;');
  });
  it('registers Growth inbox after tree lists', () => {
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-92)).toBe('20261129140000_growth_inbox.sql');
    expect(result.pending.at(-93)).toBe('20261129130000_growth_tree_lists.sql');
    expect(result.sqlTests.indexOf('supabase/tests/growth_inbox.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_tree_lists.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261129140000_growth_inbox.sql'");
    expect(runner).toContain('supabase/tests/growth_inbox.sql');
  });
  it('registers Growth tree lists after P1b', () => {
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-93)).toBe('20261129130000_growth_tree_lists.sql');
    expect(result.sqlTests.indexOf('supabase/tests/growth_tree_lists.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_p1b.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261129130000_growth_tree_lists.sql'");
    expect(runner).toContain('supabase/tests/growth_tree_lists.sql');
  });
  it('registers growth P1b after growth read', () => {
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-94)).toBe('20261129120000_growth_p1b.sql');
    expect(result.sqlTests.indexOf('supabase/tests/growth_p1b.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_read.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261129120000_growth_p1b.sql'");
    expect(runner).toContain('supabase/tests/growth_p1b.sql');
  });
  it('registers growth read after accounts', () => {
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-95)).toBe('20261129110000_growth_read.sql');
    expect(result.sqlTests.indexOf('supabase/tests/growth_read.sql')).toBe(result.sqlTests.indexOf('supabase/tests/accounts_no_territory.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain('supabase/tests/growth_read.sql');
    expect(runner).toContain("$salesNames += '20261129110000_growth_read.sql'");
  });
  it('registers accounts no territory after visit reasons with rollback coverage', () => {
    const name = '20261129100000_accounts_no_territory.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-96)).toBe(name);
    expect(result.pending.at(-97)).toBe('20261129090000_visit_reasons.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    expect(migration).toContain('unassignedTerritory');
    expect(migration.match(/length\(old_text\)<>1/g)).toHaveLength(3);
    expect(migration).toContain('and (not v_unassigned or a.territory_id is null)');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261129090000_visit_reasons.sql'\n  $salesNames += '20261129100000_accounts_no_territory.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('accounts_no_territory.sql')).toBe(tests.indexOf('visit_reasons.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/accounts_no_territory.sql')).toBe(result.sqlTests.indexOf('supabase/tests/visit_reasons.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/accounts_no_territory.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).toContain('PASS accounts no territory T1-T5');
  });
  it('registers guarded append-only group inheritance and its rollback SQL suite', () => {
    const name = '20261130190000_brand_group_inherit.sql';
    const migration = source.get(name)!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(migration.indexOf('do $guard$')).toBeLessThan(migration.indexOf('alter table'));
    expect(migration).toContain("is distinct from 'cb13904f786d0492324e27def7eef2f0'");
    expect(migration).toContain("is distinct from 'e419f68984533e8ba95dcc37630fc3f5'");
    expect(migration.match(/stockflow_group_inherit_seam\(f,/g)).toHaveLength(7);
    expect(migration).toContain("if occurrences<>1 then raise exception");
    expect(migration).toContain("latest where latest.kind<>'inherit'");
    const result = pricingReleasePreflight(current, source);
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261120074504');
    expect(result.sqlTests.at(-74)).toBe('supabase/tests/brand_group_inherit.sql');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261130190000_brand_group_inherit.sql'");
    expect(runner.indexOf('supabase/tests/brand_group_inherit.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/economic_item_areas.sql'));
    const fixture = readFileSync(new URL('../../supabase/tests/brand_group_inherit.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS brand group inherit G1-G8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers item area metadata with guarded gateway and summary/detail seams', () => {
    const migration = source.get('20261130180000_economic_item_areas.sql')!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(migration.indexOf('do $guard$')).toBeLessThan(migration.indexOf('create table'));
    for (const [signature, hash] of [
      ['public.stockflow_economics_gateway(text,text,text,jsonb)', 'a83dc9d38a046f7d1470246e1b200786'],
      ['private.stockflow_economic_workspace_read(text[],boolean)', '5870ee7f62a1e820081387f3056abca0'],
      ['private.stockflow_economic_workspace_detail(text[])', '98c12190f76ac9b96c32e0d4e2fc72e6'],
    ]) expect(migration).toContain(`('${signature}','${hash}')`);
    expect(migration.match(/stockflow_item_area_seam\(definition,/g)).toHaveLength(7);
    expect(migration).toContain("if occurrences<>1 then raise exception");
    expect(migration).toContain("if p_action not in ('create_case','update_case','claim_recovery','set_item_areas') then run:=private.stockflow_rebuild_instrument_economics(actor);end if;");
    expect(migration).toContain("revoke all on private.stockflow_economic_item_area_links from public,anon,authenticated,service_role;");
    expect(migration).toContain("grant execute on function public.stockflow_economics_gateway(text,text,text,jsonb) to service_role;");
    const fixture = readFileSync(new URL('../../supabase/tests/economic_item_areas.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS economic item areas A1-A12');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the guarded economic prune schedule and replay assertion', () => {
    const name = '20261130200000_economic_prune_schedule.sql';
    const migration = source.get(name)!;
    expect(migration.trim()).toMatch(/^begin;[\s\S]*commit;$/);
    expect(migration).toContain("is distinct from '5515d9b062a1e963cf53447b2b662d72'");
    expect(migration).toContain("cron.schedule('stockflow-economic-result-prune','42 20 * * *'");
    expect(migration).toContain("actual_command is distinct from 'select private.stockflow_prune_economic_results(10)'");
    expect(migration).toContain('ANALYZE runs at 20:30 and cron log trim at 20:10');
    const result = pricingReleasePreflight(current, source);
    expect(result.deployed.find(entry => entry.localFile === name)?.remoteVersion).toBe('20261120074510');
    expect(result.sqlTests.at(-73)).toBe('supabase/tests/economic_prune_schedule.sql');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261130200000_economic_prune_schedule.sql'");
    expect(runner).toContain("'supabase/tests/economic_prune_schedule.sql'");
    const fixture = readFileSync(new URL('../../supabase/tests/economic_prune_schedule.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('PASS economic prune schedule');
    expect(fixture).toContain('PASS economic prune schedule (pg_cron absent; schedule not asserted)');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('records all 272 live migrations and the seven pending January migrations', () => {
    const result = pricingReleasePreflight(current, source);
    expect(result.deployed.find(entry => entry.localFile === '20261130200000_economic_prune_schedule.sql')?.remoteVersion).toBe('20261120074510');
    expect(result.deployed.find(entry => entry.localFile === '20261130190000_brand_group_inherit.sql')?.remoteVersion).toBe('20261120074504');
    expect(result.deployed.find(entry => entry.localFile === '20261130180000_economic_item_areas.sql')?.remoteVersion).toBe('20261120074457');
    expect(result.sqlTests.at(-73)).toBe('supabase/tests/economic_prune_schedule.sql');
    expect(result.sqlTests.at(-74)).toBe('supabase/tests/brand_group_inherit.sql');
    expect(result.sqlTests.at(-75)).toBe('supabase/tests/economic_item_areas.sql');
    const areasRunner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(areasRunner).toContain("$salesNames += '20261130180000_economic_item_areas.sql'");
    expect(areasRunner.indexOf('supabase/tests/economic_item_areas.sql')).toBeGreaterThan(areasRunner.indexOf('supabase/tests/growth_lab_months.sql'));
    const growthLabMonths = source.get('20261130170000_growth_lab_months.sql')!;
    expect(growthLabMonths.match(/is distinct from '[0-9a-f]{32}' then/g)).toHaveLength(1);
    expect(growthLabMonths).toContain("is distinct from '291846b9aa4cf7e128ac33f285b0c74d' then");
    expect(growthLabMonths).toContain("anchor text:='if p_action=''get_growth_brands'' then'");
    expect(growthLabMonths).toContain('Unexpected growth lab months gateway seam');
    expect(growthLabMonths).toContain("if p_action='get_growth_lab_months' then if p_payload is distinct from '{}'::jsonb then raise exception 'Invalid growth lab months request' using errcode='22023';end if;");
    expect(growthLabMonths).toContain('revoke all on function private.stockflow_growth_lab_months_read(date) from public,anon,authenticated,service_role;');
    const growthLabMonthsFixture = readFileSync(new URL('../../supabase/tests/growth_lab_months.sql', import.meta.url), 'utf8');
    expect(growthLabMonthsFixture.trimEnd()).toContain('PASS growth lab months L1-L11');
    expect(result.deployed.find(entry => entry.localFile === '20261130160000_economic_covered_segments.sql')?.remoteVersion).toBe('20261120074449');
    expect(result.sqlTests.at(-76)).toBe('supabase/tests/growth_lab_months.sql');
    const growthBrands = source.get('20261130150000_growth_brands.sql')!;
    expect(growthBrands.match(/is distinct from '[0-9a-f]{32}' then/g)).toHaveLength(3);
    expect(growthBrands).toContain("anchor text:='if p_action=''get_growth_margin'' then'");
    expect(growthBrands).toContain('Unexpected growth brands gateway seam');
    expect(growthBrands).toContain('revoke all on function private.stockflow_growth_brands_read(date) from public,anon,authenticated,service_role;');
    const growthBrandsFixture = readFileSync(new URL('../../supabase/tests/growth_brands.sql', import.meta.url), 'utf8');
    expect(growthBrandsFixture.trimEnd()).toContain('PASS growth brands B1-B12');
    expect(result.sqlTests.at(-77)).toBe('supabase/tests/growth_brands.sql');
    const brandLine = source.get('20261130140000_brand_line_tree.sql')!;
    expect(brandLine.match(/stockflow_brand_line_seam\(f,/g)).toHaveLength(10);
    const batch = source.get('20261130130000_batch_item_mappings.sql')!;
    expect(batch.match(/stockflow_batch_seam\(definition,/g)).toHaveLength(3);
    expect(batch).toContain("'set_mappings'");
    expect(batch).toContain('grant execute on function public.stockflow_economics_gateway(text,text,text,jsonb) to service_role;');
    const batchFixture = readFileSync(new URL('../../supabase/tests/batch_item_mappings.sql', import.meta.url), 'utf8');
    expect(batchFixture.trimEnd()).toMatch(/rollback;$/);
    expect(batchFixture).toContain('PASS BM7 recovery accepts set_mappings');
    const roles = source.get('20261130120000_contact_decision_roles.sql')!;
    expect(roles.match(/stockflow_roles_seam\(definition,/g)).toHaveLength(11);
    expect(roles).toContain('shares_inside_info boolean not null default false');
    expect(roles).toContain('A latest contact assessment still has a legacy role');
    expect(result.sqlTests.indexOf('supabase/tests/growth_lab_coverage.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_integer_paise.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/coverage_exception_date.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_lab_coverage.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/growth_lab_total_business.sql')).toBe(result.sqlTests.indexOf('supabase/tests/coverage_exception_date.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/economic_covered_segments.sql')).toBe(result.sqlTests.indexOf('supabase/tests/growth_lab_total_business.sql') + 1);
    const exceptionDate = source.get('20261130100000_coverage_exception_date.sql')!;
    expect(exceptionDate.match(/Unexpected sales coverage exception-date definition/g)).toHaveLength(2);
    expect(exceptionDate).toContain("replace(definition,needle,'e.evidence_sales_date')");
    expect(result.deployed).toHaveLength(272);
    expect(result.deployed.at(-1)?.remoteVersion).toBe('20261212144526');
    expect(result.pending).toEqual([
      '20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql',
    ]);
    expect(current.liveCheck.matchedMigrationHashes).toBe(272);
    expect(current.liveCheck.remoteMigrationCount).toBe(272);
    expect(current.liveCheck.latestRemoteVersion).toBe('20261212144526');
    expect(current.liveCheck.checkedAt).toBe('2026-12-13');
    expect(result.releaseReady).toBe(false);
  });
  it('registers the isolated company GP model and its guarded gateway read', () => {
    const name = '20261122120000_company_gp_model.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-98)).toBe(name);
    expect(result.pending.at(-99)).toBe('20261122110000_omission_scope.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    const anchor = migration.split('$anchor$')[1];
    const gateway = source.get('20261007183000_instrument_economics_commands.sql')!;
    expect(gateway.split(anchor)).toHaveLength(2);
    expect(migration).toContain('if occurrences<>1 then raise exception');
    expect(migration).toContain("if p_action='get_company_gp' then return private.stockflow_company_gp_summary(roles,p_payload->>'companyId',(p_payload->>'from')::date,(p_payload->>'to')::date); end if;");
    for (const grant of gateway.split(/\r?\n/).filter(line => /^(revoke|grant) /.test(line))) {
      expect(migration).toContain(grant);
    }
    expect(migration).not.toMatch(/stockflow_economic_(?:auto_cost_links|cost_links|results|runs)\b/);
    expect(migration).toContain("pg_try_advisory_xact_lock(hashtext('company_gp:'||p_company))");
    expect(migration).toContain('revoke all on function private.stockflow_company_gp_refresh(text) from public,anon,authenticated;');
    expect(migration).toContain('revoke all on function private.stockflow_company_gp_summary(text[],text,date,date) from public,anon,authenticated;');
    expect(migration).toContain("if not coalesce(p_roles&&array['administrator','management'],false)");
    expect(migration).toContain("extname='pg_cron'");
    expect(migration).toContain('cron.unschedule(job.jobid)');
    expect(migration).toContain("'stockflow-company-gp-refresh','*/30 * * * *'");
    expect(migration).not.toMatch(/join\s+lateral/i);
    expect(migration).toContain('where a.company_id=p_company and a.source_id=v.source_id and a.line_key=l.line_key');
    const saleLoop = migration.split('for sale in select')[1].split('loop\n').slice(1).join('loop\n').split('-- Acquisition-linked')[0];
    expect(saleLoop).not.toMatch(/\b(?:select|insert|update|delete)\b/i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261122110000_omission_scope.sql'\n  $salesNames += '20261122120000_company_gp_model.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('company_gp_model.sql')).toBe(tests.indexOf('economic_omission_scope.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/company_gp_model.sql')).toBe(result.sqlTests.indexOf('supabase/tests/economic_omission_scope.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/company_gp_model.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).toContain('PASS company gp model G1-G13');
  });
  it('registers visit reasons after the company GP model and replays its SQL test', () => {
    const name = '20261129090000_visit_reasons.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-97)).toBe(name);
    expect(result.pending.at(-98)).toBe('20261122120000_company_gp_model.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    expect(migration).toContain('create table private.stockflow_visit_reasons');
    expect(migration).not.toMatch(/insert\s+into\s+private\.stockflow_commercial_constraints/i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261122120000_company_gp_model.sql'\n  $salesNames += '20261129090000_visit_reasons.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('visit_reasons.sql')).toBe(tests.indexOf('company_gp_model.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/visit_reasons.sql')).toBe(result.sqlTests.indexOf('supabase/tests/company_gp_model.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/visit_reasons.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).toContain('PASS visit reasons V1-V9');
  });
  it('registers omission scope after sync domains and patches both live omission predicates', () => {
    const name = '20261122110000_omission_scope.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-99)).toBe(name);
    expect(result.pending.at(-100)).toBe('20261122100000_sync_error_domain.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    const anchor = migration.split('$old$')[1];
    const replacement = migration.split('$new$')[1];
    const coverage = source.get('20261030101000_sales_coverage.sql')!;
    const importer = source.get('20261007181000_instrument_economic_import_and_rebuild.sql')!
      .replace(coverage.split('$a$')[1], coverage.split('$replacement$')[1]);
    expect(importer.split(anchor)).toHaveLength(3);
    expect(migration).toContain('length(old_text)<>2');
    expect(replacement).toBe("v.kind<>'purchase' and (v.kind<>'non_economic' or doc->>'purpose'='sales_coverage') and v.business_date>=from_date");
    expect(importer.replaceAll(anchor, replacement).split("doc->>'purpose'='sales_coverage'")).toHaveLength(3);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261122100000_sync_error_domain.sql'\n  $salesNames += '20261122110000_omission_scope.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('economic_omission_scope.sql')).toBe(tests.indexOf('economic_sync_error_domain.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/economic_omission_scope.sql')).toBe(result.sqlTests.indexOf('supabase/tests/economic_sync_error_domain.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/economic_omission_scope.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).toContain('PASS economic omission scope E1-E4');
  });
  it('registers sync error domains after pruning with guarded importer anchors', () => {
    const name = '20261122100000_sync_error_domain.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.indexOf(name)).toBe(result.pending.indexOf('20261122090000_economic_result_pruning.sql') + 1);
    expect(result.pending.at(-99)).toBe('20261122110000_omission_scope.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    const importer = source.get('20261007181000_instrument_economic_import_and_rebuild.sql')!;
    const anchors = [...migration.matchAll(/old_text:=\$old\$([\s\S]*?)\$old\$;/g)].map(match => match[1]);
    expect(anchors).toHaveLength(2);
    for (const anchor of anchors) expect(importer.split(anchor)).toHaveLength(2);
    expect(migration.match(/length\(old_text\)<>1/g)).toHaveLength(2);
    const optimized = source.get('20261118130000_catalog_current_columns.sql')!
      .match(/create or replace function private\.stockflow_economic_item_catalog_current[\s\S]*?\$\$;/)![0]
      .replace("or e.evidence_source='connector_sync'", "or (e.evidence_source='connector_sync' and e.evidence->>'domain' is distinct from 'sales_coverage')");
    expect(migration).toContain(optimized);
    expect(migration).not.toContain("e.evidence->>'kind'");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261122090000_economic_result_pruning.sql'\n  $salesNames += '20261122100000_sync_error_domain.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('economic_sync_error_domain.sql')).toBe(tests.indexOf('economic_result_pruning.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/economic_sync_error_domain.sql')).toBe(result.sqlTests.indexOf('supabase/tests/economic_result_pruning.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/economic_sync_error_domain.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).toContain('PASS economic sync error domain D1-D6');
  });
  it('registers guarded nightly economic result pruning and its replay test', () => {
    const name = '20261122090000_economic_result_pruning.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-101)).toBe(name);
    expect(result.pending.at(-103)).toBe('20261118120000_cron_log_trim.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    expect(migration).toContain("pg_try_advisory_xact_lock(hashtextextended('instrument-economics-v1',0))");
    expect(migration).toContain("'stockflow-economic-result-prune'");
    expect(migration).toContain("'40 20 * * *'");
    expect(migration).toContain("extname='pg_cron'");
    expect(migration).toContain("set_config('stockflow.economic_result_prune','off',true)");
    expect(migration).toContain('revoke all on function private.stockflow_prune_economic_results(integer) from public,anon,authenticated,service_role;');
    expect(migration).toContain('revoke all on function private.prevent_economic_result_delete() from public,anon,authenticated,service_role;');
    expect([...migration.matchAll(/\bdelete\s+from\s+(\S+)/gi)].map(match => match[1])).toEqual(['private.stockflow_economic_results']);
    expect(migration).not.toContain('stockflow_rebuild_instrument_economics');
    expect(migration).not.toContain('create or replace function private.prevent_business_delete');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261118120000_cron_log_trim.sql'\n  $salesNames += '20261118130000_catalog_current_columns.sql'\n  $salesNames += '20261122090000_economic_result_pruning.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('economic_result_pruning.sql')).toBe(tests.indexOf('reconciliation_rounding.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/economic_result_pruning.sql')).toBe(result.sqlTests.indexOf('supabase/tests/reconciliation_rounding.sql') + 1);
  });
  it('registers the cron log trim with a pg_cron guard and a 7 day bound', () => {
    const name = '20261118120000_cron_log_trim.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending.at(-103)).toBe(name);
    expect(result.pending.at(-104)).toBe('20261118110000_reconciliation_rounding.sql');
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    expect(migration).toContain("extname='pg_cron'");
    expect(migration).toContain("'stockflow-cron-log-trim'");
    expect(migration).toContain("'10 20 * * *'");
    expect(migration).toContain("where end_time < now() - interval '7 days'");
    expect([...migration.matchAll(/\bdelete\s+from\s+(\S+)/gi)].map(match => match[1])).toEqual(['cron.job_run_details']);
    expect(migration).not.toMatch(/\b(?:private|public)\./i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261118110000_reconciliation_rounding.sql'\n  $salesNames += '20261118120000_cron_log_trim.sql'");
    expect(runner).toContain("$salesNames += '20261118120000_cron_log_trim.sql'\n  $salesNames += '20261118130000_catalog_current_columns.sql'");
  });
  it('registers reconciliation rounding after deferred rebuild and guards all three function anchors', () => {
    const name = '20261118110000_reconciliation_rounding.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261118100000_deferred_economic_rebuild.sql') + 1);
    expect(result.pending.at(-104)).toBe(name);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    expect(result.sqlTests.indexOf('supabase/tests/catalog_current_columns.sql')).toBe(result.sqlTests.indexOf('supabase/tests/deferred_economic_rebuild_concurrency.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/reconciliation_rounding.sql')).toBe(result.sqlTests.indexOf('supabase/tests/catalog_current_columns.sql') + 1);
    const migration = source.get(name)!.replace(/\r/g, '');
    const anchors = [...migration.matchAll(/old_text:=\$old\$([\s\S]*?)\$old\$/g)].map(match => match[1]);
    const definition = source.get('20261030101000_sales_coverage.sql')!.split('create function private.stockflow_sales_reconciliation(')[1].split('end$$;')[0];
    expect(anchors).toHaveLength(3);
    for (const anchor of anchors) expect(definition.split(anchor), anchor).toHaveLength(2);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(3);
    expect(migration).toContain("l.net_sales_paise - coalesce((l.evidence->>'roundingPaise')::numeric,0)");
    expect(migration).toContain("'roundOffPaise',rounding");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
    expect(runner).toContain("$salesNames += '20261118100000_deferred_economic_rebuild.sql'\n  $salesNames += '20261118110000_reconciliation_rounding.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('catalog_current_columns.sql')).toBe(tests.indexOf('deferred_economic_rebuild_concurrency.sql') + 1);
    expect(tests.indexOf('reconciliation_rounding.sql')).toBe(tests.indexOf('catalog_current_columns.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/reconciliation_rounding.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers deferred economics after control source time with guarded patches and both SQL tests', () => {
    const name = '20261118100000_deferred_economic_rebuild.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261118090000_control_null_and_source_time.sql') + 1);
    expect(result.pending.at(-105)).toBe(name);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const index = result.sqlTests.indexOf('supabase/tests/control_null_and_source_time.sql');
    expect(result.sqlTests.slice(index + 1, index + 3)).toEqual([
      'supabase/tests/deferred_economic_rebuild.sql', 'supabase/tests/deferred_economic_rebuild_concurrency.sql',
    ]);
    const migration = source.get(name)!;
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(3);
    expect(migration).toContain('when others or query_canceled');
    expect(migration).toContain("set statement_timeout='20s'; select private.stockflow_run_pending_economic_rebuild()");
    const containment = source.get('20261030100000_economic_rebuild_containment.sql')!.replace(/\r/g, '').split('$replacement$')[1];
    expect(migration.replace(/\r/g, '').split('$old$')[1]).toBe(containment);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner.replace(/\r/g, '')).toContain("$salesNames += '20261118090000_control_null_and_source_time.sql'\n  $salesNames += '20261118100000_deferred_economic_rebuild.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.slice(tests.indexOf('control_null_and_source_time.sql') + 1, tests.indexOf('control_null_and_source_time.sql') + 3)).toEqual([
      'deferred_economic_rebuild.sql', 'deferred_economic_rebuild_concurrency.sql',
    ]);
  });
  it('registers control null and source time immediately after supplier prices safe delete', () => {
    const name = '20261118090000_control_null_and_source_time.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261117090000_supplier_prices_safe_delete.sql') + 1);
    expect(result.pending.at(-106)).toBe(name);
    expect(result.sqlTests.indexOf('supabase/tests/control_null_and_source_time.sql')).toBe(result.sqlTests.indexOf('supabase/tests/supplier_prices_safe_delete.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('not_deployed');
    const migration = source.get(name)!;
    expect(migration).toContain("if doc is null or jsonb_typeof(doc)='null' then return new;end if;");
    expect(migration).toContain("'sourceUpdatedAt',(select s.updated_at from public.stockflow_snapshots s order by s.updated_at desc limit 1)");
    expect(migration.match(/pg_get_functiondef\(/g)).toHaveLength(2);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(2);
    expect(migration).not.toMatch(/\b(?:grant|revoke|payload)\b/i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner.replace(/\r/g, '')).toContain("$salesNames += '20261117090000_supplier_prices_safe_delete.sql'\n  $salesNames += '20261118090000_control_null_and_source_time.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('control_null_and_source_time.sql')).toBe(tests.indexOf('supplier_prices_safe_delete.sql') + 1);
    const fixture = readFileSync(new URL('../../supabase/tests/control_null_and_source_time.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers supplier prices safe delete immediately after Focus-first prospects', () => {
    const name = '20261117090000_supplier_prices_safe_delete.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116170000_prospects_focus_first.sql') + 1);
    expect(releaseOrder(result).at(-107)).toBe(name);
    expect(result.sqlTests.indexOf('supabase/tests/supplier_prices_safe_delete.sql')).toBe(result.sqlTests.indexOf('supabase/tests/prospects_focus_first.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(source.get(name)).toContain('delete from private.stockflow_supplier_prices where true;');
    expect(source.get(name)).toContain("alter function public.stockflow_sync_snapshot(jsonb) set statement_timeout = '24s';");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner.replace(/\r/g, '')).toContain("$salesNames += '20261116170000_prospects_focus_first.sql'\n  $salesNames += '20261117090000_supplier_prices_safe_delete.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('supplier_prices_safe_delete.sql')).toBe(tests.indexOf('prospects_focus_first.sql') + 1);
  });
  it('registers Focus-first prospects immediately after wallet verification', () => {
    const name = '20261116170000_prospects_focus_first.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116160000_wallet_verification.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/prospects_focus_first.sql')).toBe(result.sqlTests.indexOf('supabase/tests/wallet_verification.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    let definition = source.get('20261116110000_brand_prospects.sql')!.split('create function private.stockflow_brand_prospects')[1].split('end $$;')[0];
    const patches = [...migration.matchAll(/\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/g)];
    expect(patches).toHaveLength(6);
    for (const [, anchor, replacement] of patches) {
      expect(definition.split(anchor), anchor).toHaveLength(2);
      definition = definition.replace(anchor, replacement);
      expect(definition).not.toContain(anchor);
    }
    expect(definition.match(/focus desc/g)).toHaveLength(2);
    expect(migration).toContain('if position(old_text in definition)>0');
    expect(migration).toContain('from public,anon,authenticated,service_role');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261116170000_prospects_focus_first.sql'");
    const tests = [...runner.matchAll(/'supabase\/tests\/([^']+)'/g)].map(match => match[1]);
    expect(tests.indexOf('prospects_focus_first.sql')).toBe(tests.indexOf('wallet_verification.sql') + 1);
  });
  it('registers lab size specials after Recover and replays LSS after lab size', () => {
    const name = '20261116140000_lab_size_specials.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116130000_recover_signal.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/lab_size_specials.sql')).toBe(result.sqlTests.indexOf('supabase/tests/lab_size_reports.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain('special_tests_per_month');
    expect(migration.match(/pg_get_functiondef\(/g)).toHaveLength(2);
    expect(migration).toContain('if position(old_text in definition)>0');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain(name);
    expect(runner.indexOf('supabase/tests/lab_size_specials.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/lab_size_reports.sql'));
    expect(runner).toContain('PASS: LSS lab size specials LSS1-LSS4');
  });
  it('registers wallet verification immediately after lab size specials', () => {
    const name = '20261116160000_wallet_verification.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116140000_lab_size_specials.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/wallet_verification.sql')).toBe(result.sqlTests.indexOf('supabase/tests/lab_size_specials.sql') + 1);
    expect(result.sqlTests).toHaveLength(139);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("$salesNames += '20261116160000_wallet_verification.sql'");
    expect(runner.indexOf('supabase/tests/wallet_verification.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/lab_size_specials.sql'));
  });
  it('registers Recover after the wallet split and replays its SQL immediately after Today', () => {
    const name = '20261116130000_recover_signal.sql';
    const result = pricingReleasePreflight(original, source);
    expect(result.pending).toHaveLength(106);
    expect(result.sqlTests).toHaveLength(139);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116120000_wallet_special_tests.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/recover_signal.sql')).toBe(result.sqlTests.indexOf('supabase/tests/today_decisions.sql') + 1);
    expect(source.get(name)).toContain('stockflow_recover_read');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261116120000_wallet_special_tests.sql','20261116130000_recover_signal.sql'");
    expect(runner).toContain('PASS: Recover signal R1-R8, certified zero-month grid, origin and Today access');
  });
  it('registers routine and special wallet tests after the test volume migration', () => {
    const name = '20261116120000_wallet_special_tests.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116110000_brand_prospects.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/wallet_special_tests.sql')).toBe(result.sqlTests.indexOf('supabase/tests/wallet_test_volume.sql') + 1);
    expect(source.get(name)).toContain('special_tests_per_month');
    expect(source.get(name)!.match(/pg_get_functiondef\(/g)).toHaveLength(2);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261116110000_brand_prospects.sql','20261116120000_wallet_special_tests.sql'");
    expect(runner).toContain('PASS: wallet routine and special test volume split WS1-WS6');
  });
  it('registers brand prospects after brand mapping with two guarded gateway anchors', () => {
    const name = '20261116110000_brand_prospects.sql';
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_brand_prospects');
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(2);
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116100000_brand_mapping.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/brand_prospects.sql')).toBe(result.sqlTests.indexOf('supabase/tests/brand_mapping.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261116100000_brand_mapping.sql','20261116110000_brand_prospects.sql'");
    expect(runner.indexOf('supabase/tests/brand_prospects.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/brand_mapping.sql'));
  });
  it('registers brand mapping after lab mix in the migration and SQL replay plans', () => {
    const name = '20261116100000_brand_mapping.sql';
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261116090000_lab_mix_reports.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/brand_mapping.sql')).toBe(result.sqlTests.indexOf('supabase/tests/lab_mix_reports.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261116090000_lab_mix_reports.sql','20261116100000_brand_mapping.sql'");
    expect(runner.indexOf('supabase/tests/brand_mapping.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/lab_mix_reports.sql'));
    expect(source.get(name)).toContain('stockflow_item_brand_map');
    expect(source.get(name)).toContain("('BIOMERIEUX','bioMérieux','system')");
    expect(source.get(name)).not.toContain('40001');
  });
  it('registers lab mix and its five unique live-definition anchors', () => {
    const name = '20261116090000_lab_mix_reports.sql';
    const migration = source.get(name)!;
    expect(migration.match(/pg_get_functiondef\(/g)).toHaveLength(2);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(5);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain(name);
    expect(runner.indexOf('supabase/tests/lab_mix_reports.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/lab_size_reports.sql'));
  });
  it('registers the management-only pin patch after rental registration', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102193000_pin_move_management_only.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102192000_instrument_rental_registration.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const migration = source.get(name)!;
    expect(migration).toContain("pg_get_functiondef('public.stockflow_accounts_gateway(text,text,text,jsonb)'::regprocedure),chr(13),'')");
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(1);
    expect(migration).toContain("if v_location.precision='pin' and not (v_roles && array['administrator','management']::text[]) then raise exception 'Only management can move a pin' using errcode='PT403'; end if;");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102192000_instrument_rental_registration.sql','20261102193000_pin_move_management_only.sql'");
    expect(runner).toContain('supabase/tests/pin_move_management_only.sql');
  });
  it('registers lab size after test volume and checks live-function anchors', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102191000_lab_size_reports.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102190000_wallet_test_volume.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/wallet_special_tests.sql')).toBe(result.sqlTests.indexOf('supabase/tests/wallet_test_volume.sql') + 1);
    expect(result.sqlTests.indexOf('supabase/tests/lab_size_reports.sql')).toBe(result.sqlTests.indexOf('supabase/tests/wallet_special_tests.sql') + 1);
    expect(source.get(name)!.match(/pg_get_functiondef\(/g)).toHaveLength(3);
    expect(source.get(name)!.match(/\/length\(old_text\)<>1/g)).toHaveLength(4);
  });
  it('registers rental instrument migration and SQL test after lab size', () => {
    const result = pricingReleasePreflight(original, source);
    const migration = '20261102192000_instrument_rental_registration.sql';
    const labSize = '20261102191000_lab_size_reports.sql';
    expect(releaseOrder(result).indexOf(migration)).toBe(releaseOrder(result).indexOf(labSize) + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === migration)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/instrument_rental_registration.sql')).toBe(result.sqlTests.indexOf('supabase/tests/brand_prospects.sql') + 1);
  });
  it('registers test volume after automatic links and checks live-function anchors', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102190000_wallet_test_volume.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102180000_customer_auto_link.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/wallet_test_volume.sql')).toBe(result.sqlTests.indexOf('supabase/tests/customer_auto_link.sql') + 1);
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_wallet_snapshots_test_volume_rule');
    expect(migration.match(/pg_get_functiondef\(/g)).toHaveLength(2);
    expect(migration.match(/\/length\(old_text\)<>1/g)).toHaveLength(5);
    expect(migration).not.toMatch(/create(?: or replace)? function/i);
  });
  it('registers the wallet migrations after candidate rebuild and SQL tests after sales coverage', () => {
    const result = pricingReleasePreflight(original, source);
    expect(releaseOrder(result).indexOf('20261030130000_wallet_v2.sql')).toBeGreaterThan(releaseOrder(result).indexOf('20261030110000_economics_candidate_rebuild.sql'));
    expect(releaseOrder(result).indexOf('20261031130000_wallet_my_actions.sql')).toBeGreaterThan(releaseOrder(result).indexOf('20261031120000_wallet_actions.sql'));
    expect(releaseOrder(result).indexOf('20261031140000_power_map_enhancement.sql')).toBeGreaterThan(releaseOrder(result).indexOf('20261031130000_wallet_my_actions.sql'));
    expect(releaseOrder(result).indexOf('20261031150000_power_map_influence.sql')).toBeGreaterThan(releaseOrder(result).indexOf('20261031140000_power_map_enhancement.sql'));
    expect(result.sqlTests.shift()).toBe('supabase/tests/voucher_lookup_indexes.sql');
    expect(result.sqlTests).toEqual(['supabase/tests/sales_coverage.sql', 'supabase/tests/wallet_v2.sql', 'supabase/tests/wallet_v2_concurrency.sql', 'supabase/tests/wallet_diagnosis.sql', 'supabase/tests/wallet_diagnosis_concurrency.sql', 'supabase/tests/wallet_actions.sql', 'supabase/tests/wallet_actions_concurrency.sql', 'supabase/tests/wallet_my_actions.sql', 'supabase/tests/power_map_enhancement.sql', 'supabase/tests/contact_decision_roles.sql', 'supabase/tests/power_map_influence.sql', 'supabase/tests/po_tally_receipts.sql', 'supabase/tests/po_tally_receipts_concurrency.sql', 'supabase/tests/contract_windows.sql', 'supabase/tests/today_decisions.sql', 'supabase/tests/recover_signal.sql', 'supabase/tests/customer_map.sql', 'supabase/tests/customer_city_pin.sql', 'supabase/tests/customer_rename_guid.sql', 'supabase/tests/customer_auto_link.sql', 'supabase/tests/wallet_test_volume.sql', 'supabase/tests/wallet_special_tests.sql', 'supabase/tests/lab_size_reports.sql', 'supabase/tests/lab_size_specials.sql', 'supabase/tests/wallet_verification.sql', 'supabase/tests/prospects_focus_first.sql', 'supabase/tests/supplier_prices_safe_delete.sql', 'supabase/tests/control_null_and_source_time.sql', 'supabase/tests/deferred_economic_rebuild.sql', 'supabase/tests/deferred_economic_rebuild_concurrency.sql', 'supabase/tests/catalog_current_columns.sql', 'supabase/tests/reconciliation_rounding.sql', 'supabase/tests/economic_result_pruning.sql', 'supabase/tests/economic_sync_error_domain.sql', 'supabase/tests/economic_omission_scope.sql', 'supabase/tests/company_gp_model.sql', 'supabase/tests/visit_reasons.sql', 'supabase/tests/accounts_no_territory.sql', 'supabase/tests/growth_read.sql', 'supabase/tests/growth_p1b.sql', 'supabase/tests/growth_tree_lists.sql', 'supabase/tests/growth_inbox.sql', 'supabase/tests/growth_gp.sql', 'supabase/tests/growth_item_kind.sql', 'supabase/tests/growth_margin.sql', 'supabase/tests/growth_billed_below.sql', 'supabase/tests/growth_price_cards.sql', 'supabase/tests/growth_integer_paise.sql', 'supabase/tests/growth_lab_coverage.sql', 'supabase/tests/coverage_exception_date.sql', 'supabase/tests/growth_lab_total_business.sql', 'supabase/tests/economic_covered_segments.sql', 'supabase/tests/lab_mix_reports.sql', 'supabase/tests/brand_mapping.sql', 'supabase/tests/brand_prospects.sql', 'supabase/tests/instrument_rental_registration.sql', 'supabase/tests/pin_centroids.sql', 'supabase/tests/pin_placement.sql', 'supabase/tests/visit_checkins.sql', 'supabase/tests/batch_item_mappings.sql', 'supabase/tests/brand_line_tree.sql', 'supabase/tests/growth_brands.sql', 'supabase/tests/growth_lab_months.sql', 'supabase/tests/economic_item_areas.sql', 'supabase/tests/brand_group_inherit.sql', 'supabase/tests/economic_prune_schedule.sql', 'supabase/tests/growth_target_margin_lift.sql', 'supabase/tests/growth_detail_by_tally_item.sql', 'supabase/tests/growth_lapsing_labs.sql', 'supabase/tests/stock_cover.sql', 'supabase/tests/price_outcomes.sql', 'supabase/tests/data_checks.sql', 'supabase/tests/idle_stock.sql', 'supabase/tests/observed_price_changes.sql', 'supabase/tests/unlinked_po_receipts.sql', 'supabase/tests/company_letterhead.sql', 'supabase/tests/growth_declining_labs.sql', 'supabase/tests/letterhead_extras.sql', 'supabase/tests/stock_on_po.sql', 'supabase/tests/stock_item_detail.sql', 'supabase/tests/idle_stock_speed.sql', 'supabase/tests/late_pos.sql', 'supabase/tests/reorder_check.sql', 'supabase/tests/idle_buyers.sql', 'supabase/tests/growth_period.sql', 'supabase/tests/growth_period_labs.sql', 'supabase/tests/growth_period_profit.sql', 'supabase/tests/economics_read_speed.sql', 'supabase/tests/economic_line_reads.sql', 'supabase/tests/economic_products_read.sql', 'supabase/tests/economic_cost_review.sql', 'supabase/tests/data_speed_report.sql', 'supabase/tests/po_quantity_corrections.sql', 'supabase/tests/item_forecast_trial.sql', 'supabase/tests/import_exception_hygiene.sql', 'supabase/tests/voucher_exclusions.sql', 'supabase/tests/growth_cohorts.sql', 'supabase/tests/reorder_point.sql', 'supabase/tests/item_demand_estimates.sql', 'supabase/tests/growth_new_labs.sql', 'supabase/tests/lab_tiers.sql', 'supabase/tests/economic_delta_upload.sql', 'supabase/tests/foc_cost_charged.sql', 'supabase/tests/go_live_adoption.sql', 'supabase/tests/customer_tiers.sql', 'supabase/tests/lab_tiers_quarterly.sql', 'supabase/tests/health_per_instrument.sql', 'supabase/tests/errored_voucher_exclusion.sql', 'supabase/tests/economics_detail_open_once.sql', 'supabase/tests/economics_detail_slim_targets.sql', 'supabase/tests/opportunity_outcomes_ist_date.sql', 'supabase/tests/growth_account_read.sql', 'supabase/tests/accounts_money_mask.sql', 'supabase/tests/go_live_daily.sql', 'supabase/tests/usage_events.sql', 'supabase/tests/clear_test_orders.sql', 'supabase/tests/letterhead_ids.sql', 'supabase/tests/economics_deferred_commands.sql', 'supabase/tests/po_auto_link.sql', 'supabase/tests/instrument_watch.sql', 'supabase/tests/week_visits.sql', 'supabase/tests/economic_coverage_period.sql', 'supabase/tests/economic_item_class.sql', 'supabase/tests/lab_size_segments.sql', 'supabase/tests/growth_account_last_bought.sql', 'supabase/tests/reconciliation_single_pass.sql', 'supabase/tests/stock_daily_history.sql', 'supabase/tests/economic_results_compaction.sql', 'supabase/tests/po_auto_link_concurrency.sql', 'supabase/tests/role_money_sweep.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql']);
    expect(releaseOrder(result).indexOf('20261102140000_pin_centroids.sql')).toBeGreaterThan(releaseOrder(result).indexOf('20261102130000_customer_city_pin.sql'));
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261030110000_economics_candidate_rebuild.sql','20261030130000_wallet_v2.sql','20261031090000_wallet_diagnosis.sql','20261031120000_wallet_actions.sql','20261031130000_wallet_my_actions.sql','20261031140000_power_map_enhancement.sql','20261031150000_power_map_influence.sql'");
    const inboxUpgrade = runner.indexOf("if ($migration.Name -eq '20261129190000_growth_price_cards.sql')");
    const inboxInvocation = runner.indexOf("'supabase/tests/growth_inbox.sql'", inboxUpgrade);
    const baselineCapture = runner.indexOf('test_growth_price_cards_before', inboxUpgrade);
    const migrationApply = runner.indexOf("'-f',$migration.FullName", inboxUpgrade);
    expect(inboxUpgrade).toBeGreaterThanOrEqual(0);
    expect(inboxInvocation).toBeGreaterThan(inboxUpgrade);
    expect(baselineCapture).toBeGreaterThan(inboxInvocation);
    expect(migrationApply).toBeGreaterThan(baselineCapture);
    expect(runner.indexOf("'-f',(Join-Path $repository 'supabase/tests/growth_inbox.sql')", inboxUpgrade)).toBeLessThan(migrationApply);
    let previous = -1;
    for (const path of result.sqlTests) {
      // These fixtures run at their migration boundary; their dedicated tests verify placement.
      if (['supabase/tests/growth_inbox.sql', 'supabase/tests/economic_payback_trend.sql', 'supabase/tests/account_tiers.sql', 'supabase/tests/order_kpi_gateway.sql', 'supabase/tests/balance_order.sql', 'supabase/tests/balance_order_kpi.sql', 'supabase/tests/balance_order_attention.sql', 'supabase/tests/balance_split_reason.sql', 'supabase/tests/balance_backlog_filter.sql'].includes(path)) continue;
      const position = runner.indexOf(path);
      expect(position).toBeGreaterThan(previous);
      previous = position;
      const fixture = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
      if (path.includes('wallet_v2')) expect(fixture).toContain('raise notice \'PASS');
    }
    const migration = source.get('20261030130000_wallet_v2.sql')!;
    expect(migration).toContain('stockflow_wallet_gateway');
    expect(migration).toContain('pg_advisory_xact_lock');
    expect(migration).not.toMatch(/create(?: or replace)? function private\.stockflow_sales_(?:coverage_status|reconciliation)\(/i);
  });
  it('bounds economics with checked final-definition anchors and registers parity separately from acceptance', () => {
    const migration = source.get('20261030110000_economics_candidate_rebuild.sql')!;
    const base = source.get('20261007181000_instrument_economic_import_and_rebuild.sql')!;
    const scope = source.get('20261016061635_mapped_instrument_cost_scope.sql')!;
    // The mapped-scope migration is the last writer of the rebuild. Earlier
    // cost/date/return patches leave these five seams intact.
    const writers = [...source].filter(([file, sql]) => file < '20261030110000' && (
      sql.includes("pg_get_functiondef('private.stockflow_rebuild_instrument_economics(text)'::regprocedure)") ||
      /create(?: or replace)? function private\.stockflow_rebuild_instrument_economics\(/i.test(sql)
    )).map(([file]) => file).sort();
    expect(writers.at(-1)).toBe('20261016061635_mapped_instrument_cost_scope.sql');
    let definition = base.slice(base.indexOf('create function private.stockflow_rebuild_instrument_economics('));
    definition = definition.replace('recovery_origin date;', 'recovery_origin date; cost_products jsonb;');
    const scopedInsert = scope.split('$replacement$')[1];
    expect(definition.split(' insert into private.stockflow_economic_runs(actor)')).toHaveLength(2);
    definition = definition.replace(' insert into private.stockflow_economic_runs(actor)', scopedInsert);
    const patches = [...migration.matchAll(/\(\$old\$([\s\S]*?)\$old\$,\s*(?:\$new\$([\s\S]*?)\$new\$|(''))\)/g)];
    expect(patches).toHaveLength(5);
    for (const [, anchor, replacement] of patches) {
      expect(definition.split(anchor), anchor).toHaveLength(2);
      definition = definition.replace(anchor, replacement ?? '');
    }
    expect(definition).not.toContain('Economic rebuild exceeds V1 limit; narrow source window');
    expect(definition.split('private.stockflow_economic_rebuild_candidates(cost_products)')).toHaveLength(2);
    expect(definition.indexOf('into cost_products')).toBeLessThan(definition.indexOf('into rebuild_candidate_ids'));
    expect(definition.indexOf('into rebuild_candidate_ids')).toBeLessThan(definition.indexOf('insert into private.stockflow_economic_runs(actor)'));
    expect(definition.split('>10000 then raise exception')).toHaveLength(2); // containment test's seam
    expect(migration).toContain('if occurrences<>1 then raise exception');
    for (const signature of ['stockflow_rebuild_instrument_economics_full_scan(text)', 'stockflow_economic_rebuild_candidates(jsonb)']) {
      expect(migration).toContain(`revoke all on function private.${signature} from public,anon,authenticated,service_role;`);
    }
    expect(migration).not.toContain('stockflow_economics_gateway');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261030101000_sales_coverage.sql','20261030110000_economics_candidate_rebuild.sql'");
    expect(runner).toContain('supabase/tests/economics_candidate_rebuild.sql');
    expect(runner).not.toContain('supabase/scripts/economics-candidate-parity.sql');
    const fixture = readFileSync(new URL('../../supabase/tests/economics_candidate_rebuild.sql', import.meta.url), 'utf8');
    const acceptance = readFileSync(new URL('../../supabase/scripts/economics-candidate-parity.sql', import.meta.url), 'utf8');
    for (const sql of [fixture, acceptance]) {
      expect(sql.trimEnd()).toMatch(/rollback;$/);
      expect(sql).toContain('stockflow_rebuild_instrument_economics_full_scan');
      expect(sql).not.toMatch(/INSERT_HERE/);
    }
    const helpers = (sql: string) => sql.split('-- BEGIN SHARED PARITY HELPERS')[1].split('-- END SHARED PARITY HELPERS')[0];
    expect(helpers(acceptance)).toBe(helpers(fixture));
  });
  it('keeps full-sales patches additive with unique source anchors and registered replay tests', () => {
    const expectedOwners = [
      ['private.stockflow_import_economic_vouchers', '20261016053720_economic_import_execution_budget.sql'],
      ['private.stockflow_rebuild_instrument_economics', '20261016061635_mapped_instrument_cost_scope.sql'],
      ['public.stockflow_economics_gateway', '20261030090000_instrument_register.sql'],
    ];
    for (const [name, expectedOwner] of expectedOwners) {
      const owners = [...source].filter(([file, sql]) => file < '20261030100000' && (
        sql.includes(`pg_get_functiondef('${name}(`) ||
        new RegExp(`create(?: or replace)? function ${name.replaceAll('.', '\\.')}\\(`, 'i').test(sql)
      )).map(([file]) => file).sort();
      expect(owners.at(-1), `Final existing definition of ${name}: ${owners.join(', ')}`).toBe(expectedOwner);
    }
    const importer = source.get('20261007181000_instrument_economic_import_and_rebuild.sql')!;
    const containment = source.get('20261030100000_economic_rebuild_containment.sql')!;
    const coverage = source.get('20261030101000_sales_coverage.sql')!;
    for (const anchor of [
      "perform private.stockflow_rebuild_instrument_economics('tally-sync');",
      "'Complete window omitted known vouchers; supply cancellation revisions',doc-'vouchers'",
    ]) expect(importer.split(anchor), anchor).toHaveLength(2);
    expect(containment).toContain("exception when sqlstate '54000'");
    expect(containment).not.toContain('stockflow_economic_import_exceptions');
    expect(containment).not.toContain('create or replace function private.stockflow_rebuild_instrument_economics');
    const gateway = source.get('20261007183000_instrument_economics_commands.sql')!;
    expect(gateway.split("if p_action='get_instrument_economics' then")).toHaveLength(2);
    expect(coverage).toContain("return private.stockflow_sales_coverage_read(roles)");
    expect(coverage).toContain("from public,anon,authenticated");
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain('supabase/tests/economic_rebuild_containment.sql');
    expect(runner).toContain('supabase/tests/sales_coverage.sql');
  });
  it('keeps register anchors unique in the logic-bearing definitions', () => {
    const history = source.get('20261010071925_historical_instrument_registration.sql')!;
    const gateway = source.get('20261007183000_instrument_economics_commands.sql')!;
    const registration = source.get('20261030090000_instrument_register.sql')!;
    const anchors = [
      [history, 'coalesce(i.customer_id,o.customer_id)=customer and i.serial_number=serial'],
      [gateway, 'target private.stockflow_economic_targets%rowtype;'],
      [gateway, 'insert into private.stockflow_economic_targets(kind,name,company_id,customer_id,customer_source_id,site_id,model_id,installation_id,effective_from,created_by)'],
    ];
    for (const [definition, anchor] of anchors) {
      expect(definition.split(anchor), anchor).toHaveLength(2);
      expect(registration).toContain(anchor);
    }
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    for (const name of ['instrument_register.sql', 'instrument_register_read.sql', 'instrument_register_concurrency.sql']) {
      expect(runner).toContain(`supabase/tests/${name}`);
    }
    expect(runner).toContain('instrument_register_upgrade=1');
    const read = source.get('20261030091000_instrument_register_read.sql')!;
    expect(read).toContain('private.stockflow_economic_workspace_read(text[],boolean)');
    expect(read).toContain('private.stockflow_economic_workspace_detail(text[])');
  });
  it('registers supplier purchase replay and patches each live anchor exactly once', () => {
    const migration = source.get('20261029100000_supplier_purchase_orders.sql')!;
    const importer = source.get('20260921110000_observable_pricing_evidence_import.sql')!;
    const reader = source.get('20261028090000_to_order_list.sql')!;
    expect(importer.split("new.payload:=new.payload-'pricingHistory';")).toHaveLength(2);
    for (const anchor of ['d.oldest_order_at', '-coalesce(purchase_order,0) as need', "'openDemand',open_demand"]) {
      expect(reader.split(anchor), anchor).toHaveLength(2);
      expect(migration).toContain(anchor);
    }
    const fixture = readFileSync(new URL('../../supabase/tests/supplier_purchase_orders.sql', import.meta.url), 'utf8');
    expect(fixture).not.toMatch(/(?:insert\s+into|update)\s+private\.stockflow_(?:purchase_orders|purchase_order_lines|purchase_order_events|supplier_prices)\b/i);
    expect(fixture).toContain('update public.stockflow_snapshots');
    expect(fixture).toContain('public.stockflow_purchase_gateway');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8')).toContain('supabase/tests/supplier_purchase_orders.sql');
  });
  it('registers PO Tally receipts after purchase orders and runs the race after acceptance', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102090000_po_tally_receipts.sql';
    expect(releaseOrder(result).indexOf(name)).toBeGreaterThan(releaseOrder(result).indexOf('20261029100000_supplier_purchase_orders.sql'));
    expect(source.get(name)).toContain('stockflow_po_receipt_gateway');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261031150000_power_map_influence.sql','20261102090000_po_tally_receipts.sql'");
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    const main = 'supabase/tests/po_tally_receipts.sql';
    const race = 'supabase/tests/po_tally_receipts_concurrency.sql';
    expect(result.sqlTests.indexOf(race)).toBe(result.sqlTests.indexOf(main) + 1);
    expect(runner.indexOf(race)).toBeGreaterThan(runner.indexOf(main));
  });
  it('registers contract windows after PO receipts with transactional gateway fixtures', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102100000_contract_windows.sql';
    expect(releaseOrder(result).indexOf(name)).toBeGreaterThan(releaseOrder(result).indexOf('20261102090000_po_tally_receipts.sql'));
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_contract_window_gateway');
    expect(migration.trim()).toMatch(/^begin;/);
    expect(migration.trim()).toMatch(/commit;\s*notify pgrst,'reload schema';$/);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102090000_po_tally_receipts.sql','20261102100000_contract_windows.sql'");
    expect(result.sqlTests.indexOf('supabase/tests/today_decisions.sql')).toBe(result.sqlTests.indexOf('supabase/tests/contract_windows.sql') + 1);
    expect(runner.indexOf('supabase/tests/contract_windows.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/wallet_my_actions.sql'));
    const fixture = readFileSync(new URL('../../supabase/tests/contract_windows.sql', import.meta.url), 'utf8');
    for (const action of ['open_opportunity', 'record_constraint', 'create_action', 'close_action', 'close_opportunity']) {
      expect(fixture).toContain(`'${action}'`);
    }
    expect(fixture).not.toMatch(/insert\s+into\s+private\.stockflow_commercial_/i);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers Today after contract windows with a read-only gateway fixture', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102110000_today_decisions.sql';
    expect(releaseOrder(result).indexOf(name)).toBeGreaterThan(releaseOrder(result).indexOf('20261102100000_contract_windows.sql'));
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_today_gateway');
    expect(migration.trim()).toMatch(/^begin;/);
    expect(migration.trim()).toMatch(/commit;\s*notify pgrst,'reload schema';$/);
    expect(migration).not.toMatch(/\b(?:create|alter|drop|truncate)\s+(?:table|index|type|schema)\b/i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102100000_contract_windows.sql','20261102110000_today_decisions.sql'");
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    expect(result.sqlTests.indexOf('supabase/tests/today_decisions.sql')).toBe(result.sqlTests.indexOf('supabase/tests/contract_windows.sql') + 1);
    expect(runner.indexOf('supabase/tests/today_decisions.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/contract_windows.sql'));
    const fixture = readFileSync(new URL('../../supabase/tests/today_decisions.sql', import.meta.url), 'utf8');
    for (const assertion of ['PASS T1:', 'PASS T2:', 'PASS T3:', 'PASS T4:', 'PASS T5:', 'PASS T6:', 'PASS T7:']) expect(fixture).toContain(assertion);
    expect(fixture).toContain('Today get_today average milliseconds (5 calls): %');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers customer map after Today as a function-only read gateway', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102120000_customer_map.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102110000_today_decisions.sql') + 1);
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_customer_map_gateway');
    for (const action of ['get_map_pins', 'get_not_on_map', 'get_customer_sheet']) expect(migration).toContain(`'${action}'`);
    expect(migration.trim()).toMatch(/^begin;/);
    expect(migration.trim()).toMatch(/commit;\s*notify pgrst,'reload schema';$/);
    expect(migration).not.toMatch(/\b(?:create|alter|drop|truncate)\s+(?:table|index|type|schema)\b/i);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102110000_today_decisions.sql','20261102120000_customer_map.sql'");
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    expect(result.sqlTests.indexOf('supabase/tests/customer_map.sql')).toBe(result.sqlTests.indexOf('supabase/tests/recover_signal.sql') + 1);
    expect(runner.indexOf('supabase/tests/customer_map.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/today_decisions.sql'));
    const fixture = readFileSync(new URL('../../supabase/tests/customer_map.sql', import.meta.url), 'utf8');
    expect(fixture).toContain('stockflow_customer_map_gateway');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('registers the server-only customer city/PIN migration and rollback fixture', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102130000_customer_city_pin.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102120000_customer_map.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/customer_city_pin.sql')).toBe(result.sqlTests.indexOf('supabase/tests/customer_map.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102120000_customer_map.sql','20261102130000_customer_city_pin.sql'");
    expect(runner.indexOf('supabase/tests/customer_city_pin.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/customer_map.sql'));
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    const fixture = readFileSync(new URL('../../supabase/tests/customer_city_pin.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    const migration = source.get(name)!;
    expect(migration).toContain('stockflow_clean_city');
    expect([...migration.matchAll(/create(?: or replace)? function ([^(]+)/g)].map(match => match[1])).toEqual([
      'private.stockflow_clean_city', 'private.stockflow_sync_tally_customers',
    ]);
  });
  it('registers PIN placement after centroids with rollback tests and ASCII replay', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102150000_pin_placement_gateway.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102140000_pin_centroids.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102140000_pin_centroids.sql','20261102150000_pin_placement_gateway.sql'");
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    expect(result.sqlTests.indexOf('supabase/tests/pin_placement.sql')).toBe(result.sqlTests.indexOf('supabase/tests/pin_centroids.sql') + 1);
    expect(runner.indexOf('supabase/tests/pin_placement.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/pin_centroids.sql'));
    expect(source.get(name)).toContain("'get_pin_labs'");
    const fixture = readFileSync(new URL('../../supabase/tests/pin_placement.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (let n = 9; n <= 15; n++) expect(fixture).toContain('PASS M' + n + ':');
  });
  it('registers automatic links after GUID rename with AL1-AL10 regression coverage', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102180000_customer_auto_link.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102170000_customer_rename_by_guid.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/customer_auto_link.sql')).toBe(result.sqlTests.indexOf('supabase/tests/customer_rename_guid.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102170000_customer_rename_by_guid.sql','20261102180000_customer_auto_link.sql'");
    expect(runner.indexOf('supabase/tests/customer_auto_link.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/customer_rename_guid.sql'));
    expect(source.get(name)).toContain('tally-auto-link');
    const fixture = readFileSync(new URL('../../supabase/tests/customer_auto_link.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (let n = 1; n <= 10; n++) expect(fixture).toContain("'AL" + n + "'");
  });
  it('registers GUID rename after check-ins and runs its regression after city/PIN', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102170000_customer_rename_by_guid.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102160000_visit_checkins.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/customer_rename_guid.sql')).toBe(result.sqlTests.indexOf('supabase/tests/customer_city_pin.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102160000_visit_checkins.sql','20261102170000_customer_rename_by_guid.sql'");
    expect(runner.indexOf('supabase/tests/customer_rename_guid.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/customer_city_pin.sql'));
    expect(source.get(name)).toContain('customer_sync_conflict');
    const fixture = readFileSync(new URL('../../supabase/tests/customer_rename_guid.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (let n = 1; n <= 6; n++) expect(fixture).toContain("'RG" + n + "'");
  });
  it('registers GPS check-ins after PIN placement with K1-K7 rollback tests', () => {
    const result = pricingReleasePreflight(original, source);
    const name = '20261102160000_visit_checkins.sql';
    expect(releaseOrder(result).indexOf(name)).toBe(releaseOrder(result).indexOf('20261102150000_pin_placement_gateway.sql') + 1);
    expect(original.migrations.find((entry: { localFile: string }) => entry.localFile === name)?.status).toBe('exact_normalized_match');
    expect(result.sqlTests.indexOf('supabase/tests/visit_checkins.sql')).toBe(result.sqlTests.indexOf('supabase/tests/pin_placement.sql') + 1);
    const runner = readFileSync(new URL('../pricing-migration-local.ps1', import.meta.url), 'utf8');
    expect(runner).toContain("'20261102150000_pin_placement_gateway.sql','20261102160000_visit_checkins.sql'");
    expect(runner.indexOf('supabase/tests/visit_checkins.sql')).toBeGreaterThan(runner.indexOf('supabase/tests/pin_placement.sql'));
    expect(runner.split('').every(character => character.charCodeAt(0) < 128)).toBe(true);
    const fixture = readFileSync(new URL('../../supabase/tests/visit_checkins.sql', import.meta.url), 'utf8');
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (let n = 1; n <= 7; n++) expect(fixture).toContain('K' + n + ' PASS:');
    expect(source.get(name)).toContain('create table private.stockflow_visit_checkins');
  });
  it('keeps to-order fixtures on real gateways with constrained literals', () => {
    const fixture = readFileSync(new URL('../../supabase/tests/to_order_list.sql', import.meta.url), 'utf8');
    expect(fixture).not.toMatch(/(?:insert\s+into|update)\s+private\.stockflow_(?:orders|order_lines|order_events|order_pricing_decisions|billing_snapshots)\b/i);
    expect(fixture).not.toMatch(/is\s+distinct\s+from\s+case\b/i);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (const action of ['create_order', 'transition_order']) expect(fixture).toContain(`'${action}'`);
    const literals = (sql: string) => [...sql.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    const policy = source.get('20260902091533_centralize_order_policy.sql')!;
    const states = new Set(literals(policy.split('insert into private.stockflow_order_states(status, terminal) values')[1].split(';')[0]));
    for (const status of ['awaiting_confirmation', 'confirmed']) expect(states.has(status), status).toBe(true);
    expect(policy).toContain("('awaiting_confirmation','confirmed',array[");
    const member = source.get('20260830071657_create_stockflow_member_allowlist.sql')!;
    const statuses = new Set(literals(member.match(/check \(status in \(([^)]+)\)\)/)![1]));
    for (const status of ['active', 'suspended']) expect(statuses.has(status), status).toBe(true);
    const roles = source.get('20261025090000_billing_role.sql')!.match(/check \(role = any \(array\[([^\]]+)\]/)![1];
    expect(literals(roles)).toContain('administrator');
    const sql = [...source.values()].join('\n');
    const orderTable = sql.match(/create table(?: if not exists)? private\.stockflow_orders\s*\([\s\S]+?\n\);/i)![0];
    const sourceChecks = [...orderTable.matchAll(/check\s*\(source\s+in\s*\(([^)]+)\)/gi)];
    expect(sourceChecks.length).toBeGreaterThan(0);
    for (const check of sourceChecks) expect(literals(check[1])).toContain('phone');
    const migration = source.get('20261028090000_to_order_list.sql')!;
    expect(migration).toContain("coalesce(p_payload->>'view','')='to_order'");
    expect(migration).toContain('return public.stockflow_requirements_gateway_before_to_order(p_gateway_key,p_actor_email,p_action,p_payload)');
    // Keep the open-demand predicate identical to the existing reader.
    const previous = source.get('20261011090000_requirements_decision_view.sql')!;
    const excluded = /o\.status not in \([^)]+\)/;
    expect(migration.match(excluded)?.[0]).toBe(previous.match(excluded)?.[0]);
    expect(migration).toContain('sum(greatest(l.quantity-l.fulfilled_quantity,0))');
  });
  it('patches exactly the live sales import and keeps unit fixtures on real gateways', () => {
    const migration = source.get('20261026150000_rate_check_units.sql')!;
    const anchor = migration.split('$anchor$')[1];
    const importer = source.get('20260921110000_observable_pricing_evidence_import.sql')!.replace(/\r/g, '');
    expect(importer.split(anchor).length - 1).toBe(1);
    expect(migration).toContain("pg_get_functiondef('private.stockflow_import_tally_pricing_evidence()'::regprocedure)");
    expect(migration).toContain("nullif(btrim(entry->>'unit'),'')");
    const fixture = readFileSync(new URL('../../supabase/tests/rate_check_units.sql', import.meta.url), 'utf8');
    expect(fixture).not.toMatch(/(?:insert\s+into|update)\s+private\.stockflow_(?:orders|order_lines|order_pricing_decisions|billing_snapshots|order_tally_invoices)\b/i);
    expect(fixture).not.toMatch(/is\s+distinct\s+from\s+case\b/i);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (const action of ['create_order', 'apply_governed_order_pricing', 'transition_order', 'get_order_pricing']) {
      expect(fixture).toContain(`'${action}'`);
    }
  });
  it('keeps push fixtures on real order gateways and valid member/state literals', () => {
    const fixture = readFileSync(new URL('../../supabase/tests/push_alerts.sql', import.meta.url), 'utf8');
    expect(fixture).not.toMatch(/insert\s+into\s+private\.stockflow_(?:orders|order_events|order_lines|billing_snapshots)\b/i);
    expect(fixture).not.toMatch(/update\s+private\.stockflow_(?:orders|order_events|order_lines)\b/i);
    expect(fixture).not.toContain("'draft'");
    expect(fixture).not.toMatch(/is\s+distinct\s+from\s+case\b/i);
    expect(fixture).not.toMatch(/[\u00c2\u00c3\ufffd]/);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    for (const action of ['create_order', 'transition_order', 'save_fulfilment', 'set_order_assignee']) {
      expect(fixture).toContain(`'${action}'`);
    }
    const literals = (sql: string) => [...sql.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    const statesSql = source.get('20260902091533_centralize_order_policy.sql')!
      .split('insert into private.stockflow_order_states(status, terminal) values')[1].split(';')[0];
    const states = new Set(literals(statesSql));
    const transitions = [...fixture.matchAll(/push_test_transition\(o,'([^']+)'/g)].map((match) => match[1]);
    expect(transitions.length).toBeGreaterThan(0);
    for (const status of ['awaiting_confirmation', ...transitions]) expect(states.has(status), status).toBe(true);
    const transitionRules = source.get('20260902091533_centralize_order_policy.sql')!;
    let previous = 'awaiting_confirmation';
    for (const status of transitions) {
      expect(transitionRules).toContain(`('${previous}','${status}',array[`);
      previous = status;
    }
    const memberSql = source.get('20260830071657_create_stockflow_member_allowlist.sql')!;
    const memberStatuses = new Set(literals(memberSql.match(/check \(status in \(([^)]+)\)\)/)![1]));
    const rolesSql = source.get('20261025090000_billing_role.sql')!.match(/check \(role = any \(array\[([^\]]+)\]/)![1];
    const roles = new Set(literals(rolesSql));
    const memberInserts = [...fixture.matchAll(/insert into public\.stockflow_members[^;]+;/g)];
    expect(memberInserts).toHaveLength(2);
    for (const [statement] of memberInserts) {
      for (const value of literals(statement.split('values')[1])) {
        if (!value.includes('@')) expect(roles.has(value) || memberStatuses.has(value), value).toBe(true);
      }
    }
    for (const match of fixture.matchAll(/update public\.stockflow_members set status\s*=\s*'([^']+)'/g)) {
      expect(memberStatuses.has(match[1]), match[1]).toBe(true);
    }
    const roleSets = [...fixture.matchAll(/set roles\s*=\s*array\[([^\]]+)\]/g)];
    for (const match of roleSets) {
      const values = literals(match[1]);
      expect(new Set(values).size).toBe(values.length);
      for (const role of values) expect(roles.has(role), role).toBe(true);
    }
    const pushSql = source.get('20261026140000_push_alerts.sql')!;
    const outcomes = new Set(literals(pushSql.match(/status text not null check \(status in \(([^)]+)\)/)![1]));
    for (const match of fixture.matchAll(/'outcome',\s*'([^']+)'/g)) expect(outcomes.has(match[1]), match[1]).toBe(true);
    const scopesSql = source.get('20260902145535_enforce_order_scope_and_state_constraints.sql')!;
    const scopes = new Set(literals(scopesSql.match(/check \(scope in \(([^)]+)\)\)/)![1]));
    for (const match of fixture.matchAll(/set scope\s*=\s*'([^']+)'/g)) expect(scopes.has(match[1]), match[1]).toBe(true);
  });
  it('validates the saved production evidence after deployment', () => {
    const result = pricingReleasePreflight(original, source);
    expect(result.pending).toEqual([
      '20261118090000_control_null_and_source_time.sql',
      '20261118100000_deferred_economic_rebuild.sql',
      '20261118110000_reconciliation_rounding.sql',
      '20261118120000_cron_log_trim.sql',
      '20261118130000_catalog_current_columns.sql',
      '20261122090000_economic_result_pruning.sql',
      '20261122100000_sync_error_domain.sql',
      '20261122110000_omission_scope.sql',
      '20261122120000_company_gp_model.sql',
      '20261129090000_visit_reasons.sql',
      '20261129100000_accounts_no_territory.sql',
      '20261129110000_growth_read.sql',
      '20261129120000_growth_p1b.sql',
      '20261129130000_growth_tree_lists.sql',
      '20261129140000_growth_inbox.sql',
      '20261129150000_growth_gp.sql',
      '20261129160000_growth_item_kind.sql',
      '20261129170000_growth_margin.sql',
      '20261129180000_growth_billed_below.sql',
      '20261129190000_growth_price_cards.sql',
      '20261130090000_growth_integer_paise.sql',
      '20261130091000_growth_lab_coverage.sql',
      '20261130100000_coverage_exception_date.sql',
      '20261130110000_growth_lab_total_business.sql',
      '20261130120000_contact_decision_roles.sql',
      '20261130130000_batch_item_mappings.sql',
      '20261130140000_brand_line_tree.sql',
      '20261130150000_growth_brands.sql',
      '20261130160000_economic_covered_segments.sql',
      '20261130170000_growth_lab_months.sql',
      '20261130175000_voucher_lookup_indexes.sql',
      '20261130180000_economic_item_areas.sql',
      '20261130190000_brand_group_inherit.sql',
      '20261130200000_economic_prune_schedule.sql',
      '20261201090000_growth_target_margin_lift.sql',
      '20261201100000_growth_detail_by_tally_item.sql',
      '20261201110000_growth_lapsing_labs.sql',
      '20261206090000_stock_cover.sql',
      '20261206100000_price_outcomes.sql',
      '20261206110000_data_checks.sql',
      '20261206120000_idle_stock.sql',
      '20261213090000_observed_price_changes.sql',
      '20261214090000_unlinked_po_receipts.sql',
      '20261214100000_company_letterhead.sql',
      '20261215090000_growth_declining_labs.sql',
      '20261215100000_letterhead_extras.sql',
      '20261216090000_stock_on_po.sql',
      '20261216100000_stock_item_detail.sql',
      '20261216110000_idle_stock_speed.sql',
      '20261217090000_late_pos.sql',
      '20261217100000_reorder_check.sql',
      '20261217110000_idle_buyers.sql',
      '20261220090000_growth_period.sql',
      '20261220100000_growth_period_labs.sql',
      '20261220110000_growth_period_profit.sql',
      '20261227090000_economics_read_speed.sql',
      '20261227100000_economic_line_reads.sql',
      '20261227110000_economic_products_read.sql',
      '20261227120000_economic_cost_review.sql',
      '20261227130000_data_speed_report.sql',
      '20270103090000_po_quantity_corrections.sql',
      '20270103100000_item_forecast_trial.sql',
      '20270103120000_import_exception_hygiene.sql',
      '20270103130000_voucher_exclusions.sql',
      '20270103140000_growth_cohorts.sql',
      '20270103150000_reorder_point.sql',
      '20270103160000_item_demand_estimates.sql',
      '20270103170000_growth_new_labs.sql',
      '20270103180000_lab_tiers.sql',
      '20270110100000_economic_delta_upload.sql',
      '20270110110000_foc_cost_charged.sql',
      '20270117100000_go_live_adoption.sql',
      '20270117110000_customer_tiers.sql',
      '20270117120000_lab_tiers_quarterly.sql',
      '20270117130000_health_per_instrument.sql',
      '20270124100000_errored_voucher_exclusion.sql',
      '20270131100000_economics_read_deterministic_order.sql',
      '20270131110000_economics_detail_open_exceptions_once.sql',
      '20270131120000_economics_detail_slim_targets.sql',
      '20270131130000_opportunity_outcomes_ist_date.sql', '20270207100000_growth_account_read.sql',
      '20270221090000_accounts_money_mask.sql',
      '20270221100000_go_live_daily.sql',
      '20270221110000_usage_events.sql',
      '20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql', '20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql',
    ]);
    expect(releaseOrder(result).filter((name) => name !== '20261130175000_voucher_lookup_indexes.sql').slice(-137)).toEqual([
      '20261030100000_economic_rebuild_containment.sql',
      '20261030101000_sales_coverage.sql',
      '20261030110000_economics_candidate_rebuild.sql',
      '20261030130000_wallet_v2.sql',
      '20261031090000_wallet_diagnosis.sql',
      '20261031120000_wallet_actions.sql',
      '20261031130000_wallet_my_actions.sql',
      '20261031140000_power_map_enhancement.sql',
      '20261031150000_power_map_influence.sql',
      '20261102090000_po_tally_receipts.sql',
      '20261102100000_contract_windows.sql',
      '20261102110000_today_decisions.sql',
      '20261102120000_customer_map.sql',
      '20261102130000_customer_city_pin.sql',
      '20261102140000_pin_centroids.sql',
      '20261102150000_pin_placement_gateway.sql',
      '20261102160000_visit_checkins.sql',
      '20261102170000_customer_rename_by_guid.sql',
      '20261102180000_customer_auto_link.sql',
      '20261102190000_wallet_test_volume.sql',
      '20261102191000_lab_size_reports.sql',
      '20261102192000_instrument_rental_registration.sql',
      '20261102193000_pin_move_management_only.sql',
      '20261116090000_lab_mix_reports.sql',
      '20261116100000_brand_mapping.sql',
      '20261116110000_brand_prospects.sql',
      '20261116120000_wallet_special_tests.sql',
      '20261116130000_recover_signal.sql',
      '20261116140000_lab_size_specials.sql',
      '20261116160000_wallet_verification.sql',
      '20261116170000_prospects_focus_first.sql',
      '20261117090000_supplier_prices_safe_delete.sql',
      '20261118090000_control_null_and_source_time.sql',
      '20261118100000_deferred_economic_rebuild.sql',
      '20261118110000_reconciliation_rounding.sql',
      '20261118120000_cron_log_trim.sql',
      '20261118130000_catalog_current_columns.sql',
      '20261122090000_economic_result_pruning.sql',
      '20261122100000_sync_error_domain.sql',
      '20261122110000_omission_scope.sql',
      '20261122120000_company_gp_model.sql',
      '20261129090000_visit_reasons.sql',
      '20261129100000_accounts_no_territory.sql',
      '20261129110000_growth_read.sql',
      '20261129120000_growth_p1b.sql',
      '20261129130000_growth_tree_lists.sql',
      '20261129140000_growth_inbox.sql',
      '20261129150000_growth_gp.sql',
      '20261129160000_growth_item_kind.sql',
      '20261129170000_growth_margin.sql',
      '20261129180000_growth_billed_below.sql',
      '20261129190000_growth_price_cards.sql',
      '20261130090000_growth_integer_paise.sql',
      '20261130091000_growth_lab_coverage.sql',
      '20261130100000_coverage_exception_date.sql',
      '20261130110000_growth_lab_total_business.sql',
      '20261130120000_contact_decision_roles.sql',
      '20261130130000_batch_item_mappings.sql',
      '20261130140000_brand_line_tree.sql',
      '20261130150000_growth_brands.sql',
      '20261130160000_economic_covered_segments.sql',
      '20261130170000_growth_lab_months.sql',
      '20261130180000_economic_item_areas.sql',
      '20261130190000_brand_group_inherit.sql',
      '20261130200000_economic_prune_schedule.sql',
      '20261201090000_growth_target_margin_lift.sql',
      '20261201100000_growth_detail_by_tally_item.sql',
      '20261201110000_growth_lapsing_labs.sql',
      '20261206090000_stock_cover.sql',
      '20261206100000_price_outcomes.sql',
      '20261206110000_data_checks.sql',
      '20261206120000_idle_stock.sql',
      '20261213090000_observed_price_changes.sql',
      '20261214090000_unlinked_po_receipts.sql',
      '20261214100000_company_letterhead.sql',
      '20261215090000_growth_declining_labs.sql',
      '20261215100000_letterhead_extras.sql',
      '20261216090000_stock_on_po.sql',
      '20261216100000_stock_item_detail.sql',
      '20261216110000_idle_stock_speed.sql',
      '20261217090000_late_pos.sql',
      '20261217100000_reorder_check.sql',
      '20261217110000_idle_buyers.sql',
      '20261220090000_growth_period.sql',
      '20261220100000_growth_period_labs.sql',
      '20261220110000_growth_period_profit.sql',
      '20261227090000_economics_read_speed.sql',
      '20261227100000_economic_line_reads.sql',
      '20261227110000_economic_products_read.sql',
      '20261227120000_economic_cost_review.sql',
      '20261227130000_data_speed_report.sql',
      '20270103090000_po_quantity_corrections.sql',
      '20270103100000_item_forecast_trial.sql',
      '20270103120000_import_exception_hygiene.sql',
      '20270103130000_voucher_exclusions.sql',
      '20270103140000_growth_cohorts.sql',
      '20270103150000_reorder_point.sql',
      '20270103160000_item_demand_estimates.sql',
      '20270103170000_growth_new_labs.sql',
      '20270103180000_lab_tiers.sql',
      '20270110100000_economic_delta_upload.sql',
      '20270110110000_foc_cost_charged.sql',
      '20270117100000_go_live_adoption.sql',
      '20270117110000_customer_tiers.sql',
      '20270117120000_lab_tiers_quarterly.sql',
      '20270117130000_health_per_instrument.sql',
      '20270124100000_errored_voucher_exclusion.sql',
      '20270131100000_economics_read_deterministic_order.sql',
      '20270131110000_economics_detail_open_exceptions_once.sql',
      '20270131120000_economics_detail_slim_targets.sql',
      '20270131130000_opportunity_outcomes_ist_date.sql', '20270207100000_growth_account_read.sql',
      '20270221090000_accounts_money_mask.sql',
      '20270221100000_go_live_daily.sql',
      '20270221110000_usage_events.sql',
      '20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql', '20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql',
    ]);
    expect(result.deployed.at(-1)?.localFile).toBe('20261117090000_supplier_prices_safe_delete.sql');
    expect(result.deployed).toHaveLength(185);
    const names = result.deployed.map((entry: { localFile: string }) => entry.localFile);
    expect(names.slice(0, 2)).toEqual([
      '20260829054025_create_stockflow_private_snapshots.sql',
      '20260830071657_create_stockflow_member_allowlist.sql',
    ]);
    expect(names.indexOf('20260902113000_equipment_installations.sql')).toBeLessThan(names.indexOf('20260902080651_harden_business_history.sql'));
    expect(releaseOrder(result).slice(-117, -31).join(' ')).not.toMatch(/archive|reset|rotate/);
    expect(result.releaseReady).toBe(false);
    expect(result.liveHistoryRechecked).toBe(false);
  });
  it('accepts documented CRLF normalization without modifying source', () => {
    const crlf = new Map([...source].map(([name, sql]) => [name, sql.replace(/\r/g, '').replace(/\n/g, '\r\n')]));
    const result = pricingReleasePreflight(original, crlf);
    expect(result.pending).toEqual([
      '20261118090000_control_null_and_source_time.sql',
      '20261118100000_deferred_economic_rebuild.sql',
      '20261118110000_reconciliation_rounding.sql',
      '20261118120000_cron_log_trim.sql',
      '20261118130000_catalog_current_columns.sql',
      '20261122090000_economic_result_pruning.sql',
      '20261122100000_sync_error_domain.sql',
      '20261122110000_omission_scope.sql',
      '20261122120000_company_gp_model.sql',
      '20261129090000_visit_reasons.sql',
      '20261129100000_accounts_no_territory.sql',
      '20261129110000_growth_read.sql',
      '20261129120000_growth_p1b.sql',
      '20261129130000_growth_tree_lists.sql',
      '20261129140000_growth_inbox.sql',
      '20261129150000_growth_gp.sql',
      '20261129160000_growth_item_kind.sql',
      '20261129170000_growth_margin.sql',
      '20261129180000_growth_billed_below.sql',
      '20261129190000_growth_price_cards.sql',
      '20261130090000_growth_integer_paise.sql',
      '20261130091000_growth_lab_coverage.sql',
      '20261130100000_coverage_exception_date.sql',
      '20261130110000_growth_lab_total_business.sql',
      '20261130120000_contact_decision_roles.sql',
      '20261130130000_batch_item_mappings.sql',
      '20261130140000_brand_line_tree.sql',
      '20261130150000_growth_brands.sql',
      '20261130160000_economic_covered_segments.sql',
      '20261130170000_growth_lab_months.sql',
      '20261130175000_voucher_lookup_indexes.sql',
      '20261130180000_economic_item_areas.sql',
      '20261130190000_brand_group_inherit.sql',
      '20261130200000_economic_prune_schedule.sql',
      '20261201090000_growth_target_margin_lift.sql',
      '20261201100000_growth_detail_by_tally_item.sql',
      '20261201110000_growth_lapsing_labs.sql',
      '20261206090000_stock_cover.sql',
      '20261206100000_price_outcomes.sql',
      '20261206110000_data_checks.sql',
      '20261206120000_idle_stock.sql',
      '20261213090000_observed_price_changes.sql',
      '20261214090000_unlinked_po_receipts.sql',
      '20261214100000_company_letterhead.sql',
      '20261215090000_growth_declining_labs.sql',
      '20261215100000_letterhead_extras.sql',
      '20261216090000_stock_on_po.sql',
      '20261216100000_stock_item_detail.sql',
      '20261216110000_idle_stock_speed.sql',
      '20261217090000_late_pos.sql',
      '20261217100000_reorder_check.sql',
      '20261217110000_idle_buyers.sql',
      '20261220090000_growth_period.sql',
      '20261220100000_growth_period_labs.sql',
      '20261220110000_growth_period_profit.sql',
      '20261227090000_economics_read_speed.sql',
      '20261227100000_economic_line_reads.sql',
      '20261227110000_economic_products_read.sql',
      '20261227120000_economic_cost_review.sql',
      '20261227130000_data_speed_report.sql',
      '20270103090000_po_quantity_corrections.sql',
      '20270103100000_item_forecast_trial.sql',
      '20270103120000_import_exception_hygiene.sql',
      '20270103130000_voucher_exclusions.sql',
      '20270103140000_growth_cohorts.sql',
      '20270103150000_reorder_point.sql',
      '20270103160000_item_demand_estimates.sql',
      '20270103170000_growth_new_labs.sql',
      '20270103180000_lab_tiers.sql',
      '20270110100000_economic_delta_upload.sql',
      '20270110110000_foc_cost_charged.sql',
      '20270117100000_go_live_adoption.sql',
      '20270117110000_customer_tiers.sql',
      '20270117120000_lab_tiers_quarterly.sql',
      '20270117130000_health_per_instrument.sql',
      '20270124100000_errored_voucher_exclusion.sql',
      '20270131100000_economics_read_deterministic_order.sql',
      '20270131110000_economics_detail_open_exceptions_once.sql',
      '20270131120000_economics_detail_slim_targets.sql',
      '20270131130000_opportunity_outcomes_ist_date.sql', '20270207100000_growth_account_read.sql',
      '20270221090000_accounts_money_mask.sql',
      '20270221100000_go_live_daily.sql',
      '20270221110000_usage_events.sql',
      '20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql', '20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql',
    ]);
    expect(releaseOrder(result).filter((name) => name !== '20261130175000_voucher_lookup_indexes.sql').slice(-138)).toEqual([
      '20261030091000_instrument_register_read.sql',
      '20261030100000_economic_rebuild_containment.sql',
      '20261030101000_sales_coverage.sql',
      '20261030110000_economics_candidate_rebuild.sql',
      '20261030130000_wallet_v2.sql',
      '20261031090000_wallet_diagnosis.sql',
      '20261031120000_wallet_actions.sql',
      '20261031130000_wallet_my_actions.sql',
      '20261031140000_power_map_enhancement.sql',
      '20261031150000_power_map_influence.sql',
      '20261102090000_po_tally_receipts.sql',
      '20261102100000_contract_windows.sql',
      '20261102110000_today_decisions.sql',
      '20261102120000_customer_map.sql',
      '20261102130000_customer_city_pin.sql',
      '20261102140000_pin_centroids.sql',
      '20261102150000_pin_placement_gateway.sql',
      '20261102160000_visit_checkins.sql',
      '20261102170000_customer_rename_by_guid.sql',
      '20261102180000_customer_auto_link.sql',
      '20261102190000_wallet_test_volume.sql',
      '20261102191000_lab_size_reports.sql',
      '20261102192000_instrument_rental_registration.sql',
      '20261102193000_pin_move_management_only.sql',
      '20261116090000_lab_mix_reports.sql',
      '20261116100000_brand_mapping.sql',
      '20261116110000_brand_prospects.sql',
      '20261116120000_wallet_special_tests.sql',
      '20261116130000_recover_signal.sql',
      '20261116140000_lab_size_specials.sql',
      '20261116160000_wallet_verification.sql',
      '20261116170000_prospects_focus_first.sql',
      '20261117090000_supplier_prices_safe_delete.sql',
      '20261118090000_control_null_and_source_time.sql',
      '20261118100000_deferred_economic_rebuild.sql',
      '20261118110000_reconciliation_rounding.sql',
      '20261118120000_cron_log_trim.sql',
      '20261118130000_catalog_current_columns.sql',
      '20261122090000_economic_result_pruning.sql',
      '20261122100000_sync_error_domain.sql',
      '20261122110000_omission_scope.sql',
      '20261122120000_company_gp_model.sql',
      '20261129090000_visit_reasons.sql',
      '20261129100000_accounts_no_territory.sql',
      '20261129110000_growth_read.sql',
      '20261129120000_growth_p1b.sql',
      '20261129130000_growth_tree_lists.sql',
      '20261129140000_growth_inbox.sql',
      '20261129150000_growth_gp.sql',
      '20261129160000_growth_item_kind.sql',
      '20261129170000_growth_margin.sql',
      '20261129180000_growth_billed_below.sql',
      '20261129190000_growth_price_cards.sql',
      '20261130090000_growth_integer_paise.sql',
      '20261130091000_growth_lab_coverage.sql',
      '20261130100000_coverage_exception_date.sql',
      '20261130110000_growth_lab_total_business.sql',
      '20261130120000_contact_decision_roles.sql',
      '20261130130000_batch_item_mappings.sql',
      '20261130140000_brand_line_tree.sql',
      '20261130150000_growth_brands.sql',
      '20261130160000_economic_covered_segments.sql',
      '20261130170000_growth_lab_months.sql',
      '20261130180000_economic_item_areas.sql',
      '20261130190000_brand_group_inherit.sql',
      '20261130200000_economic_prune_schedule.sql',
      '20261201090000_growth_target_margin_lift.sql',
      '20261201100000_growth_detail_by_tally_item.sql',
      '20261201110000_growth_lapsing_labs.sql',
      '20261206090000_stock_cover.sql',
      '20261206100000_price_outcomes.sql',
      '20261206110000_data_checks.sql',
      '20261206120000_idle_stock.sql',
      '20261213090000_observed_price_changes.sql',
      '20261214090000_unlinked_po_receipts.sql',
      '20261214100000_company_letterhead.sql',
      '20261215090000_growth_declining_labs.sql',
      '20261215100000_letterhead_extras.sql',
      '20261216090000_stock_on_po.sql',
      '20261216100000_stock_item_detail.sql',
      '20261216110000_idle_stock_speed.sql',
      '20261217090000_late_pos.sql',
      '20261217100000_reorder_check.sql',
      '20261217110000_idle_buyers.sql',
      '20261220090000_growth_period.sql',
      '20261220100000_growth_period_labs.sql',
      '20261220110000_growth_period_profit.sql',
      '20261227090000_economics_read_speed.sql',
      '20261227100000_economic_line_reads.sql',
      '20261227110000_economic_products_read.sql',
      '20261227120000_economic_cost_review.sql',
      '20261227130000_data_speed_report.sql',
      '20270103090000_po_quantity_corrections.sql',
      '20270103100000_item_forecast_trial.sql',
      '20270103120000_import_exception_hygiene.sql',
      '20270103130000_voucher_exclusions.sql',
      '20270103140000_growth_cohorts.sql',
      '20270103150000_reorder_point.sql',
      '20270103160000_item_demand_estimates.sql',
      '20270103170000_growth_new_labs.sql',
      '20270103180000_lab_tiers.sql',
      '20270110100000_economic_delta_upload.sql',
      '20270110110000_foc_cost_charged.sql',
      '20270117100000_go_live_adoption.sql',
      '20270117110000_customer_tiers.sql',
      '20270117120000_lab_tiers_quarterly.sql',
      '20270117130000_health_per_instrument.sql',
      '20270124100000_errored_voucher_exclusion.sql',
      '20270131100000_economics_read_deterministic_order.sql',
      '20270131110000_economics_detail_open_exceptions_once.sql',
      '20270131120000_economics_detail_slim_targets.sql',
      '20270131130000_opportunity_outcomes_ist_date.sql', '20270207100000_growth_account_read.sql',
      '20270221090000_accounts_money_mask.sql',
      '20270221100000_go_live_daily.sql',
      '20270221110000_usage_events.sql',
      '20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql', '20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql', '20270302090000_economic_payback_trend.sql', '20270303090000_account_tiers.sql', '20270304090000_order_kpi_gateway.sql', '20270305090000_balance_orders.sql', '20270305100000_balance_order_read_model.sql', '20270305110000_balance_order_kpi.sql', '20270305120000_balance_order_attention.sql', '20270305130000_balance_split_reason.sql', '20270305140000_backlog_filter.sql',
    ]);
  });
  it('rejects changed SQL including changes inside literals', () => {
    const files = new Map(source);
    const name = original.migrations[0].localFile;
    files.set(name, `${files.get(name)}\nselect 'changed';`);
    expect(() => pricingReleasePreflight(original, files)).toThrow('hash changed');
  });
  it('rejects missing or newly unmapped files', () => {
    const files = new Map(source);
    files.delete(original.migrations[0].localFile);
    expect(() => pricingReleasePreflight(original, files)).toThrow('Missing migration');
    files.set(original.migrations[0].localFile, source.get(original.migrations[0].localFile)!);
    files.set('20260916000000_unreviewed.sql', 'select 1;');
    expect(() => pricingReleasePreflight(original, files)).toThrow('Unmapped');
  });
  it('rejects historical migrations relabeled as pending', () => {
    const evidence = structuredClone(original);
    Object.assign(evidence.migrations[1], { status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('Unreviewed pending');
  });
  it('rejects duplicate local entries and remote versions', () => {
    const evidence = structuredClone(original);
    evidence.migrations.push(evidence.migrations[0]);
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('duplicate local');
    evidence.migrations.pop();
    evidence.migrations[1].remoteVersion = evidence.migrations[0].remoteVersion;
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('duplicate remote');
  });
  it('rejects unreviewed statuses and inconsistent exact-match hashes', () => {
    const evidence = structuredClone(original);
    evidence.migrations[0].status = 'assumed_match';
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('Unreviewed migration status');
    evidence.migrations[0].status = 'exact_normalized_match';
    evidence.migrations[0].remoteSha256 = '0'.repeat(64);
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('Inconsistent exact match');
  });
  it('rejects evidence for another project', () => {
    expect(() => pricingReleasePreflight({ ...original, projectId: 'other' }, source)).toThrow('Unexpected evidence project');
  });
  it('does not certify release readiness merely because every migration is deployed', () => {
    const evidence = structuredClone(original);
    for (const entry of evidence.migrations) {
      if (entry.status !== 'not_deployed') continue;
      entry.localSha256 = createHash('sha256').update(source.get(entry.localFile)!.replace(/\r/g, '').trim(), 'utf8').digest('hex');
      Object.assign(entry, { status: 'exact_normalized_match', remoteVersion: entry.localFile.slice(0, 14), remoteSha256: entry.localSha256 });
    }
    const result = pricingReleasePreflight(evidence, source);
    expect(result.pending).toEqual([]);
    expect(result.releaseReady).toBe(false);
    expect(result.liveHistoryRechecked).toBe(false);
    expect(result.blockers).toContain('Complete staff-login acceptance against an isolated deployed candidate.');
  });
  it('rejects reviewed pending SQL that predates the deployed history', () => {
    const evidence = structuredClone(original);
    const entry = evidence.migrations.find((item: { localFile: string }) => item.localFile === '20260927180000_snapshot_pricing_import_privilege.sql');
    expect(entry).toBeDefined();
    Object.assign(entry!, { status: 'not_deployed', remoteVersion: null, remoteSha256: null });
    expect(() => pricingReleasePreflight(evidence, source)).toThrow('Pending migration predates deployed history');
  });
});
