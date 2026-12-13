import { expect, test, type Page } from '@playwright/test';
import { openDataHealth } from './data-health-helpers';

// Item areas is the one place to edit test types (Growth > Data health > Item areas).
const labAreas = [
  { code: 'HAEM', name: 'Haematology' }, { code: 'BIOCHEM', name: 'Biochemistry' }, { code: 'IMMUNO', name: 'Immunoassay' }, { code: 'COAG', name: 'Coagulation' },
];
type Row = { tallyItemKey: string; name: string; itemGroup: string | null; area: string | null; source: 'confirmed' | 'suggested' | null; changedBy: string | null; changedOn: string | null };
const rows = (): Row[] => [
  { tallyItemKey: 'k1', name: 'CBC 3-part kit', itemGroup: 'Sysmex', area: 'HAEM', source: 'suggested', changedBy: null, changedOn: null },
  { tallyItemKey: 'k2', name: 'Glucose reagent', itemGroup: 'Erba', area: 'BIOCHEM', source: 'confirmed', changedBy: 'Asha', changedOn: '2026-12-08' },
  { tallyItemKey: 'k3', name: 'Mystery item', itemGroup: null, area: null, source: null, changedBy: null, changedOn: null },
];

async function mockAreas(page: Page) {
  const gets: URLSearchParams[] = []; const posts: Array<Record<string, unknown>> = [];
  for (const path of ['data-checks', 'data-speed', 'go-live']) await page.route(`**/api/${path}**`, route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/customer-links**', route => route.fulfill({ json: { companyId: null, sourceVersion: null, rows: [], waiting: true } }));
  const state = rows();
  await page.route('**/api/instrument-watch**', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>; posts.push(body);
      const item = state.find(row => row.tallyItemKey === body.tallyItemKey)!;
      Object.assign(item, { area: body.area, source: 'confirmed', changedBy: 'Asha', changedOn: '2026-12-11' });
      return route.fulfill({ json: { tallyItemKey: item.tallyItemKey, area: item.area, source: 'confirmed', changedBy: 'Asha', changedOn: '2026-12-11' } });
    }
    const params = new URL(request.url()).searchParams; gets.push(params);
    const filter = params.get('filter') ?? 'all'; const search = (params.get('search') ?? '').toLowerCase();
    const shown = state.filter(row => (filter === 'all' || (filter === 'suggested' ? row.source === 'suggested' : filter === 'none' ? row.area === null : row.area === filter))
      && (!search || row.name.toLowerCase().includes(search) || (row.itemGroup ?? '').toLowerCase().includes(search)));
    return route.fulfill({ json: { rows: shown, total: shown.length, page: 1, pageSize: 50, labAreas } });
  });
  return { gets, posts };
}
async function openItemAreas(page: Page) {
  const health = await openDataHealth(page);
  await health!.locator('summary').filter({ hasText: /^Item areas$/ }).click();
  return health!.getByRole('region', { name: 'Item areas', exact: true });
}

test('Item areas lists items with badges, last change and filter chips', async ({ page }) => {
  const { gets } = await mockAreas(page);
  const panel = await openItemAreas(page);
  const list = panel.getByRole('list', { name: 'Items' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list.getByText('Suggested', { exact: true })).toHaveCount(1);
  await expect(list.getByText('Confirmed', { exact: true })).toHaveCount(1);
  await expect(list.getByText('Erba · Last change by Asha, 8 Dec 2026', { exact: true })).toBeVisible();
  for (const name of ['All', 'Suggested', 'No area', 'Haematology', 'Biochemistry', 'Immunoassay', 'Coagulation']) await expect(panel.getByRole('button', { name, exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Suggested', exact: true }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect.poll(() => gets.at(-1)?.get('filter')).toBe('suggested');
  await panel.getByRole('button', { name: 'Haematology', exact: true }).click();
  await expect.poll(() => gets.at(-1)?.get('filter')).toBe('HAEM');
  await panel.getByRole('button', { name: 'All', exact: true }).click();
  await panel.getByLabel('Search items', { exact: true }).fill('erba');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect.poll(() => gets.at(-1)?.get('search')).toBe('erba');
});

test('Item areas confirms a suggestion with one button', async ({ page }) => {
  const { posts } = await mockAreas(page);
  const panel = await openItemAreas(page);
  await panel.getByRole('button', { name: 'Confirm Haematology for CBC 3-part kit', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'set_item_area', tallyItemKey: 'k1', area: 'HAEM' });
  await expect(panel.getByRole('button', { name: /^Confirm / })).toHaveCount(0);
  await expect(panel.getByRole('list', { name: 'Items' }).getByText('Suggested', { exact: true })).toHaveCount(0);
});

test('Item areas asks for a short reason before saving a changed area', async ({ page }) => {
  const { posts } = await mockAreas(page);
  const panel = await openItemAreas(page);
  await panel.getByLabel('Mystery item', { exact: true }).selectOption('COAG');
  await panel.getByRole('button', { name: 'Save area for Mystery item', exact: true }).click();
  await expect(panel.getByText('Give a reason of 3 to 300 characters.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(0);
  await panel.getByLabel('Reason for changing Mystery item', { exact: true }).fill('It is a PT reagent');
  await panel.getByRole('button', { name: 'Save area for Mystery item', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'set_item_area', tallyItemKey: 'k3', area: 'COAG', reason: 'It is a PT reagent' });
  await expect(panel.getByText('Saved', { exact: false }).first()).toBeVisible();
});

test('Item areas shows an unknown area code as itself', async ({ page }) => {
  await mockAreas(page);
  await page.route('**/api/instrument-watch**', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { rows: [{ tallyItemKey: 'x', name: 'Odd item', itemGroup: null, area: 'NEWCODE', source: 'confirmed', changedBy: null, changedOn: null }], total: 1, page: 1, pageSize: 50, labAreas } })
    : route.fallback());
  const panel = await openItemAreas(page);
  await expect(panel.getByLabel('Odd item', { exact: true })).toHaveValue('NEWCODE');
});
