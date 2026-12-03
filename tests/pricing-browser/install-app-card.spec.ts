import { expect, test } from '@playwright/test';

const frameUrl = '/?view=frame&role=sales&roles=sales,warehouse';

test.beforeEach(async ({ page }) => {
  await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: '<p>Fixture</p>' }));
  await page.route('**/api/stock', route => route.fulfill({ json: { rows: [], groups: [] } }));
});

test('A: no flag or forced URL keeps the install offer hidden', async ({ page }) => {
  await page.goto(frameUrl);
  await expect(page.getByRole('button', { name: /^orders$/i })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Install StockFlow' })).toHaveCount(0);
});

test('B: pending offer can be dismissed and stays dismissed after reload', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('stockflow-install-offer') === null) {
      localStorage.setItem('stockflow-install-offer', 'pending');
    }
  });
  await page.goto(frameUrl);
  const region = page.getByRole('region', { name: 'Install StockFlow' });
  await expect(region).toBeVisible();
  await expect(region.getByText('Add StockFlow to your home screen', { exact: true })).toBeVisible();
  await expect(region.getByRole('button', { name: 'Not now' })).toBeVisible();
  await region.getByRole('button', { name: 'Not now' }).click();
  await expect(region).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('stockflow-install-offer'))).toBe('dismissed');
  await page.reload();
  await expect(page.getByRole('button', { name: /^orders$/i })).toBeVisible();
  await expect(region).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('stockflow-install-offer'))).toBe('dismissed');
});

test('C: forced offer removes only the install parameter', async ({ page }) => {
  await page.goto(`${frameUrl}&install=1#install-help`);
  await expect(page.getByRole('region', { name: 'Install StockFlow' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.has('install')).toBe(false);
  expect(url.searchParams.get('view')).toBe('frame');
  expect(url.searchParams.get('role')).toBe('sales');
  expect(url.searchParams.get('roles')).toBe('sales,warehouse');
  expect(url.hash).toBe('#install-help');
});

test('D: accepted browser prompt installs and hides the offer', async ({ page }) => {
  await page.goto(`${frameUrl}&install=1`);
  const region = page.getByRole('region', { name: 'Install StockFlow' });
  await expect(region).toBeVisible();
  const prevented = await page.evaluate(() => {
    document.documentElement.dataset.installPromptCalls = '0';
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt: async () => { document.documentElement.dataset.installPromptCalls = '1'; },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(region.getByRole('button', { name: 'Install', exact: true })).toBeVisible();
  await region.getByRole('button', { name: 'Install', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.installPromptCalls)).toBe('1');
  await expect(region).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('stockflow-install-offer'))).toBe('dismissed');
});

test('E: password setup marks the install offer pending at staff sign-in', async ({ page }) => {
  await page.route('**/api/staff-auth', route => route.fulfill({ status: 401, json: { error: 'Sign in required' } }));
  await page.route('**/api/staff-auth/refresh', route => route.fulfill({ status: 401, json: { error: 'Sign in required' } }));
  await page.goto('/?view=staff-signin&setup=done');
  await expect(page.getByText('Password set.', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('stockflow-install-offer'))).toBe('pending');
  // The setup flag is removed from the address; production sign-in lives at /staff-signin.
  await expect(page).toHaveURL(new URL('/staff-signin', test.info().project.use.baseURL).href);
});
