import { test, expect, type Page } from '@playwright/test';

const customerId = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const sheet = 'Customer,Product,Price,Valid from\nSample Laboratory,Glucose reagent,445,2030-04-01\nSecond Laboratory,CRP reagent,640,2030-04-02';
type Post = { action: string; payload: Record<string, unknown> };

async function openSheet(page: Page, failSecond = false) {
  const posts: Post[] = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [
    { id: customerId, name: 'Sample Laboratory' }, { id: secondId, name: 'Second Laboratory' },
    { id: '33333333-3333-4333-8333-333333333333', name: 'Sample Laboratory, East' },
  ] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      if (failSecond && posts.length === 2) { await route.fulfill({ status: 400, json: { error: 'Price conflicts with an existing proposal' } }); return; }
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: 'Upload price sheet', exact: true }).click();
  return posts;
}

async function preview(page: Page, text = sheet) {
  await page.getByLabel('Or paste the sheet text').fill(text);
  await page.getByRole('button', { name: 'Check sheet', exact: true }).click();
}

test('price sheet upload previews ready and problem rows', async ({ page }) => {
  const posts = await openSheet(page);
  await preview(page, `${sheet}\nUnknown Laboratory,Glucose reagent,100,2030-04-01\nSample Laboratory,CRP reagent,abc,2030-04-01`);
  await expect(page.getByText('2 rows ready, 2 need fixing.', { exact: true })).toBeVisible();
  await expect(page.getByText('Fix: Customer not found.', { exact: true })).toBeVisible();
  await expect(page.getByText('Fix: Price must be a number between 0.01 and 100000000, with at most 2 decimals.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(0);
});

test('price sheet upload sends ready rows as separate proposals', async ({ page }) => {
  const posts = await openSheet(page);
  await preview(page);
  await page.getByLabel('Business reason', { exact: true }).fill('Agreed customer rates');
  await page.locator('select:has(option[value="quotation"])').selectOption({ label: 'Quotation' });
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  await expect(page.getByText('All 2 price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts).toMatchObject([
    { action: 'create_price_contract', payload: { customerId, tallyKey: 'GLUCOSE', price: 445, validFrom: '2030-04-01', source: 'quotation', reason: 'Agreed customer rates' } },
    { action: 'create_price_contract', payload: { customerId: secondId, tallyKey: 'CRP', price: 640, validFrom: '2030-04-02', source: 'quotation', reason: 'Agreed customer rates' } },
  ]);
  for (const post of posts) expect(post.payload.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(posts[0].payload.idempotencyKey).not.toBe(posts[1].payload.idempotencyKey);
  await expect(page.getByLabel('Or paste the sheet text')).toHaveValue('');
  await expect(page.getByRole('group', { name: 'Sheet line 2', exact: true })).toHaveCount(0);
});

test('price sheet upload keeps saved rows and resends only the failed one', async ({ page }) => {
  const posts = await openSheet(page, true);
  await preview(page);
  await page.getByLabel('Business reason', { exact: true }).fill('Agreed customer rates');
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  await expect(page.getByText('1 of 2 saved. Fix or resend the others.', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Sheet line 2', exact: true }).getByText('Saved', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Sheet line 3', exact: true }).getByRole('alert')).toHaveText('Price conflicts with an existing proposal');
  await expect(page.getByRole('group', { name: 'Sheet line 3' }).getByText('Not saved', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  await page.getByRole('button', { name: 'Send 1 for approval', exact: true }).click();
  await expect(page.getByText('All 2 price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toEqual(posts[1]);
});

test('price sheet upload reads a chosen CSV file', async ({ page }) => {
  await openSheet(page);
  await page.getByLabel('Choose CSV file').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('Customer,Product,Price\n"Sample Laboratory, East",Glucose reagent,445') });
  await expect(page.getByLabel('Or paste the sheet text')).toHaveValue(/Sample Laboratory, East/);
  await page.getByRole('button', { name: 'Check sheet', exact: true }).click();
  await expect(page.getByText('Line 2 · Sample Laboratory, East', { exact: true })).toBeVisible();
  await expect(page.getByText('1 row ready, 0 need fixing.', { exact: true })).toBeVisible();
});

test('price sheet upload offers a template and rejects a sheet without the needed columns', async ({ page }) => {
  await openSheet(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download template', exact: true }).click();
  expect((await downloading).suggestedFilename()).toBe('price-sheet-template.csv');
  await preview(page, 'Customer,Product\nSample Laboratory,Glucose reagent');
  await expect(page.getByRole('alert').filter({ hasText: 'The sheet needs these columns: Price.' })).toBeVisible();
});

test('price sheet upload stays readable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSheet(page);
  await preview(page, `${sheet}\nSample Laboratory,CRP reagent,600,2030-04-03`);
  await expect(page.getByText('3 rows ready, 0 need fixing.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const send = page.getByRole('button', { name: 'Send 3 for approval', exact: true });
  await send.scrollIntoViewIfNeeded();
  await expect(send).toBeVisible();
});

test('price sheet upload does not resend rows saved before a re-check', async ({ page }) => {
  const posts = await openSheet(page, true);
  await preview(page);
  await page.getByLabel('Business reason', { exact: true }).fill('Agreed customer rates');
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  await expect(page.getByText('1 of 2 saved. Fix or resend the others.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);

  await preview(page, sheet);
  await expect(page.getByRole('group', { name: 'Sheet line 2', exact: true }).getByText('Saved', { exact: true })).toBeVisible();
  const send = page.getByRole('button', { name: 'Send 1 for approval', exact: true });
  await expect(send).toBeVisible();
  await send.click();
  await expect(page.getByText('All 2 price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toMatchObject({
    action: 'create_price_contract',
    payload: { customerId: secondId, tallyKey: 'CRP', price: 640, validFrom: '2030-04-02', source: 'customer_contract', reason: 'Agreed customer rates' },
  });
});
