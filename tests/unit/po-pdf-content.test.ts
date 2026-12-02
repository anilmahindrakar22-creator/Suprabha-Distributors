import { describe, expect, it } from 'vitest';
import { buildPoPdfContent } from '../../lib/po-pdf-content';
import type { PurchaseOrder } from '../../lib/purchase-orders';
import type { Letterhead } from '../../lib/letterhead';
import { formatPaise } from '../../lib/wallet-format';

const basePo = (lines: PurchaseOrder['lines'], totalValue?: number | null): PurchaseOrder => ({
  id: 'po-1', poNumber: 'PO/26-27/0001', supplierName: 'Acme Supply', status: 'open', sharedAt: null,
  version: 1, createdAt: '2026-11-04T20:00:00Z', createdByEmail: 'buyer@example.com', lines,
  ...(totalValue === undefined ? {} : { totalValue }),
});
const line = (itemName: string, quantity: number, rate?: number | null): PurchaseOrder['lines'][number] => ({
  itemKey: itemName, itemName, quantity, unit: 'pcs', receivedQuantity: 0,
  ...(rate === undefined ? {} : { rate }),
});
const managementLines = [line('Widget A', 3, 456.78), line('Widget B', 2.5, 123.45)];
const letterhead: Letterhead = {
  companyName: 'Suprabha Distributors', address: '  12 Market Road  \nKolkata', gstin: '19ABCDE1234F1Z5',
  phone: '9876543210', deliveryAddress: '', version: 1, updatedAt: '2026-11-01T00:00:00Z',
};

describe('buildPoPdfContent', () => {
  it('puts GSTIN and trimmed DL in the header and email after the billing phone', () => {
    const content = buildPoPdfContent(basePo(managementLines), letterhead, null, {
      dlNumber: '  KA-GL2-20B-301055/ 21B-301056  ', email: 'suprbhacc@yahoo.co.in',
    });
    expect(content.headerIds).toEqual(['GSTIN 19ABCDE1234F1Z5', 'DL KA-GL2-20B-301055/ 21B-301056']);
    expect(content.billTo).toEqual(['Suprabha Distributors', '12 Market Road', 'Kolkata', 'Phone: 9876543210', 'Email: suprbhacc@yahoo.co.in']);
    expect(content.billTo.some(value => value.includes('GSTIN'))).toBe(false);
  });

  it('supports three arguments with only GSTIN, and omits blank ids and email', () => {
    const content = buildPoPdfContent(basePo(managementLines), letterhead, { logo: null, terms: [] });
    expect(content.headerIds).toEqual(['GSTIN 19ABCDE1234F1Z5']);
    expect(content.billTo.some(value => value.startsWith('Email:'))).toBe(false);
    const blank = buildPoPdfContent(basePo(managementLines), { ...letterhead, gstin: null }, null, { dlNumber: '  ', email: '' });
    expect(blank.headerIds).toEqual([]);
    expect(blank.billTo.some(value => value.startsWith('Email:'))).toBe(false);
    expect(buildPoPdfContent(basePo(managementLines), null).headerIds).toEqual([]);
  });

  it('keeps revision zero unchanged and describes changed quantities on revised POs', () => {
    const po = basePo([{ ...line('Widget A', 12), originalQuantity: 10 }, { ...line('Widget B', 3), originalQuantity: 4 }, line('Unchanged', 2)]);
    const original = buildPoPdfContent(po, letterhead);
    expect(buildPoPdfContent({ ...po, revisionCount: 0 }, letterhead)).toEqual(original);
    const revised = buildPoPdfContent({ ...po, revisionCount: 2 }, letterhead);
    expect(revised.instructions).toEqual(['Revision 2. Changed: Widget A was 10, now 12; Widget B was 4, now 3', ...original.instructions]);
    expect(revised.footer).toBe(`${original.footer} · Revision 2`);
    expect(revised.showRates).toBe(false);
  });
  it('adds serials, words, GST, footer and optional logo', () => {
    const logo = { type: 'image/png' as const, bytes: new Uint8Array([1, 2]) };
    const content = buildPoPdfContent(basePo(managementLines, 990.05), letterhead, { logo, terms: [] });
    expect(content.rows.map(row => row.serial)).toEqual(['1', '2']);
    expect(content.columns[0]).toBe('#');
    expect(content.amountInWords).toBe('Rupees Nine Hundred Ninety and Five Paise Only');
    expect(content.logo).toBe(logo);
    expect(content.gstNote).toBe('Rates are exclusive of GST; GST as applicable.');
    expect(content.footer).toBe('Computer-generated purchase order · PO/26-27/0001');
    expect(content.signatureNote).toBe('This is a computer-generated purchase order and does not need a signature.');
    expect(buildPoPdfContent(basePo(managementLines), null, null).logo).toBeNull();
    expect(buildPoPdfContent(basePo(managementLines), null)).not.toHaveProperty('amountInWords');
  });

  it('keeps the fixed instruction first and takes five nonempty trimmed terms', () => {
    const content = buildPoPdfContent(basePo(managementLines), null, {
      logo: null, terms: ['  First  ', '', '  ', 'Second', '\nThird\n', 'Fourth', 'Fifth', 'Sixth'],
    });
    expect(content.instructions).toEqual([
      'Please quote PO/26-27/0001 on your invoice and delivery challan.',
      'Please confirm this order and your expected delivery date.', 'First', 'Second', 'Third', 'Fourth', 'Fifth',
    ]);
    expect(buildPoPdfContent(basePo(managementLines), null).instructions).toEqual(content.instructions.slice(0, 2));
  });

  it('keeps operations free of monetary fields even when the order has a total', () => {
    const content = buildPoPdfContent(basePo([line('Widget', 1)], 990.05), null);
    expect(content.columns).toEqual(['#', 'Item', 'Qty', 'Unit']);
    expect(content.gstNote).toBeNull();
    expect(content).not.toHaveProperty('total');
    expect(JSON.stringify(content)).not.toContain('amountInWords');
    expect(JSON.stringify(content)).not.toContain('₹');
  });

  it('uses the explicit delivery address when present', () => {
    expect(buildPoPdfContent(basePo(managementLines), { ...letterhead, deliveryAddress: ' Warehouse \n Dock 2 ' }).shipTo)
      .toEqual(['Warehouse', 'Dock 2']);
  });
  it('builds management rows and totals using integer paise formatting', () => {
    const content = buildPoPdfContent(basePo(managementLines, 1678.965), null);
    expect(content.showRates).toBe(true);
    expect(content.gstNote).toBe('Rates are exclusive of GST; GST as applicable.');
    expect(content.columns).toEqual(['#', 'Item', 'Qty', 'Unit', 'Rate', 'Amount']);
    expect(content.rows[0].rate).toBe(formatPaise(45678));
    expect(content.rows[0].amount).toBe(formatPaise(Math.round(3 * 456.78 * 100)));
    expect(content.rows[1].amount).toBe(formatPaise(Math.round(2.5 * 123.45 * 100)));
    expect(content.total).toBe(formatPaise(Math.round(1678.965 * 100)));
    expect(content.rows[0].rate).toBe('₹456.78');
    expect(content.rows[0].amount).toBe('₹1,370.34');
  });

  it('omits all price data for operations and mixed visibility lines', () => {
    const operations = buildPoPdfContent(basePo([line('Widget A', 3), line('Widget B', 2.5)]), null);
    expect(operations.showRates).toBe(false);
    expect(operations.rows.every((row) => !Object.hasOwn(row, 'rate') && !Object.hasOwn(row, 'amount'))).toBe(true);
    expect(Object.hasOwn(operations, 'total')).toBe(false);
    expect(JSON.stringify(operations)).not.toContain('₹');
    const mixed = buildPoPdfContent(basePo([line('Widget A', 3, 456.78), line('Widget B', 2.5)]), null);
    expect(mixed.showRates).toBe(false);
    expect(JSON.stringify(mixed)).not.toContain('₹');
  });

  it('prints em dashes for null rates when rates are visible', () => {
    const content = buildPoPdfContent(basePo([line('Widget A', 3, null)]), null);
    expect(content.showRates).toBe(true);
    expect(content.rows[0].rate).toBe('—');
    expect(content.rows[0].amount).toBe('—');
  });

  it('uses default company details without a letterhead', () => {
    const content = buildPoPdfContent(basePo(managementLines), null);
    expect(content.companyName).toBe('Suprabha Distributors');
    expect(content.billTo).toEqual(['Suprabha Distributors']);
    expect(content.shipTo).toEqual(['Same as billing address']);
    expect(content).not.toHaveProperty('letterheadLines');
    expect(content).not.toHaveProperty('deliveryTo');
  });

  it('orders billing metadata and refers shipping to billing', () => {
    const content = buildPoPdfContent(basePo(managementLines), letterhead);
    expect(content.billTo).toEqual(['Suprabha Distributors', '12 Market Road', 'Kolkata', 'Phone: 9876543210']);
    expect(content.shipTo).toEqual(['Same as billing address']);
  });

  it('cleans comma runs, repeated spaces and empty address lines', () => {
    const content = buildPoPdfContent(basePo(managementLines), { ...letterhead,
      address: ' , #1-892/71/G/1, Ground  Floor,, \n , , \nCity, , , State, ',
      deliveryAddress: ', Warehouse,, , Dock  2, ,\n, ,',
    });
    expect(content.billTo.slice(1, 3)).toEqual(['#1-892/71/G/1, Ground Floor', 'City, State']);
    expect(content.shipTo).toEqual(['Warehouse, Dock 2']);
  });

  it('recognises equal cleaned addresses ignoring case, whitespace and line breaks', () => {
    const content = buildPoPdfContent(basePo(managementLines), { ...letterhead,
      address: '12 Market Road,,\nKolkata', deliveryAddress: ' 12 market road\n KOL KATA, , ',
    });
    expect(content.shipTo).toEqual(['Same as billing address']);
  });

  it('adds singular and plural counts, signatory and cancellation status', () => {
    const content = buildPoPdfContent(basePo([line('Widget', 1)]), letterhead);
    expect(content.itemCountLabel).toBe('1 item');
    expect(buildPoPdfContent(basePo(managementLines), null).itemCountLabel).toBe('2 items');
    expect(buildPoPdfContent(basePo([]), null).itemCountLabel).toBe('0 items');
    expect(content.signatory).toEqual({ forLine: 'For Suprabha Distributors', label: 'Authorised signatory' });
    expect(content.cancelled).toBe(false);
    expect(buildPoPdfContent({ ...basePo([]), status: 'cancelled' }, null).cancelled).toBe(true);
  });

  it('uses a dash for blank units', () => {
    const content = buildPoPdfContent(basePo([null, '', '  '].map(unit => ({ ...line('Widget', 1), unit }))), null);
    expect(content.rows.map(row => row.unit)).toEqual(['—', '—', '—']);
  });

  it('formats dates in Kolkata and creates the PDF file name', () => {
    const content = buildPoPdfContent(basePo(managementLines), null);
    expect(content.date).toBe('05 Nov 2026');
    expect(content.fileName).toBe('PO-26-27-0001.pdf');
    expect(buildPoPdfContent(basePo(managementLines), null).date).toBe('05 Nov 2026');
    expect(buildPoPdfContent({ ...basePo(managementLines), createdAt: 'not a date' }, null).date).toBe('');
  });
});
