import { expect, test, type Page } from '@playwright/test';

const customerId = '66111111-1111-4111-8111-111111111111';
const name = 'Example Diagnostic Laboratory';
const generic = [{ min: 1, max: 20 }, { min: 21, max: 50 }, { min: 51, max: 100 }, { min: 101, max: null }];
const immunoBands = [{ min: 1, max: 14 }, { min: 15, max: 30 }, { min: 31, max: 60 }, { min: 61, max: null }];
const options = { areas: [
  { code: 'HAEM', name: 'Haematology', bands: generic, tests: [{ code: 'ESR', name: 'ESR' }, { code: 'RETIC', name: 'Reticulocyte count' }] },
  { code: 'IMMUNO', name: 'Hormones / immunoassay', bands: immunoBands, tests: [{ code: 'TSH', name: 'TSH' }, { code: 'X_AB12CD34', name: 'Company added test' }] },
  { code: 'COAG', name: 'Coagulation', bands: generic, tests: [{ code: 'PT_INR', name: 'PT/INR' }] },
] };
const suggestions = [
  { area: 'HAEM', buys: true, lastBoughtOn: '2026-12-03', units: 12 },
  { area: 'IMMUNO', buys: false, lastBoughtOn: null, units: 0 },
  { area: 'COAG', buys: false, lastBoughtOn: null, units: 0 },
];
const profile = { reportedOn: '2026-12-03', reportedBy: 'sales@example.test', stale: true, basis: 'lab_said', panels: [],
  areas: [
    { area: 'HAEM', name: 'Haematology', status: 'in_house', min: 21, max: 50, exact: false, specials: [{ test: 'ESR', name: 'ESR', perMonth: 40 }] },
    { area: 'IMMUNO', name: 'Hormones / immunoassay', status: 'in_house', min: 61, max: null, exact: false, specials: [{ test: 'TSH', name: 'TSH', perMonth: 300 }] },
    { area: 'COAG', name: 'Coagulation', status: 'sends_out', min: null, max: null, exact: false, specials: [] },
  ], totalMin: 82, totalMax: null, specialsPerMonth: 340 };
const transparentPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAarVyFEAAAAASUVORK5CYII=', 'base64');

type Config = { role?: 'sales' | 'operations' | 'management'; profile?: typeof profile | null; labSize?: Record<string, unknown>; canAddTest?: boolean; labPage?: boolean; canSeeInstruments?: boolean };
async function fixture(page: Page, config: Config = {}) {
  const role = config.role ?? 'sales';
  const posts: Record<string, unknown>[] = [];
  const accounts = config.labPage ? [{ id: customerId, name, city: 'Bidar', tier: 'untiered', appContacts: [], contacts: [], owner: { email: 'sales@example.test' }, lastVisit: null, nextVisitOn: null }] : [];
  await page.clock.setFixedTime(new Date('2026-12-12T06:00:00Z'));
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/png', body: transparentPng }));
  await page.route('**/api/accounts**', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posts.push(body);
      return route.fulfill({ json: body.action === 'add_lab_special_test' ? { ok: true, code: 'X_NEWTEST1' } : { ok: true, reportId: '19300000-0000-4000-8000-000000000001', labSizeReportId: '19300000-0000-4000-8000-000000000002' } });
    }
    return route.fulfill({ json: { accounts, page: { page: 1, pageSize: 50, total: accounts.length }, owners: [], territories: [], canAssign: role === 'management', canSeeProspects: true, canSeeInstruments: config.canSeeInstruments ?? true, canSeeMyActions: true, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'sales@example.test', today: '2026-12-12', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' } } });
  });
  await page.route('**/api/customer-map?**', route => {
    if (new URL(route.request().url()).searchParams.has('customer')) {
      return route.fulfill({ json: { customerId, name, labAccess: true, town: 'Bidar', owner: { email: 'sales@example.test' }, class: 'A', decisionMaker: { label: 'No decider known', canAddContact: true }, actions: { pin: 'place', orderCustomerId: customerId },
        labProfileOptions: options, labSuggestions: suggestions, labCanAddTest: config.canAddTest ?? false, labProfile: config.profile ?? null,
        ...(config.labSize ? { labSize: config.labSize } : {}) } });
    }
    return route.fulfill({ json: { coverage: { placed: 1, approx: 0, total: 1 }, pins: [{ customerId, name, lat: 17.3, lng: 76.8, tone: 'grey', focus: false, openOrders: 0 }], approxGroups: [], notOnMapCount: 0, freshness: { calculatedAt: '2026-12-12T05:12:00Z', certified: true } } });
  });
  await page.route('**/api/me', route => route.fulfill({ json: { roles: [role] } }));
  await page.route('**/api/push-subscription**', route => route.fulfill({ json: { enabled: false, publicKey: '' } }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: { coverage: { certified: true } } }));
  await page.route('**/api/my-actions?**', route => route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } }));
  await page.route('**/api/today**', route => route.fulfill({ json: { policyVersion: 'today-v1', generatedAt: '2026-12-12T06:00:00Z', coverageCertified: true, unblock: { total: 0, rows: [] }, grow: { total: 0, rows: [] } } }));
  await page.goto(`/?view=frame&role=${role}&roles=${role}`);
  const accountsButton = page.getByRole('button', { name: /^accounts$/i });
  if (!await accountsButton.isVisible()) await page.getByRole('button', { name: 'More', exact: true }).click();
  await accountsButton.click();
  if (config.labPage) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: `Lab size for ${name} (${customerId})`, exact: true }).click();
    const card = page.getByRole('region', { name: 'Lab size profile', exact: true });
    await expect(card.getByRole('form', { name: 'Lab size by segment' })).toBeVisible();
    return { sheet: page.getByRole('region', { name: 'Lab', exact: true }), card, posts };
  }
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: `${name}, No data yet`, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Customer details' });
  await expect(sheet.getByRole('heading', { name, exact: true })).toBeVisible();
  return { sheet, card: sheet.getByRole('region', { name: 'Lab size profile', exact: true }), posts };
}

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 375, height: 812 }); });

test('the open form has one question and explains how to enter counts', async ({ page }) => {
  const { card } = await fixture(page);
  await expect(card.getByText(/^Ask:/)).toHaveCount(1);
  await card.getByRole('button', { name: 'Add lab size', exact: true }).click();
  await expect(card.getByText(/^Ask:/)).toHaveCount(1);
  await expect(card.getByText('Ask: which segments does the lab run, and how many tests a day?', { exact: true })).toBeVisible();
  const hint = card.getByText('Tap In house to enter tests a day and special tests.', { exact: true });
  for (const [segment, status] of [
    [/^Haematology/, 'Haematology: In house (suggested)'],
    [/^Hormones/, 'Hormones / immunoassay: In house'],
  ] as const) {
    await card.getByRole('button', { name: segment }).click();
    await expect(hint).toBeVisible();
    await card.getByRole('button', { name: status, exact: true }).click();
    await expect(hint).toHaveCount(0);
  }
});

test('an untouched lab size form can open the Instruments tab', async ({ page }) => {
  const { card, posts } = await fixture(page, { labPage: true });
  await card.getByRole('button', { name: /^Haematology/ }).click();
  await card.getByRole('button', { name: "Competitor's machine? Add it under Instruments", exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Instruments', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(card).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

for (const change of ['status', 'count', 'special', 'basis', 'spend', 'note'] as const) {
  test(`a ${change} change requires saving before opening Instruments`, async ({ page }) => {
    const { card } = await fixture(page, { labPage: true, role: 'management', profile });
    const shortcut = card.getByRole('button', { name: "Competitor's machine? Add it under Instruments", exact: true });
    await expect(shortcut).toBeVisible();
    if (change === 'status' || change === 'count' || change === 'special') {
      await card.getByRole('button', { name: /^Haematology/ }).click();
      if (change === 'status') await card.getByRole('button', { name: 'Haematology: Sends out', exact: true }).click();
      if (change === 'count') {
        await card.getByRole('button', { name: 'Haematology: Exact', exact: true }).click();
        await card.getByLabel('Exact tests per day for Haematology').fill('80');
      }
      if (change === 'special') {
        await card.getByRole('button', { name: 'Special tests (1)', exact: true }).click();
        await card.getByLabel('ESR a month').fill('90');
      }
    } else if (change === 'basis') await card.getByLabel('My estimate', { exact: true }).check();
    else if (change === 'spend') await card.locator('input[name="spend"]').fill('50000');
    else await card.getByLabel('Note', { exact: true }).fill('Asked today');
    await expect(shortcut).toHaveCount(0);
    await expect(card.getByText("Competitor's machine? Save first, then open Instruments.", { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: `Lab size for ${name} (${customerId})`, exact: true }).click();
    await expect(shortcut).toBeVisible();
  });
}

test('the Instruments shortcut requires permission', async ({ page }) => {
  const { card } = await fixture(page, { labPage: true, canSeeInstruments: false });
  await expect(card.getByRole('button', { name: "Competitor's machine? Add it under Instruments", exact: true })).toHaveCount(0);
});

test('a suggested segment needs a tap before it is saved', async ({ page }) => {
  const { card, posts } = await fixture(page);
  await card.getByRole('button', { name: 'Add lab size', exact: true }).click();
  await card.getByRole('button', { name: /^Haematology/ }).click();
  await expect(card.getByText('Buys reagents · last 3 Dec')).toBeVisible();
  const suggested = card.getByRole('button', { name: 'Haematology: In house (suggested)', exact: true });
  await expect(suggested).toHaveAttribute('aria-pressed', 'false');
  await card.getByRole('button', { name: 'Hormones / immunoassay' }).click();
  await expect(card.getByText('No reagent sales in 90 days')).toBeVisible();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Mark at least one segment as In house');
  expect(posts).toHaveLength(0);
  await card.getByRole('button', { name: /^Haematology/ }).click();
  await suggested.click();
  await expect(card.getByRole('button', { name: 'Haematology: In house', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Haematology: 21–50 per day', exact: true }).click();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'record_lab_profile', customerId, basis: 'lab_said', areas: [{ area: 'HAEM', status: 'in_house', min: 21, max: 50 }], specials: [] });
  expect(JSON.stringify(posts[0])).not.toContain('statedMonthlySpendPaise');
});

test('specials sit under their segment and are saved per month', async ({ page }) => {
  const { card, posts } = await fixture(page, { canAddTest: true });
  await card.getByRole('button', { name: 'Add lab size', exact: true }).click();
  await card.getByRole('button', { name: /^Hormones/ }).click();
  await card.getByRole('button', { name: 'Hormones / immunoassay: In house', exact: true }).click();
  await card.getByRole('button', { name: 'Hormones / immunoassay: 31–60 per day', exact: true }).click();
  await card.getByRole('button', { name: 'Special tests (0)', exact: true }).click();
  await expect(card.getByLabel('TSH a month')).toBeVisible();
  await expect(card.getByLabel('Company added test a month')).toBeVisible();
  await expect(card.getByLabel('ESR a month')).toHaveCount(0);
  await card.getByLabel('TSH a month').fill('520');
  await expect(card.getByRole('button', { name: 'Special tests (1)', exact: true })).toBeVisible();
  await card.getByLabel('Add a test for every lab').fill('AMH panel');
  await card.getByRole('button', { name: 'Add a test', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'add_lab_special_test', area: 'IMMUNO', name: 'AMH panel' });
  await expect(card.getByLabel('AMH panel a month')).toBeVisible();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toMatchObject({ action: 'record_lab_profile', areas: [{ area: 'IMMUNO', status: 'in_house', min: 31, max: 60 }], specials: [{ test: 'TSH', perMonth: 520 }] });
});

test('the add-a-test control is hidden unless the server allows it', async ({ page }) => {
  const { card } = await fixture(page);
  await card.getByRole('button', { name: 'Add lab size', exact: true }).click();
  await card.getByRole('button', { name: /^Hormones/ }).click();
  await card.getByRole('button', { name: 'Hormones / immunoassay: In house', exact: true }).click();
  await card.getByRole('button', { name: 'Special tests (0)', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Add a test', exact: true })).toHaveCount(0);
});

test('summary totals, segments and spend read correctly', async ({ page }) => {
  const { card } = await fixture(page, { role: 'management', profile, labSize: { testsPerDay: 82, specialTestsPerMonth: 340, basis: 'lab_said', reportedBy: 'sales@example.test', reportedOn: '2026-12-03', statedMonthlySpendPaise: 5000000, spendReportedOn: '2026-12-03' } });
  await expect(card).toContainText('About 82+ tests/day · 2 segments in house · 340 special/month · Lab said · 3 Dec');
  await expect(card.getByText('Re-check', { exact: true })).toBeVisible();
  await expect(card).toContainText('Haematology: 21–50/day · ESR 40/month');
  await expect(card).toContainText('Coagulation: sends out');
  await expect(card).toContainText('Lab said');
  await expect(card).toContainText('/month · 3 Dec');
  await expect(card).not.toContainText('Total only');
});

test('a newer total-only report shows the total and keeps older segments as earlier', async ({ page }) => {
  const { card } = await fixture(page, { profile, labSize: { testsPerDay: 150, basis: 'observed', reportedBy: 'sales@example.test', reportedOn: '2026-12-10' } });
  await expect(card).toContainText('About 150 tests/day · My estimate · 10 Dec · Total only · add segments');
  await expect(card.getByText('Earlier (3 Dec)')).toBeVisible();
  await expect(card).toContainText('Haematology: 21–50/day');
});

test('spend is hidden for Operations', async ({ page }) => {
  const ops = await fixture(page, { role: 'operations' });
  await ops.card.getByRole('button', { name: 'Add lab size', exact: true }).click();
  await expect(ops.card.getByRole('form', { name: 'Lab size by segment' })).toBeVisible();
  await expect(ops.card.getByLabel("Lab's monthly reagent spend (₹)")).toHaveCount(0);
});

test('management sees the spend field and the phone card never overflows sideways', async ({ page }) => {
  const { sheet, card, posts } = await fixture(page, { role: 'management', profile });
  await card.getByRole('button', { name: 'Update lab size', exact: true }).click();
  await expect(card.getByLabel("Lab's monthly reagent spend (₹)")).toBeVisible();
  for (const label of [/^Haematology/, /^Hormones/, /^Coagulation/]) {
    await card.getByRole('button', { name: label }).first().click();
    const overflow = await sheet.getByTestId('customer-sheet-scroll').evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
  const heights = await card.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height).filter(height => height > 0));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(43.5);
  await card.getByLabel("Lab's monthly reagent spend (₹)").fill('50000');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'record_lab_profile', statedMonthlySpendPaise: 5000000 });
});
