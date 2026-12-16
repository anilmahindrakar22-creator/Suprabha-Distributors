import { test, expect } from '@playwright/test';
import { priceContract } from '../fixtures/api-builders';

test('missing customer pricing exposes the agreed-rate input without guessing a price', async ({ page }) => {
  await page.goto('/?view=order&noHistory=1');
  await expect(page.getByText(/No usable selling price is available for this customer and item/)).toBeVisible();
  await expect(page.getByLabel('Custom selling rate')).toBeVisible();
  await expect(page.getByLabel('Custom selling rate')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Recommended Unavailable', exact: true })).toHaveCount(0);
  await expect(page.getByText('Current purchase cost:')).toContainText('₹310.00');
  await page.getByLabel('Custom selling rate').fill('440');
  await page.getByLabel('Decision reason').fill('Agreed with customer');
  await expect(page.getByText('Selected rate: ₹440.00')).toBeVisible();
});

test('pricing explains customer selection and distinguishes no search matches', async ({ page }) => {
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('Search for a customer to see their Tally selling prices');
  await page.getByLabel('Select customer').fill('Unknown customer');
  await expect(page.getByRole('status')).toHaveText('No matches. Try another name.');
  await page.getByLabel('Select customer').fill('Test');
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toBeVisible();
});

test('failed customer search can retry without reopening Pricing', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/orders?customers=1', route => {
    requests++;
    return route.fulfill(requests === 1 ? { status: 502, json: { error: 'Unavailable' } } : { json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } });
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Customer or product list could not load.');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Retry list', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(requests).toBe(2);
});

test('workspace Refresh reloads selected prices and customer search without resetting selection', async ({ page }) => {
  let priceReads = 0;
  let masterReads = 0;
  const posts: string[] = [];
  await page.route('**/api/orders?customers=1', route => { masterReads++; return route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }); });
  await page.route('**/api/pricing**', route => {
    if (route.request().method() === 'POST') posts.push(route.request().postData() || '');
    const url = new URL(route.request().url());
    if (url.searchParams.has('book')) { priceReads++; return route.fulfill({ json: { rows: [{ ...row, lastRate: priceReads === 1 ? 420 : 432 }], offset: 0, hasMore: false } }); }
    return route.fulfill({ json: url.searchParams.has('policies') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByRole('cell', { name: '₹420.00', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('cell', { name: '₹432.00', exact: true })).toBeVisible();
  await expect(page.getByLabel('Select customer')).toHaveValue('Test Laboratory');
  expect(priceReads).toBe(2);
  expect(masterReads).toBe(2);
  expect(posts).toEqual([]);
});

test('failed price-book load retries the same selection without saving a price', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', route => {
    expect(route.request().method()).toBe('GET');
    reads++;
    return route.fulfill(reads === 1 ? { status: 502, json: { error: 'Pricing unavailable' } } : { json: { rows: [row], offset: 0, hasMore: false } });
  });
  await page.goto('/');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Pricing unavailable');
  await page.getByRole('button', { name: 'Retry prices', exact: true }).click();
  await expect(page.getByRole('cell', { name: '₹420.00', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(2);
});

for (const status of [401, 403]) {
  test(`authorization loss ${status} clears loaded workspace pricing`, async ({ page }) => {
    let denied = false;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [] } }));
    await page.route('**/api/pricing**', route => route.fulfill(denied
      ? { status, json: { error: 'Pricing access is restricted' } }
      : { json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [priceContract({ id: customerId, customerId, customerName: 'Test Laboratory', tallyKey: 'GLUCOSE', price: 445, validFrom: '2026-01-01', status: 'pending_approval', source: 'customer_contract', reason: 'Test', version: 1 })] } }));
    await page.goto('/?view=workspace');
    await expect(page.getByText('GLUCOSE · ₹445.00').first()).toBeVisible();
    denied = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Pricing access is restricted');
    await expect(page.getByRole('region', { name: 'Pricing overview' })).toHaveCount(0);
    await expect(page.getByText('GLUCOSE · ₹445.00')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('authorization loss on price-book pagination clears the entire workspace', async ({ page }) => {
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', route => {
    const url = new URL(route.request().url());
    return route.fulfill(url.searchParams.get('offset') === '50'
      ? { status: 403, json: { error: 'Pricing access is restricted' } }
      : { json: url.searchParams.has('book') ? { rows: [row], offset: 0, hasMore: true } : url.searchParams.has('policies') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByText('Glucose reagent', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Pricing access is restricted');
  await expect(page.getByText('Glucose reagent', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Select customer')).toHaveCount(0);
});

test('authorization loss on mutation hides pricing and preserves only its recovery receipt', async ({ page }) => {
  let posts = 0;
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', route => {
    if (route.request().method() === 'POST') { posts++; return route.fulfill({ status: 403, json: { error: 'Pricing access is restricted' } }); }
    return route.fulfill({ json: { rows: [row], offset: 0, hasMore: false } });
  });
  await page.goto('/');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByRole('button', { name: 'Review item', exact: true }).click();
  await page.getByLabel(/^Decision note/).fill('Sensitive commercial reason');
  await page.getByRole('button', { name: 'Recommended ₹445.00' }).click();
  await expect(page.getByRole('alert')).toContainText('Pricing access is restricted');
  await expect(page.getByText('Glucose reagent', { exact: true })).toHaveCount(0);
  const receipts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('stockflow:pricing-recovery:fixture@example.test') || '[]'));
  expect(receipts).toHaveLength(1);
  expect(Object.keys(receipts[0]).sort()).toEqual(['action', 'idempotencyKey']);
  expect(posts).toBe(1);
});

test('close unsaved recovery retains busy receipts and releases only confirmed outcomes', async ({ page }) => {
  const key = '11111111-1111-4111-8111-111111111111';
  let status = 'unresolved';
  const commands: unknown[] = [];
  await page.goto('/');
  await page.evaluate(key => sessionStorage.setItem('stockflow:pricing-recovery:fixture@example.test', JSON.stringify([{ action: 'create_pricing_policy', idempotencyKey: key }])), key);
  await page.route('**/api/pricing**', async route => {
    commands.push(route.request().postDataJSON());
    await route.fulfill({ json: { status } });
  });
  await page.reload();
  const close = page.getByRole('button', { name: /Close only if unsaved/ });
  await close.click();
  await expect(page.getByText(/This save is still unresolved/)).toBeVisible();
  await expect(close).toBeVisible();
  status = 'not_saved';
  await close.click();
  await expect(page.getByText(/blocked late delivery/)).toBeVisible();
  await expect(close).toHaveCount(0);
  expect(commands).toEqual(Array(2).fill({ action: 'close_unresolved_pricing', payload: { idempotencyKey: key, pricingAction: 'create_pricing_policy' } }));
});

for (const action of ['approve_price_contract', 'reject_price_contract', 'create_pricing_policy', 'create_price_contract']) {
  test(`${action} retains unchanged requests across uncertain responses`, async ({ page }) => {
    let recoveryStatus = 'unresolved';
    const commands: { action: string; payload: { idempotencyKey: string } }[] = [];
    await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
    await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [{ tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true }] } }));
    await page.route('**/api/pricing**', async route => {
      if (route.request().method() === 'POST') { commands.push(route.request().postDataJSON()); await route.abort('failed'); }
      else if (route.request().url().includes('recoveryKey=')) await route.fulfill({ json: { status: recoveryStatus } });
      else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [priceContract({ id: customerId, customerId, customerName: 'Test Laboratory', tallyKey: 'GLUCOSE', price: 445, validFrom: '2026-01-01', status: 'pending_approval', source: 'customer_contract', reason: 'Test', version: 1 })] } });
    });
    await page.goto('/?view=workspace');
    let buttonName: string;
    let reason;
    if (action === 'create_pricing_policy') {
      await page.getByText('Pricing administration', { exact: true }).click();
      await page.getByRole('button', { name: 'New policy', exact: true }).click();
      await page.getByLabel('Policy version', { exact: true }).fill('test-v1');
      await page.getByLabel('Minimum gross margin %', { exact: true }).fill('20');
      await page.getByLabel('Override approval threshold %').fill('5');
      reason = page.getByLabel('Management reason', { exact: true });
      buttonName = 'Activate policy';
    } else if (action === 'create_price_contract') {
      await page.getByText('Pricing administration', { exact: true }).click();
      await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
      await page.getByLabel('Customer', { exact: true }).fill('Test');
      await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
      await page.getByLabel('Product', { exact: true }).fill('Glucose');
      await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
      await page.getByLabel('Selling price (₹)').fill('445');
      await page.getByLabel('Valid from', { exact: true }).fill('2030-04-01');
      await page.getByLabel('Valid to', { exact: false }).fill('2031-03-31');
      await expect(page.getByLabel('Valid from', { exact: true })).toHaveValue('2030-04-01');
      await expect(page.getByLabel('Valid to', { exact: false })).toHaveValue('2031-03-31');
      reason = page.getByLabel('Business reason');
      buttonName = 'Send for approval';
    } else {
      reason = page.getByPlaceholder('Optional approval note · required to reject');
      buttonName = action === 'approve_price_contract' ? 'Approve' : 'Reject';
    }
    await reason.fill('Reviewed economics');
    const save = page.getByRole('button', { name: buttonName, exact: true });
    await save.click();
    await expect(page.getByText('Failed to fetch', { exact: true })).toBeVisible();
    await save.click();
    await expect.poll(() => commands.length).toBe(2);
    expect(commands[1]).toEqual(commands[0]);
    expect(commands[0].action).toBe(action);
    if (action === 'create_price_contract') {
      expect(commands[0].payload).toMatchObject({ validFrom: '2030-04-01', validTo: '2031-03-31' });
    }
    await expect(save).toBeEnabled();
    await reason.fill('Changed decision reason');
    await save.click();
    await expect.poll(() => commands.length).toBe(3);
    expect(commands[2].payload.idempotencyKey).not.toBe(commands[0].payload.idempotencyKey);
    await expect(page.getByText('Failed to fetch', { exact: true })).toBeVisible();
    const receipts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('stockflow:pricing-recovery:fixture@example.test') || '[]'));
    expect(receipts).toHaveLength(2);
    expect(Object.keys(receipts[0]).sort()).toEqual(['action', 'idempotencyKey']);
    await page.reload();
    const check = page.getByRole('button', { name: /Check earlier save/ });
    await expect(check).toHaveCount(2);
    await page.getByText('Pricing administration', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'New policy', exact: true })).toBeDisabled();
    await check.first().click();
    await expect(page.getByText(/This save is still unresolved/)).toBeVisible();
    recoveryStatus = 'accepted';
    await check.first().click();
    await expect(check).toHaveCount(1);
    await check.first().click();
    await expect(check).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New policy', exact: true })).toBeEnabled();
    expect(commands).toHaveLength(3);
  });
}

test('price proposal pick-lists close after a choice', async ({ page }) => {
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [{ tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true }] } }));
  await page.route('**/api/pricing**', route => route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('Test Laboratory');
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true })).toHaveCount(0);
  const sellingPrice = page.getByLabel('Selling price (₹)');
  await expect(sellingPrice).toBeVisible();
  expect(await sellingPrice.evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  })).toBe(true);
  await page.getByLabel('Customer', { exact: true }).fill('Tes');
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toBeVisible();
});

test('new commercial policy explains fields, prefills current values, and validates target margin', async ({ page }) => {
  const currentPolicy = { id: 'policy-1', policyVersion: 'current', minimumMarginPercent: 25, targetMarginPercent: null, overrideApprovalPercent: 0, roundingIncrement: 1, roundingRuleVersion: 'ceil-rupee-v1', effectiveFrom: '2026-01-01', effectiveTo: null, active: true, createdBy: 'manager@example.com', createdAt: '2026-01-01T00:00:00Z' };
  await page.route('**/api/pricing**', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('policies') ? { policies: [currentPolicy] } : { contracts: [] } }));
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: 'New policy', exact: true }).click();
  await expect(page.getByLabel('Minimum gross margin %', { exact: true })).toHaveValue('25');
  await expect(page.getByLabel('Override approval threshold %', { exact: true })).toHaveValue('0');
  await expect(page.getByLabel('Round-up increment ₹', { exact: true })).toHaveValue('1');
  await expect(page.getByText('0 means every change needs a decision')).toBeVisible();
  await expect(page.getByLabel('Rounding rule version')).toHaveCount(0);
  await page.getByLabel('Target gross margin % (optional)', { exact: true }).fill('20');
  await expect(page.getByText('Target must be at least the minimum.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activate policy', exact: true })).toBeDisabled();
});

test('reload recovery stores only a receipt and checks the server without resubmitting', async ({ page }) => {
  let posts = 0;
  let status = 'unresolved';
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') { posts++; await route.abort('failed'); }
    else if (route.request().url().includes('recoveryKey=')) await route.fulfill({ json: { status } });
    else await route.fulfill({ json: { rows: [row], offset: 0, hasMore: false } });
  });
  await page.goto('/');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByRole('button', { name: 'Review item', exact: true }).click();
  await page.getByLabel(/^Decision note/).fill('Sensitive commercial reason');
  await page.getByRole('button', { name: 'Recommended ₹445.00' }).click();
  await expect(page.getByText('Failed to fetch', { exact: true })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('stockflow:pricing-recovery:fixture@example.test') || '[]'));
  expect(Object.keys(stored[0]).sort()).toEqual(['action', 'idempotencyKey']);
  await page.reload();
  await page.getByRole('button', { name: /Check earlier save/ }).click();
  await expect(page.getByText(/This save is still unresolved/)).toBeVisible();
  status = 'accepted';
  await page.getByRole('button', { name: /Check earlier save/ }).click();
  await expect(page.getByText(/server confirmed the earlier pricing save/)).toBeVisible();
  expect(posts).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem('stockflow:pricing-recovery:fixture@example.test'))).toBe('[]');
});

test('recovery ignores another account receipts and keeps references on network failure', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => sessionStorage.setItem('stockflow:pricing-recovery:other@example.test', JSON.stringify([{ action: 'apply_price_book', idempotencyKey: '11111111-1111-4111-8111-111111111111' }])));
  await page.reload();
  await expect(page.getByRole('button', { name: /Check earlier save/ })).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('stockflow:pricing-recovery:fixture@example.test', sessionStorage.getItem('stockflow:pricing-recovery:other@example.test')!));
  await page.route('**/api/pricing**', route => route.abort('failed'));
  await page.reload();
  await page.getByRole('button', { name: /Check earlier save/ }).click();
  await expect(page.getByText(/recovery reference has been kept/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Check earlier save/ })).toBeVisible();
});

for (const mode of ['customer', 'base', 'impact'] as const) {
  test(`${mode} save retries preserve the command after a lost response`, async ({ page }) => {
    const commands: { payload: { idempotencyKey: string; reason: string } }[] = [];
    await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
    await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [{ tallyKey: 'GLUCOSE', item: 'Glucose reagent', active: true }] } }));
    await page.route('**/api/pricing**', async route => {
      if (route.request().method() === 'POST') {
        commands.push(route.request().postDataJSON());
        if (commands.length !== 2) await route.abort('failed');
        else await route.fulfill({ json: { applied: 1, skipped: 0 } });
      } else await route.fulfill({ json: { rows: [row], previewHash: 'preview', offset: 0, hasMore: false } });
    });
    await page.goto('/');
    if (mode !== 'customer') await page.getByRole('button', { name: mode === 'base' ? 'Base / default prices' : 'Purchase-cost review', exact: true }).click();
    await page.getByLabel(mode === 'customer' ? 'Select customer' : 'Select product').fill(mode === 'customer' ? 'Test' : 'Glucose');
    await page.getByRole('button', { name: mode === 'customer' ? 'Test Laboratory' : 'Glucose reagent', exact: true }).click();
    if (mode === 'customer') await page.getByRole('button', { name: 'Review item', exact: true }).click();
    if (mode === 'base') {
      await page.getByLabel('Base selling price ₹').fill('445');
      await page.getByLabel('Effective from').fill('2026-09-14');
    }
    const reason = mode === 'impact' ? null : mode === 'customer' ? page.getByLabel(/^Decision note/) : page.getByLabel('Reason', { exact: true });
    if (reason) await reason.fill('Approved economics');
    const save = page.getByRole('button', { name: mode === 'customer' ? 'Recommended ₹445.00' : mode === 'base' ? 'Approve base price' : 'Apply recommended prices', exact: true });
    await save.click();
    await expect(page.getByRole('alert').or(page.getByText('Failed to fetch', { exact: true }))).toBeVisible();
    await save.click();
    await expect.poll(() => commands.length).toBe(2);
    expect(commands[1]).toEqual(commands[0]);
    if (mode === 'customer') await page.getByRole('button', { name: 'Review item', exact: true }).click();
    if (reason) await reason.fill('A different approved decision');
    await (mode === 'impact' ? page.getByRole('button', { name: 'Pass through cost increase' }) : save).click();
    await expect.poll(() => commands.length).toBe(3);
    expect(commands[2].payload.idempotencyKey).not.toBe(commands[0].payload.idempotencyKey);
  });
}

const customerId = '11111111-1111-4111-8111-111111111111';
const row = { customerId, customerName: 'Test Laboratory', tallyKey: 'GLUCOSE', itemName: 'Glucose reagent', evidenceHash: 'a'.repeat(64), currentDecisionId: null, fixed: false, lastRate: 420, lastInvoiceDate: '2026-08-18', lastInvoiceReference: 'SD/26-27/0420', historicCost: 300, currentCost: 310, costChange: 10, continuity: 430, target: 445, recommended: 445, continuityGP: 120, continuityMargin: 27.91, recommendedGP: 135, recommendedMargin: 30.34, differenceToCustomer: 25, additionalGP: 15, status: 'RECOMMENDED', warnings: [], source: { type: 'LAST_TALLY_INVOICE', reference: 'SD/26-27/0420', date: '2026-08-18', version: 'v1' }, cost: { amount: 310, kind: 'purchase_price', effectiveAt: '2026-09-01', sourceReference: 'PUR/310', changeAmount: 10, changePercent: 3.33 } };

test('order choices show economics and allow explicit custom input', async ({ page }) => {
  await page.goto('/?view=order');
  await expect(page.getByText('Target-margin price exceeds continuity')).toBeVisible();
  await page.getByRole('button', { name: 'Maintain ₹430.00' }).click();
  await expect(page.getByText('Selected rate: ₹430.00')).toBeVisible();
  await page.getByRole('button', { name: 'Recommended ₹445.00' }).click();
  await expect(page.getByText('Selected rate: ₹445.00')).toBeVisible();
  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  await expect(page.getByLabel('Decision reason')).toHaveValue('');
  await page.getByLabel('Custom selling rate').fill('440');
  await expect(page.getByText('Selected rate: ₹440.00')).toBeVisible();
  await page.goto('/?view=order&fixed=1');
  await expect(page.getByRole('button', { name: 'Maintain ₹430.00' })).toBeDisabled();
});

test('customer-first worksheet defaults to Purchased and submits a bound decision', async ({ page }) => {
  const reads: string[] = [];
  let saved: Record<string, unknown> | undefined;
  await page.route('**/api/orders?customers=1', (route) => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory', phone: null, city: null, tallyKey: 'LAB' }] } }));
  await page.route('**/api/pricing**', async (route) => {
    if (route.request().method() === 'POST') { saved = route.request().postDataJSON(); await route.fulfill({ json: { ok: true, applied: 1, skipped: 0 } }); return; }
    reads.push(route.request().url());
    await route.fulfill({ json: { rows: [row], offset: 0, hasMore: false } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Customer prices', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByText('Glucose reagent', { exact: true })).toBeVisible();
  expect(reads[0]).toContain('tab=purchased');
  await page.getByRole('button', { name: 'Review item', exact: true }).click();
  await expect(page.getByText('Price source:')).toBeVisible();
  await expect(page.getByText('Last Tally sales invoice')).toBeVisible();
  await expect(page.getByText('Current selling rate', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Recommended ₹445.00' }).click();
  await expect.poll(() => saved).toMatchObject({ action: 'apply_price_book', payload: { customerId, tallyKey: 'GLUCOSE', choice: 'recommended', evidenceHash: row.evidenceHash, expectedDecisionId: null, reason: 'Approved recommended price' } });
  await page.getByRole('button', { name: 'Browse all products', exact: true }).click();
  await expect.poll(() => reads.at(-1)).toContain('tab=all');
  await page.getByLabel('Review exceptions only').check();
  await expect.poll(() => reads.at(-1)).toContain('tab=exceptions');
});

test('Accounts can inspect economics but cannot approve a customer book price', async ({ page }) => {
  await page.route('**/api/orders?customers=1', (route) => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', (route) => route.fulfill({ json: { rows: [row], offset: 0, hasMore: false } }));
  await page.goto('/?role=accounts');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByRole('button', { name: 'Review item', exact: true }).click();
  await page.getByLabel(/^Decision note/).fill('Review only');
  await expect(page.getByRole('button', { name: 'Recommended ₹445.00' })).toBeDisabled();
});

test('customer book previews visible economics and approves eligible purchased items together', async ({ page }) => {
  const approvalPreviewHash = 'b'.repeat(64);
  const posts: Array<{ action: string; payload: Record<string, string> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true, applied: 1, excluded: 2 } });
      return;
    }
    await route.fulfill({ json: {
      rows: [{ ...row, currentCost: 300, costChange: 0, continuity: 420 },
        { ...row, tallyKey: 'CRP', itemName: 'CRP reagent', lastRate: 620, historicCost: 390, currentCost: 410, costChange: 20, recommended: 640, status: 'REVIEW_REQUIRED' },
        { ...row, tallyKey: 'FIXED', itemName: 'Fixed reagent', fixed: true, lastRate: 700, recommended: 700, status: 'REVIEW_REQUIRED' }],
      offset: 0, hasMore: false, approvalPreviewHash, bulkTotalCount: 3,
      bulkEligibleCount: 1, bulkExcludedCount: 2, bulkEligibleKeys: ['GLUCOSE'],
    } });
  });
  await page.goto('/');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('Glucose reagent');
  await expect(page.getByRole('table')).toContainText('CRP reagent');
  await expect(page.getByRole('table')).toContainText('Fixed reagent');
  await expect(page.getByRole('table')).toContainText('₹420.00');
  await expect(page.getByText('3 purchased items · 1 ready · 2 protected or need review')).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Cost increase · review');
  await page.getByLabel('Accept recommended prices').uncheck();
  await expect(page.getByRole('button', { name: 'Approve price book' })).toBeDisabled();
  await page.getByLabel('Accept recommended prices').check();
  await page.getByRole('button', { name: 'Approve price book' }).click();
  await expect.poll(() => posts).toMatchObject([{ action: 'approve_customer_price_book', payload: { customerId, approvalPreviewHash } }]);
  expect(posts[0].payload.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByText('1 recommended price approved. 2 fixed, already-approved, or review-needed items were left unchanged.')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('stockflow:pricing-recovery:fixture@example.test'))).toBe('[]');
});

test('customer group prices use a gross margin preview and bind one approval to its hash', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      const command = route.request().postDataJSON(); posts.push(command);
      await route.fulfill({ json: command.action === 'preview_customer_group_margin' ? {
        customerId, itemGroup: 'Sysmex', grossMarginPercent: 35, previewHash: 'c'.repeat(64), eligibleCount: 1, excludedCount: 1,
        rows: [
          { tallyKey: 'ITEM-1', itemName: 'Sysmex reagent', lastRate: 500, currentCost: 300, proposedRate: 461.54, grossMarginPercent: 35, eligible: true, exclusionReason: null, costChange: 25 },
          { tallyKey: 'ITEM-2', itemName: 'Sysmex control', lastRate: 400, currentCost: null, proposedRate: null, grossMarginPercent: null, eligible: false, exclusionReason: 'Missing current cost', costChange: null },
        ],
      } : { ok: true, applied: 1, excluded: 1 } });
      return;
    }
    await route.fulfill({ json: { rows: [row], offset: 0, hasMore: false } });
  });
  await page.goto('/');
  await page.getByLabel('Select customer').fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Catalog group').selectOption('Sysmex');
  await page.getByLabel('Gross margin percent').fill('35');
  await page.getByRole('button', { name: 'Preview item prices' }).click();
  const groupPreview = page.getByRole('region', { name: 'Group gross margin pricing' }).getByRole('table');
  await expect(groupPreview).toContainText('₹461.54');
  await expect(groupPreview).toContainText('Missing current cost');
  await page.getByRole('button', { name: 'Approve 1 gross margin prices' }).click();
  expect(posts[0]).toEqual({ action: 'preview_customer_group_margin', payload: { customerId, itemGroup: 'Sysmex', grossMarginPercent: 35 } });
  expect(posts[1]).toMatchObject({ action: 'approve_customer_group_margin', payload: { customerId, itemGroup: 'Sysmex', grossMarginPercent: 35, previewHash: 'c'.repeat(64) } });
  expect(posts[1].payload.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByText('1 item price approved at 35.00% gross margin. 1 excluded item was left unchanged.')).toBeVisible();
});

test('price proposal rows send one proposal per product', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('445');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 2', { exact: true }).fill('CRP');
  await page.getByRole('button', { name: 'CRP reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 2 (₹)', { exact: true }).fill('640');
  await page.getByLabel('Business reason').fill('Agreed customer rates');
  await page.locator('select:has(option[value="quotation"])').selectOption('quotation');
  await page.getByLabel('Source reference', { exact: true }).fill('QUOTE-42');
  await page.getByLabel('Valid from', { exact: true }).fill('2030-04-01');
  await page.getByLabel('Valid to', { exact: false }).fill('2031-03-31');
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  await expect(page.getByText('Price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts).toMatchObject([
    { action: 'create_price_contract', payload: { tallyKey: 'GLUCOSE', price: 445 } },
    { action: 'create_price_contract', payload: { tallyKey: 'CRP', price: 640 } },
  ]);
  for (const post of posts) {
    expect(post.payload).toMatchObject({ customerId, validFrom: '2030-04-01', validTo: '2031-03-31', source: 'quotation', sourceReference: 'QUOTE-42', reason: 'Agreed customer rates' });
    expect(post.payload.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  }
  expect(posts[0].payload.idempotencyKey).not.toBe(posts[1].payload.idempotencyKey);
  await expect(page.getByLabel('Product', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Selling price (₹)', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Product 2', { exact: true })).toHaveCount(0);
});

test('price proposal rows keep saved rows and retry only the failed one', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      if (posts.length === 2) { await route.fulfill({ status: 400, json: { error: 'Price conflicts with an existing proposal' } }); return; }
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('445');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 2', { exact: true }).fill('CRP');
  await page.getByRole('button', { name: 'CRP reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 2 (₹)', { exact: true }).fill('640');
  await page.getByLabel('Business reason').fill('Agreed customer rates');
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  const first = page.getByRole('group', { name: 'Price proposal 1', exact: true });
  await expect(first.getByText('Saved', { exact: true })).toBeVisible();
  await expect(first.getByRole('textbox')).toHaveCount(0);
  await expect(first.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: 'Price conflicts with an existing proposal' })).toBeVisible();
  await expect(page.getByText('1 of 2 saved. Fix or resend the others.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(2);
  await page.getByRole('button', { name: 'Send for approval', exact: true }).click();
  await expect(page.getByText('Price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toEqual(posts[1]);
  expect(posts[2]).toMatchObject({ action: 'create_price_contract', payload: { tallyKey: 'CRP', price: 640 } });
});

test('price proposal rows block a duplicate product', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } });
  });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('445');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 2', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 2 (₹)', { exact: true }).fill('640');
  await page.getByLabel('Business reason').fill('Agreed customer rates');
  await page.getByRole('button', { name: 'Send 2 for approval', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This product is already in this list.' })).toBeVisible();
  expect(posts).toHaveLength(0);
});

test('price proposal rows stay usable on a phone', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [] } });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('445');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 2', { exact: true }).fill('CRP');
  await page.getByRole('button', { name: 'CRP reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 2 (₹)', { exact: true }).fill('640');
  await page.getByLabel('Business reason').fill('Agreed customer rates');
  await expect(page.getByRole('button', { name: 'Test Laboratory', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'CRP reagent Reagents', exact: true })).toHaveCount(0);
  for (const label of ['Selling price (₹)', 'Selling price 2 (₹)']) {
    const input = page.getByLabel(label, { exact: true });
    await input.scrollIntoViewIfNeeded();
    await expect(input).toBeVisible();
    expect(await input.evaluate(el => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    })).toBe(true);
  }
  expect(posts).toHaveLength(0);
});

test('price proposal rows keep every unresolved receipt when a middle row is uncertain', async ({ page }) => {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  await page.route('**/api/orders?customers=1', route => route.fulfill({ json: { customers: [{ id: customerId, name: 'Test Laboratory' }] } }));
  await page.route('**/api/orders?catalog=1', route => route.fulfill({ json: { catalog: [
    { tallyKey: 'GLUCOSE', item: 'Glucose reagent', group: 'Reagents', active: true },
    { tallyKey: 'CRP', item: 'CRP reagent', group: 'Reagents', active: true },
    { tallyKey: 'URIC', item: 'Uric reagent', group: 'Reagents', active: true },
  ] } }));
  await page.route('**/api/pricing**', async route => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      if (posts.length === 2) { await route.abort('failed'); return; }
      await route.fulfill({ json: { ok: true } });
    } else if (route.request().url().includes('recoveryKey=')) await route.fulfill({ json: { status: 'unresolved' } });
    else await route.fulfill({ json: route.request().url().includes('policies=1') ? { policies: [] } : { contracts: [priceContract({ id: customerId, customerId, customerName: 'Test Laboratory', tallyKey: 'GLUCOSE', price: 445, validFrom: '2026-01-01', status: 'pending_approval', source: 'customer_contract', reason: 'Test', version: 1 })] } });
  });
  await page.goto('/?view=workspace');
  await page.getByText('Pricing administration', { exact: true }).click();
  await page.getByRole('button', { name: '+ Propose price', exact: true }).click();
  await page.getByLabel('Customer', { exact: true }).fill('Test');
  await page.getByRole('button', { name: 'Test Laboratory', exact: true }).click();
  await page.getByLabel('Product', { exact: true }).fill('Glucose');
  await page.getByRole('button', { name: 'Glucose reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price (₹)', { exact: true }).fill('100');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 2', { exact: true }).fill('CRP');
  await page.getByRole('button', { name: 'CRP reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 2 (₹)', { exact: true }).fill('200');
  await page.getByRole('button', { name: 'Add another product', exact: true }).click();
  await page.getByLabel('Product 3', { exact: true }).fill('Uric');
  await page.getByRole('button', { name: 'Uric reagent Reagents', exact: true }).click();
  await page.getByLabel('Selling price 3 (₹)', { exact: true }).fill('300');
  await page.getByLabel('Business reason').fill('Agreed customer rates');
  await page.getByRole('button', { name: 'Send 3 for approval', exact: true }).click();
  await expect(page.getByText('2 of 3 saved. Fix or resend the others.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts).toMatchObject([
    { action: 'create_price_contract', payload: { tallyKey: 'GLUCOSE', price: 100 } },
    { action: 'create_price_contract', payload: { tallyKey: 'CRP', price: 200 } },
    { action: 'create_price_contract', payload: { tallyKey: 'URIC', price: 300 } },
  ]);
  await expect(page.getByRole('group', { name: 'Price proposal 1', exact: true }).getByText('Saved', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Price proposal 3', exact: true }).getByText('Saved', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Price proposal 2', exact: true }).getByRole('alert')).toBeVisible();
  const receipts = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(k => k.startsWith('stockflow:pricing-recovery:'));
    return key ? JSON.parse(sessionStorage.getItem(key) || '[]') : [];
  });
  expect(receipts).toHaveLength(1);
  expect(receipts[0].idempotencyKey).toBe(posts[1].payload.idempotencyKey);
  expect(receipts[0].idempotencyKey).not.toBe(posts[0].payload.idempotencyKey);
  expect(receipts[0].idempotencyKey).not.toBe(posts[2].payload.idempotencyKey);
  await page.getByRole('button', { name: 'Send for approval', exact: true }).click();
  await expect.poll(() => posts.length).toBe(4);
  expect(posts[3]).toEqual(posts[1]);
  await expect(page.getByText('Price proposals saved. Administrator or Management can approve them.', { exact: true })).toBeVisible();
  expect(posts).toHaveLength(4);
});
