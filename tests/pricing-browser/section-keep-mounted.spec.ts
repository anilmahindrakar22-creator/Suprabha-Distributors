import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Owner, 10 Dec 2026: "each opening of section such as orders or stock is slow".
// Opened sections stay mounted, so switching back must not reload Stock or rebuild Orders.
test('switching back to Stock and Orders reuses the open sections', async ({ page }) => {
  let stockPageLoads = 0;
  await page.route('**/stockflow.html', route => {
    stockPageLoads += 1;
    return route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') });
  });
  // Make every API call slow, as on a cold production request, so a remount would be visible.
  await page.route('**/api/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 1200));
    await route.fallback();
  });
  await page.goto('/?view=frame&role=operations');
  const nav = page.locator('nav').filter({ has: page.getByRole('button', { name: /^orders$/i }) }).filter({ visible: true }).first();
  const stockSection = page.locator('[data-surface="stock"]');
  const ordersSection = page.locator('[data-surface="orders"]');

  await nav.getByRole('button', { name: /^stock$/i }).click();
  await expect(stockSection).toBeVisible();
  await expect(page.frameLocator('iframe[title="Suprabha stock dashboard"]').getByRole('heading', { name: 'Stock', exact: true })).toBeVisible();
  expect(stockPageLoads).toBe(1);

  await nav.getByRole('button', { name: /^orders$/i }).click();
  await expect(ordersSection).toBeVisible();
  await expect(stockSection).toBeHidden();
  // Let the lazy Orders chunk and its first (slow) load settle before marking the rendered node.
  await page.waitForTimeout(3000);
  await ordersSection.evaluate(element => { (element as HTMLElement & { keepMark?: number }).keepMark = 1; (window as unknown as { ordersFirst?: Element | null }).ordersFirst = element.firstElementChild; });

  let started = Date.now();
  await nav.getByRole('button', { name: /^stock$/i }).click();
  await expect(stockSection).toBeVisible();
  const stockSwitchMs = Date.now() - started;
  expect(stockPageLoads, 'Stock page must not reload when switching back').toBe(1);
  expect(stockSwitchMs).toBeLessThan(800);

  started = Date.now();
  await nav.getByRole('button', { name: /^orders$/i }).click();
  await expect(ordersSection).toBeVisible();
  const ordersSwitchMs = Date.now() - started;
  const kept = await ordersSection.evaluate(element => ({ wrapper: (element as HTMLElement & { keepMark?: number }).keepMark, sameChild: (window as unknown as { ordersFirst?: Element | null }).ordersFirst === element.firstElementChild, child: element.firstElementChild?.outerHTML.slice(0, 200) }));
  test.info().annotations.push({ type: 'orders-node', description: JSON.stringify(kept) });
  expect(kept.wrapper, 'Orders section must not be rebuilt').toBe(1);
  expect(kept.sameChild, 'Orders list must not be rebuilt on a plain tab switch').toBe(true);
  expect(ordersSwitchMs).toBeLessThan(800);
  test.info().annotations.push({ type: 'switch-ms', description: `stock ${stockSwitchMs} ms, orders ${ordersSwitchMs} ms` });
});
