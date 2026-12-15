import { expect, test, type Page } from '@playwright/test';

const customerId = '66111111-1111-4111-8111-111111111111';
const name = 'Example Diagnostic Laboratory';
const profile = { reportedOn: '2026-12-03', reportedBy: 'sales@example.test', stale: false, basis: 'lab_said', panels: [],
  areas: [
    { area: 'HAEM', name: 'Haematology', status: 'in_house', min: 21, max: 50, exact: false, specials: [] },
    { area: 'IMMUNO', name: 'Hormones / immunoassay', status: 'in_house', min: 61, max: null, exact: false, specials: [] },
  ], totalMin: 82, totalMax: null, specialsPerMonth: 0 };
const machine = {
  id: '77111111-1111-4111-8111-111111111111', customerId, area: 'HAEM', brand: 'Sysmex', model: 'XN-550', ownership: 'owned',
  installedYear: 2020, installedApprox: true, contractEndsOn: null, supplier: null, source: 'seen', plannedOn: null, plannedNote: null,
  step: 'none', stepOn: null, status: 'active', version: 1, dueOn: '2027-06-01', dueSource: 'age', daysLeft: 171,
  windowOpen: true, expectedStep: 'none', overdue: false,
};
type Config = { empty?: boolean; sheetFails?: boolean; registerFails?: boolean; canSeeInstruments?: boolean; totalOnly?: boolean; loadingSheet?: Promise<void>; dueSource?: 'contract' | 'planned' | 'ask'; windowOpen?: boolean; extraMachines?: boolean };

async function fixture(page: Page, config: Config = {}) {
  let sheetFails = config.sheetFails ?? false;
  let registerFails = config.registerFails ?? false;
  let registerReads = 0;
  await page.clock.setFixedTime(new Date('2026-12-12T06:00:00Z'));
  await page.route('**/api/accounts**', route => route.fulfill({ json: {
    accounts: [{ id: customerId, name, city: 'Bidar', tier: 'untiered', appContacts: [], contacts: [], owner: { email: 'sales@example.test' }, lastVisit: null, nextVisitOn: null }],
    page: { page: 1, pageSize: 50, total: 1 }, owners: [], territories: [], canAssign: false, canSeeProspects: true,
    canSeeInstruments: config.canSeeInstruments ?? true, canSeeMyActions: true, canEraseContacts: false, canSeePowerMap: false,
    actorEmail: 'sales@example.test', today: '2026-12-12', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' },
  } }));
  await page.route('**/api/customer-map?**', async route => {
    if (config.loadingSheet) await config.loadingSheet;
    if (sheetFails) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    return route.fulfill({ json: {
      customerId, name, labAccess: true, town: 'Bidar', owner: { email: 'sales@example.test' }, class: 'A',
      decisionMaker: { label: 'No decider known', canAddContact: true }, actions: { pin: 'place', orderCustomerId: customerId },
      labProfile: config.empty ? null : profile,
      ...(config.totalOnly ? { labProfileTotalOnly: true, labSize: { testsPerDay: 150, basis: 'observed', reportedOn: '2026-12-10', reportedBy: 'sales@example.test' } } : {}),
      instruments: { rows: config.empty ? [] : [
        { kind: 'ours', model: 'VIDAS 3', placedOn: '2021-02-01' },
        { kind: 'theirs', analyser: 'Diagnosis analyser', endsOn: '2027-08-01' },
      ], moreCount: config.empty ? 0 : 2 },
    } });
  });
  await page.route('**/api/instrument-watch?**', route => {
    registerReads++;
    if (registerFails) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    return route.fulfill({ json: { customer: { id: customerId, name, town: 'Bidar' },
      instruments: config.empty ? [] : [{ ...machine, dueSource: config.dueSource ?? machine.dueSource, windowOpen: config.windowOpen ?? true },
        ...(config.extraMachines ? [
          { ...machine, id: '99111111-1111-4111-8111-111111111111', brand: 'Later', windowOpen: false },
          { ...machine, id: 'aa111111-1111-4111-8111-111111111111', brand: 'Urgent' },
        ] : []),
        { ...machine, id: '88111111-1111-4111-8111-111111111111', brand: 'Removed brand', status: 'removed' }],
      signals: [], labAreas: [{ code: 'HAEM', name: 'Haematology' }],
    } });
  });
  await page.route('**/api/me', route => route.fulfill({ json: { roles: ['sales'] } }));
  await page.route('**/api/push-subscription**', route => route.fulfill({ json: { enabled: false, publicKey: '' } }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: { coverage: { certified: true } } }));
  await page.route('**/api/my-actions?**', route => route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } }));
  await page.route('**/api/today**', route => route.fulfill({ json: { policyVersion: 'today-v1', generatedAt: '2026-12-12T06:00:00Z', coverageCertified: true, unblock: { total: 0, rows: [] }, grow: { total: 0, rows: [] } } }));
  await page.goto('/?view=frame&role=sales&roles=sales');
  const accounts = page.getByRole('button', { name: /^accounts$/i });
  if (!await accounts.isVisible()) await page.getByRole('button', { name: 'More', exact: true }).click();
  await accounts.click();
  await page.getByRole('button', { name, exact: true }).click();
  return {
    section: page.getByRole('region', { name: 'Instruments and tests', exact: true }),
    recoverSheet: () => { sheetFails = false; }, recoverRegister: () => { registerFails = false; }, registerReads: () => registerReads,
  };
}

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 375, height: 812 }); });

test('overview shows tests, machines and replacement windows on a phone', async ({ page }) => {
  const { section } = await fixture(page);
  await expect(section.locator('p')).toHaveText([
    'Tests a day: About 82+ · Lab said 3 Dec',
    'VIDAS 3 · Ours · Replace soon Feb 2027',
    'Sysmex XN-550 · Theirs · Replace soon Jun 2027',
    'Diagnosis analyser · Theirs · Contract ends Aug 2027',
    '+2 more in Instruments',
  ]);
  await expect(section.locator('.text-sf-warning')).toHaveCount(2);
  await expect(section.getByRole('heading')).toHaveCount(0);
  await expect(section.getByRole('button')).toHaveCount(0);
  await expect(section).not.toContainText('Removed brand');
  await expect(section).not.toContainText('₹');
  expect(await section.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('successful empty reads show facts without actions', async ({ page }) => {
  const { section } = await fixture(page, { empty: true });
  await expect(section.getByText('Tests a day: Not recorded', { exact: true })).toBeVisible();
  await expect(section.getByText('Machines: None recorded', { exact: true })).toBeVisible();
  await expect(section.getByRole('button')).toHaveCount(0);
});

test('sheet failure is retryable while register machines remain visible', async ({ page }) => {
  const { section, recoverSheet } = await fixture(page, { sheetFails: true });
  await expect(section).toContainText('Could not load tests a day.');
  await expect(section).toContainText('Could not load instruments.');
  await expect(section).toContainText('Sysmex XN-550');
  await expect(section).not.toContainText('Not recorded');
  await expect(section).not.toContainText('None recorded');
  recoverSheet();
  await section.getByRole('button', { name: 'Retry', exact: true }).first().click();
  await expect(section).toContainText('Tests a day: About 82+ · Lab said 3 Dec');
  await expect(section.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('register failure never appears empty and retries independently', async ({ page }) => {
  const { section, recoverRegister } = await fixture(page, { registerFails: true });
  await expect(section).toContainText('Tests a day: About 82+ · Lab said 3 Dec');
  await expect(section).toContainText('VIDAS 3 · Ours');
  await expect(section).toContainText('Could not load instruments.');
  await expect(section).not.toContainText('None recorded');
  recoverRegister();
  await section.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(section).toContainText('Sysmex XN-550');
});

test('pending reads show loading without empty wording', async ({ page }) => {
  let release!: () => void;
  const loadingSheet = new Promise<void>(resolve => { release = resolve; });
  try {
    const { section } = await fixture(page, { empty: true, loadingSheet });
    await expect(section.getByText('Loading…', { exact: true }).first()).toBeVisible();
    await expect(section).not.toContainText('Not recorded');
    await expect(section).not.toContainText('None recorded');
    release();
    await expect(section).toContainText('None recorded');
  } finally { release(); }
});

test('register reads and actions require instrument permission', async ({ page }) => {
  const { section, registerReads } = await fixture(page, { canSeeInstruments: false });
  await expect(section).toContainText('VIDAS 3 · Ours');
  await expect(section.getByText('+2 more', { exact: true })).toBeVisible();
  await expect(section).not.toContainText('more in Instruments');
  await expect(section.getByRole('button')).toHaveCount(0);
  expect(registerReads()).toBe(0);
});

test('a newer total-only report takes precedence over segments', async ({ page }) => {
  const { section } = await fixture(page, { totalOnly: true });
  await expect(section.getByText('Tests a day: About 150', { exact: true })).toBeVisible();
  await expect(section).not.toContainText('21–50/day');
});

for (const [dueSource, label] of [
  ['contract', 'Replace soon Jun 2027'], ['planned', 'Replace soon Jun 2027'], ['ask', 'Sysmex XN-550 · Theirs'],
] as const) {
  test(`${dueSource} uses its due wording`, async ({ page }) => {
    const { section } = await fixture(page, { dueSource });
    await expect(section).toContainText(label);
    await expect(section).not.toContainText('Replace due Jun 2027');
    if (dueSource === 'ask') await expect(section).not.toContainText('Jun 2027');
  });
}

test('caps machines at three, prioritizes replacement windows and counts all hidden machines', async ({ page }) => {
  const { section } = await fixture(page, { extraMachines: true });
  await expect(section.locator('p')).toHaveText([
    'Tests a day: About 82+ · Lab said 3 Dec',
    'VIDAS 3 · Ours · Replace soon Feb 2027',
    'Sysmex XN-550 · Theirs · Replace soon Jun 2027',
    'Urgent XN-550 · Theirs · Replace soon Jun 2027',
    '+4 more in Instruments',
  ]);
  await expect(section.getByRole('button')).toHaveCount(0);
});

for (const [dueSource, label] of [
  ['contract', 'Contract ends Jun 2027'], ['planned', 'Buying Jun 2027'], ['ask', null],
] as const) {
  test(`${dueSource} outside the window uses its date wording`, async ({ page }) => {
    const { section } = await fixture(page, { dueSource, windowOpen: false });
    await expect(section.getByText(`Sysmex XN-550 · Theirs${label ? ` · ${label}` : ''}`, { exact: true })).toBeVisible();
    if (!label) await expect(section).not.toContainText('Jun 2027');
  });
}
