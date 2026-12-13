import { expect, test } from '@playwright/test';
import { orderBootstrap } from '../fixtures/api-builders';
import { readFileSync } from 'node:fs';

test('desktop section navigation fits at laptop width and stays horizontal at 2xl', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'pricing-desktop', 'Desktop navigation layout');
  // The shared header holds the version; inject it so the nav fit is checked with it shown.
  await page.addInitScript(() => { (globalThis as Record<string, unknown>).__STOCKFLOW_VERSION__ = '2026.12.14+bfde30b'; });
  await page.setViewportSize({ width: 1270, height: 640 });
  await page.route('**/api/staff-auth', route => route.fulfill({ json: { ok: true, renewAfterSeconds: 3000 } }));
  await page.route('**/api/stock**', route => route.fulfill({ json: { rows: [], groups: [] } }));
  await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') }));
  await page.goto('/?view=staff-frame');
  const nav = page.getByRole('navigation', { name: 'Application sections' });
  await expect(nav.getByRole('button', { name: 'Growth', exact: true })).toBeVisible();
  expect(await nav.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const navBox = await nav.boundingBox();
  expect(navBox).not.toBeNull();
  const buttons = nav.locator('button');
  await expect(buttons).toHaveCount(10);
  for (const button of await buttons.all()) {
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(navBox!.x + navBox!.width);
  }

  await page.setViewportSize({ width: 1600, height: 900 });
  for (const button of await buttons.all()) {
    await expect(button).toHaveCSS('flex-direction', 'row');
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeLessThanOrEqual(48);
  }
});

test('phone frame stays pinned while embedded stock views scroll and resize', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 532 });
  await page.route('**/api/staff-auth', route => route.fulfill({ json: { ok: true, renewAfterSeconds: 3000 } }));
  await page.route('**/api/stock**', route => route.fulfill({ json: { rows: [], groups: [] } }));
  await page.route('**/api/requirements?view=to_order&page=1', route => route.fulfill({
    json: { view: 'to_order', total: 0, waitingCount: 0, unknownCount: 0, page: 1, pageSize: 25, items: [] },
  }));
  await page.route('**/api/orders**', route => route.fulfill({ json: orderBootstrap({ orders: [], operations: {} }) }));
  await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') }));

  await page.goto('/?view=staff-frame');
  const header = page.locator('main > header');
  const appNav = page.getByRole('navigation', { name: 'Application sections' });
  const stock = page.frameLocator('iframe');

  async function expectShellPinned() {
    const viewportHeight = page.viewportSize()!.height;
    const headerBox = await header.boundingBox();
    const navBox = await appNav.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(headerBox!.y).toBeGreaterThanOrEqual(0);
    expect(headerBox!.y + headerBox!.height).toBeLessThan(120);
    expect(navBox!.y).toBeGreaterThan(400);
    expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(viewportHeight);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
  }

  // Administrators land on Today since the 15 Nov train; open Stock explicitly.
  await appNav.getByRole('button', { name: /^stock$/i }).click();
  await expect(stock.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible();
  await expectShellPinned();
  await page.evaluate(() => {
    document.documentElement.style.minHeight = '160vh';
    window.scrollTo(0, 96);
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expectShellPinned();

  await expect(stock.locator('#groupsView')).toHaveClass('view active');
  await expect(stock.locator('.tab')).toHaveCount(0);
  await expectShellPinned();

  const hero = stock.locator('.hero');
  await hero.scrollIntoViewIfNeeded();
  await expect(hero).toBeInViewport();
  await expectShellPinned();
  const footer = stock.locator('.footer');
  await footer.scrollIntoViewIfNeeded();
  await expect(footer).toBeInViewport();
  await expectShellPinned();
  await page.screenshot({ path: testInfo.outputPath('phone-stock-bottom.png') });

  await page.setViewportSize({ width: 375, height: 700 });
  await expectShellPinned();
  await footer.scrollIntoViewIfNeeded();
  await expect(footer).toBeInViewport();
  await expectShellPinned();

  await page.setViewportSize({ width: 375, height: 532 });
  await expectShellPinned();
  await hero.scrollIntoViewIfNeeded();
  await expect(hero).toBeInViewport();
  await expectShellPinned();
});
