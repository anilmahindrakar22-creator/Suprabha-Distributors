// Written for review; not run in the builder session. Run with the normal pricing-browser Playwright project.
import { expect, test, type Page } from '@playwright/test';
import type { AccountRow, AccountsResponse } from '../../lib/account-types';
import type { Today } from '../../lib/today';
import { orderBootstrap, orderSummary } from '../fixtures/api-builders';

const customerId = '11111111-1111-4111-8111-111111111111';
const territoryId = '22222222-2222-4222-8222-222222222222';
const instrumentId = '33333333-3333-4333-8333-333333333333';
const signalA = '44444444-4444-4444-8444-444444444444';
const signalB = '55555555-5555-4555-8555-555555555555';
const now = '2026-12-11T09:00:00Z';
const base: AccountRow = { id: customerId, name: 'Care Lab', city: 'Kalaburagi', appContacts: [], owner: { email: 'sales@example.test', territoryId, territoryName: 'West', since: '2026-10-01', version: 3 }, location: null, lastVisit: null, nextVisitOn: '2026-12-20', lastOrderOn: null, class: { state: 'not_available', monthlyPaise: null, window: { from: '2026-07-01', to: '2026-09-30' } } };
const accounts = (flags: Partial<AccountsResponse>): AccountsResponse => ({
  accounts: [base], page: { page: 1, pageSize: 50, total: 1 }, owners: [], territories: [{ id: territoryId, name: 'West' }],
  canAssign: false, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'sales@example.test', today: '2026-12-11',
  classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' }, ...flags,
});
const labAreas = [{ code: 'IMMUNO', name: 'Immunoassay' }, { code: 'HAEM', name: 'Haematology' }, { code: 'CULTURE', name: 'Culture' }];
const instrument = (over: Record<string, unknown> = {}) => ({
  id: instrumentId, customerId, area: 'IMMUNO', brand: 'Mindray', model: 'CL-900', ownership: 'rented', installedYear: 2021, installedApprox: true,
  contractEndsOn: null, supplier: 'Hubli Dealer', source: 'seen', plannedOn: null, plannedNote: null, step: 'none', stepOn: null, status: 'active', version: 1,
  dueOn: '2027-07-01', dueSource: 'age', daysLeft: 202, windowOpen: true, expectedStep: 'demo_done', overdue: false, ...over,
});
const jump = { id: signalA, kind: 'jump', area: 'IMMUNO', tallyItemKey: 'Dengue NS1 card', detail: { before: [12, 12, 12, 12, 12, 12], after: [21, 21], label: 'Dengue NS1 card' }, detectedOn: '2026-12-10', version: 1 };
const newLab = { id: signalB, kind: 'new_lab', area: null, tallyItemKey: null, detail: { firstSaleOn: '2026-12-01' }, detectedOn: '2026-12-09', version: 1 };

type Watch = { instruments: ReturnType<typeof instrument>[]; signals: typeof jump[] | Array<typeof jump | typeof newLab> };
async function mockWatch(page: Page, state: Watch) {
  const requests: string[] = []; const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/instrument-watch**', async route => {
    const request = route.request(); requests.push(`${request.method()} ${new URL(request.url()).search}`);
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>; posts.push(body);
      if (body.action === 'save') { const saved = instrument({ id: instrumentId, brand: body.brand, model: body.model ?? null, area: body.area }); state.instruments = [saved]; return route.fulfill({ json: { instrument: saved } }); }
      const signal = (state.signals as Array<typeof jump>).find(item => item.id === body.id);
      state.signals = (state.signals as Array<typeof jump>).filter(item => item.id !== body.id);
      return route.fulfill({ json: { signal: { id: body.id, customerId, kind: signal?.kind ?? 'jump', area: signal?.area ?? null, tallyItemKey: signal?.tallyItemKey ?? null, status: body.status, note: body.note ?? null, instrumentId: body.instrumentId ?? null, version: 2 } } });
    }
    const view = new URL(request.url()).searchParams.get('view');
    if (view === 'lab') return route.fulfill({ json: { customer: { id: customerId, name: 'Care Lab', town: 'Kalaburagi' }, instruments: state.instruments, signals: state.signals, labAreas } });
    if (view === 'windows') return route.fulfill({ json: { rows: state.instruments.map(item => ({ instrumentId: item.id, customerId, customerName: 'Care Lab', town: 'Kalaburagi', area: item.area, brand: item.brand, model: item.model, dueOn: item.dueOn, daysLeft: item.daysLeft, dueSource: item.dueSource, step: item.step, expectedStep: item.expectedStep, overdue: item.overdue })), total: state.instruments.length, openSignals: state.signals.length, page: 1, pageSize: 20, labAreas } });
    if (view === 'signals') return route.fulfill({ json: { rows: (state.signals as Array<typeof jump>).map(item => ({ ...item, customerId, customerName: 'Care Lab', town: 'Kalaburagi' })), total: state.signals.length, page: 1, pageSize: 20 } });
    return route.fulfill({ status: 400, json: { error: 'Invalid instruments request' } });
  });
  return { requests, posts };
}
async function openAccounts(page: Page, flags: Partial<AccountsResponse>, week: unknown = { today: '2026-12-11', rows: [], more: 0, partial: [], signalsTotal: 2 }) {
  await page.route('**/api/accounts**', route => route.fulfill({ json: accounts(flags) }));
  await page.route('**/api/accounts/week', route => route.fulfill({ json: week }));
  await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
  await page.goto('/?view=accounts');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
}

test.describe('Instrument upgrade watch', () => {
  test('Sales adds an instrument on a lab and it appears in the lab Instruments section', async ({ page }) => {
    const { posts } = await mockWatch(page, { instruments: [], signals: [] });
    await openAccounts(page, { canSeeInstruments: true });
    await page.getByRole('button', { name: 'Care Lab', exact: true }).click();
    await page.getByRole('tab', { name: 'Instruments', exact: true }).click();
    await expect(page.getByText('No instruments recorded for this lab yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Add instrument', exact: true }).click();
    await page.getByLabel('Area').selectOption('IMMUNO');
    await page.getByLabel('Brand').fill('Mindray');
    await page.getByLabel('Model').fill('CL-900');
    await page.getByLabel('Installed year').fill('2021');
    await page.getByLabel('About (not exact)').check();
    await page.getByRole('button', { name: 'Save instrument' }).click();
    await expect(page.getByRole('list', { name: 'Lab instruments' }).getByText('Immunoassay · Mindray CL-900')).toBeVisible();
    await expect(page.getByText('Installed 2021 (about)')).toBeVisible();
    await expect(page.getByText('Upgrade due Jul 2027 · 202 days')).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ action: 'save', customerId, area: 'IMMUNO', brand: 'Mindray', model: 'CL-900', installedYear: 2021, installedApprox: true, source: 'seen' });
    expect(JSON.stringify(posts[0])).not.toMatch(/paise|price|rate|amount|gp/i);
  });

  test('Management sees the recorded instrument in Today Upgrades and a tap opens the lab Instruments section', async ({ page }) => {
    await mockWatch(page, { instruments: [instrument({ overdue: true, expectedStep: 'met_decision_maker', daysLeft: 20, dueOn: '2026-12-31' })], signals: [jump, newLab] });
    await mockFrame(page, 'management', { canSeeInstruments: true, canAssign: true });
    await page.goto('/?view=frame&role=management&roles=management');
    const block = page.getByRole('region', { name: 'Upgrades' });
    await expect(block).toBeVisible();
    await expect(block.getByText('Care Lab', { exact: true })).toBeVisible();
    await expect(block.getByText('Immunoassay · Mindray')).toBeVisible();
    await expect(block.getByText('Upgrade due Dec 2026 · 20 days')).toBeVisible();
    await expect(block.getByText('Next: Meet decision maker')).toHaveClass(/text-sf-danger/);
    await expect(block.getByRole('button', { name: '2 new signals' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await block.getByRole('button', { name: /Care Lab/ }).click();
    await expect(page.getByRole('region', { name: 'Instruments' }).getByText('Immunoassay · Mindray CL-900')).toBeVisible();
  });

  test('Sales converts one signal and dismisses another', async ({ page }) => {
    const { posts } = await mockWatch(page, { instruments: [instrument()], signals: [jump, newLab] });
    await openAccounts(page, { canSeeInstruments: true });
    await page.getByRole('button', { name: 'Care Lab', exact: true }).click();
    await page.getByRole('tab', { name: 'Instruments', exact: true }).click();
    const signals = page.getByRole('list', { name: 'Open signals' });
    await expect(signals.getByText('Workload up: Dengue NS1 card 12 → 21 a month')).toBeVisible();
    await expect(signals.getByText('New lab: record instruments')).toBeVisible();
    await page.getByRole('button', { name: 'Convert: Workload up: Dengue NS1 card 12 → 21 a month' }).click();
    await page.getByLabel('Which instrument is this about?').selectOption(instrumentId);
    await page.getByRole('button', { name: 'Convert', exact: true }).click();
    await expect(signals.getByText('Workload up: Dengue NS1 card 12 → 21 a month')).toHaveCount(0);
    const dismissButton = page.getByRole('button', { name: 'Dismiss: New lab: record instruments' });
    await expect(dismissButton).toBeDisabled();
    await page.getByRole('combobox', { name: 'Dismiss reason: New lab: record instruments' }).selectOption('Already known');
    await expect(dismissButton).toBeEnabled();
    expect(posts.filter(post => post.status === 'dismissed')).toHaveLength(0);
    await dismissButton.click();
    await expect(page.getByText('New lab: record instruments')).toHaveCount(0);
    expect(posts).toEqual([
      { action: 'resolve_signal', id: signalA, version: 1, status: 'converted', instrumentId },
      { action: 'resolve_signal', id: signalB, version: 1, status: 'dismissed', note: 'Already known' },
    ]);
  });

  test('Other dismissal requires a reason of at least three characters', async ({ page }) => {
    const { posts } = await mockWatch(page, { instruments: [], signals: [newLab] });
    await openAccounts(page, { canSeeInstruments: true });
    await page.getByRole('button', { name: 'Care Lab', exact: true }).click();
    await page.getByRole('tab', { name: 'Instruments', exact: true }).click();
    await page.getByRole('combobox', { name: 'Dismiss reason: New lab: record instruments' }).selectOption({ label: 'Other…' });
    const form = page.getByRole('form', { name: 'Dismiss signal' });
    await expect(form).toBeVisible();
    await form.getByLabel('Reason for dismissing').fill('ab');
    await form.getByRole('button', { name: 'Dismiss signal', exact: true }).click();
    await expect(form.getByRole('alert')).toContainText('at least 3 characters');
    expect(posts).toHaveLength(0);
    await form.getByLabel('Reason for dismissing').fill('Already recorded');
    await form.getByRole('button', { name: 'Dismiss signal', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(posts).toEqual([{ action: 'resolve_signal', id: signalB, version: 1, status: 'dismissed', note: 'Already recorded' }]);
  });

  test('Sales sees the upgrade inside Signals this week above the account list and its button opens the lab Instruments section', async ({ page }) => {
    await mockWatch(page, { instruments: [instrument()], signals: [jump, newLab] });
    await openAccounts(page, { canSeeInstruments: true, canSeeMyActions: true }, { today: '2026-12-11', rows: [{ customerId, customerName: 'Care Lab', town: 'Kalaburagi', reason: 'signal_new_lab', reasonText: 'New lab: record instruments', dueOn: null, button: 'record_instruments', targetId: signalB, alsoCount: 1 }], more: 0, partial: [], signalsTotal: 2 });
    const block = page.getByRole('region', { name: 'Signals this week' });
    await expect(block).toBeVisible();
    const toggle = block.getByRole('button', { name: 'Signals this week', exact: true });
    if (await toggle.isVisible()) await toggle.click();
    await expect(page.getByRole('region', { name: 'Upgrades due' })).toHaveCount(0);
    await expect(block.getByText('Care Lab', { exact: true })).toBeVisible();
    await expect(block.getByText('+1 more')).toBeVisible();
    await block.getByRole('button', { name: 'Record instruments for Care Lab' }).click();
    await expect(page.getByRole('region', { name: 'Instruments' }).getByText('Immunoassay · Mindray CL-900')).toBeVisible();
  });
  test('Operations sees no Upgrades block and no instrument request is made', async ({ page }) => {
    const { requests } = await mockWatch(page, { instruments: [instrument()], signals: [jump] });
    await openAccounts(page, { canSeeInstruments: undefined, actorEmail: 'ops@example.test' });
    await expect(page.getByRole('list', { name: 'Accounts' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Instruments for/ })).toHaveCount(0);
    await mockFrame(page, 'operations', { canSeeInstruments: undefined });
    await page.goto('/?view=frame&role=operations&roles=operations');
    await expect(page.getByRole('region', { name: 'Upgrades' })).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(requests).toEqual([]);
  });
});

// Same frame mocks as today.spec.ts, for a management user with an empty Today.
async function mockFrame(page: Page, role: 'management' | 'operations', flags: Partial<AccountsResponse>) {
  const today: Today = { policyVersion: 'today-v1', generatedAt: now, coverageCertified: true, unblock: { total: 0, rows: [] }, grow: { total: 0, rows: [] } };
  await page.route('**/api/me', route => route.fulfill({ json: { roles: [role] } }));
  await page.route('**/api/push-subscription**', route => route.fulfill({ json: { enabled: false, publicKey: '' } }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: { coverage: { certified: true } } }));
  await page.route('**/api/my-actions?**', route => route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } }));
  await page.route('**/api/orders**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('summary') === '1') return route.fulfill({ json: { operations: {} } });
    const orders = [orderSummary({ id: '66666666-6666-4666-8666-666666666666', orderNumber: 'SF-26-1001', customerName: 'Apollo Clinic Lab', status: 'awaiting_tally_billing', source: 'phone', createdAt: now, updatedAt: now, pricingState: 'approved', lines: [] })];
    return route.fulfill({ json: orderBootstrap({ actor: { email: 'staff@example.test', role, roles: [role] }, snapshot: { company: 'T', fetchedAt: now, catalog: [] }, customers: [], operations: {}, orders, pagination: { total: 1, page: 1, pageCount: 1, pageSize: 20 } }) });
  });
  await page.route('**/api/today**', route => route.fulfill({ json: today }));
  await page.route('**/api/accounts**', route => route.fulfill({ json: accounts(flags) }));
  await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
}
