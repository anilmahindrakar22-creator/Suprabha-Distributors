import { describe, expect, it } from 'vitest';
import { matchPriceSheet, parseCsv, parsePriceSheet, priceSheetTemplate, PRICE_SHEET_MAX_ROWS, type SheetRow } from '../../lib/price-sheet';

const customers = [{ id: 'sample', name: 'Sample Laboratory' }];
const catalog = [{ tallyKey: 'glucose-key', item: 'Glucose reagent', active: true }];
const today = '2027-01-01';
const row = (patch: Partial<SheetRow> = {}): SheetRow => ({ line: 2, customer: 'Sample Laboratory', product: 'Glucose reagent', price: '445', validFrom: '', validTo: '', ...patch });
const match = (patch: Partial<SheetRow> = {}) => matchPriceSheet([row(patch)], customers, catalog, today)[0];
const priceError = 'Price must be a number between 0.01 and 100000000, with at most 2 decimals.';

describe('parseCsv', () => {
  it('handles BOM, quoted commas, doubled quotes and embedded newlines without trimming', () => {
    expect(parseCsv('\uFEFF" Sample, Laboratory ","Glucose ""reagent""","a\r\nb\nc\rd"')).toEqual([
      [' Sample, Laboratory ', 'Glucose "reagent"', 'a\r\nb\nc\rd'],
    ]);
  });
  it.each(['\r\n', '\n', '\r'])('handles %j and skips blank rows', (newline) => {
    expect(parseCsv(`${newline},,${newline}  , ${newline}a,b${newline}c,${newline}`)).toEqual([['a', 'b'], ['c', '']]);
  });
  it('consumes unterminated quotes to the end', () => {
    expect(parseCsv('a,"b,c\nd')).toEqual([['a', 'b,c\nd']]);
  });
});

describe('parsePriceSheet', () => {
  it('exports the fixed template and row limit', () => {
    expect(priceSheetTemplate).toBe('Customer,Product,Price,Valid from,Valid to\r\nSample Laboratory,Sample reagent,445,2027-01-01,\r\n');
    expect(PRICE_SHEET_MAX_ROWS).toBe(100);
  });
  it.each([
    [' CUSTOMER_name ', 'PRODUCT-NAME', 'SELLING__PRICE', 'Effective-from', 'UNTIL'],
    ['Customer', 'Item', 'rate', 'from', 'to'],
    ['Customer name', 'Item name', 'Price', 'Valid from', 'Valid to'],
    ['Customer', 'TALLY_KEY', 'Price', 'Valid from', 'Valid to'],
  ])('accepts aliases %j', (...headers) => {
    expect(parsePriceSheet(`${headers.join(',')},Extra\n Sample Laboratory , Glucose reagent , 445 , 2027-01-01 , 2027-02-01 ,ignored`)).toEqual({
      rows: [row({ validFrom: '2027-01-01', validTo: '2027-02-01' })], errors: [],
    });
  });
  it.each([
    ['Product,Price', 'Customer'], ['Customer,Price', 'Product'], ['Customer,Product', 'Price'],
    ['', 'Customer, Product, Price'], ['Price', 'Customer, Product'],
  ])('lists missing columns for %j', (header, missing) => {
    expect(parsePriceSheet(header)).toEqual({ rows: [], errors: [`The sheet needs these columns: ${missing}.`] });
  });
  it.each(['Customer,Product,Price', 'Customer,Product,Price,Extra\n,,,ignored'])('rejects sheets without price rows', (text) => {
    expect(parsePriceSheet(text)).toEqual({ rows: [], errors: ['The sheet has no price rows.'] });
  });
  it('limits retained data rows', () => {
    expect(parsePriceSheet('Customer,Product,Price\na,b,1\nc,d,2', 1)).toEqual({ rows: [], errors: ['The sheet has more than 1 rows. Send it in parts of 1 or fewer.'] });
    expect(parsePriceSheet('Customer,Product,Price,Extra\n,,,ignored\na,b,1', 1).errors).toEqual([]);
  });
  it('counts nonempty CSV records including skipped data records, not physical lines', () => {
    expect(parsePriceSheet('\nCustomer,Product,Price,Extra\n\n,,,ignored\n"Sample\nLaboratory",Glucose reagent,445,\n,,,\nSample Laboratory,Glucose reagent,446').rows).toEqual([
      row({ line: 3, customer: 'Sample\nLaboratory' }), row({ line: 4, price: '446' }),
    ]);
  });
});

describe('matchPriceSheet', () => {
  it.each(['Sample Laboratory', '  SAMPLE   laboratory  '])('resolves customer %j with all required fields', (customer) => {
    expect(match({ customer })).toEqual({ line: 2, customerId: 'sample', customerName: 'Sample Laboratory', tallyKey: 'glucose-key', productName: 'Glucose reagent', price: 445, validFrom: today });
  });
  it.each([[' ', 'Customer is missing.'], ['Unknown Laboratory', 'Customer not found.']])('rejects customer %j first', (customer, error) => {
    expect(match({ customer, product: '', price: '' })).toEqual({ line: 2, error });
  });
  it('rejects ambiguous customers', () => {
    expect(matchPriceSheet([row()], [...customers, { id: 'second', name: ' SAMPLE  Laboratory ' }], catalog, today)[0]).toEqual({ line: 2, error: 'More than one customer has this name.' });
  });
  it.each(['Glucose reagent', ' GLUCOSE   REAGENT ', ' GLUCOSE-KEY '])('matches product %j', (product) => {
    expect(match({ product }).tallyKey).toBe('glucose-key');
  });
  it.each([['', 'Product is missing.'], ['Unknown reagent', 'Product not found.']])('preserves customer on product failure %j', (product, error) => {
    expect(match({ product, price: '' })).toEqual({ line: 2, customerId: 'sample', customerName: 'Sample Laboratory', error });
  });
  it('distinguishes inactive and ambiguous products, including name/key collisions', () => {
    expect(matchPriceSheet([row()], customers, [{ ...catalog[0], active: false }], today)[0].error).toBe('This product is not active.');
    expect(matchPriceSheet([row()], customers, [...catalog, { tallyKey: 'Glucose reagent', item: 'Sample reagent', active: true }], today)[0].error).toBe('More than one product has this name.');
    expect(matchPriceSheet([row()], customers, [...catalog, { ...catalog[0], active: false }], today)[0].error).toBeUndefined();
  });
  it.each([['1,234.50', 1234.5], ['₹445', 445], ['Rs 445', 445], ['inr 445', 445], ['0.01', 0.01], ['100000000', 100000000]])('accepts price %j', (price, expected) => {
    expect(match({ price }).price).toBe(expected);
  });
  it.each(['445.555', '0', '0.00', '100000001', 'text', '-1', '1e2', '.50', ''])('rejects price %j before dates', (price) => {
    expect(match({ price, validFrom: 'bad' })).toEqual({ line: 2, customerId: 'sample', customerName: 'Sample Laboratory', tallyKey: 'glucose-key', productName: 'Glucose reagent', error: priceError });
  });
  it.each(['2027-02-03', '03/02/2027', '03-02-2027'])('normalizes dates %j', (date) => {
    expect(match({ validFrom: date, validTo: date })).toMatchObject({ validFrom: '2027-02-03', validTo: '2027-02-03' });
  });
  it.each(['31/02/2027', '2027-13-01', '29/02/2027', '29/02/1900', '2027-00-01', '2027-01-00', '03/02-2027', 'bad'])('rejects invalid calendar date %j in either field', (date) => {
    expect(match({ validFrom: date, validTo: 'bad' })).toMatchObject({ price: 445, error: 'Valid from is not a real date. Use yyyy-mm-dd or dd/mm/yyyy.' });
    expect(match({ validFrom: date }).validFrom).toBeUndefined();
    expect(match({ validTo: date })).toMatchObject({ validFrom: today, error: 'Valid to is not a real date. Use yyyy-mm-dd or dd/mm/yyyy.' });
    expect(match({ validTo: date }).validTo).toBeUndefined();
  });
  it('accepts leap dates and defaults blank validFrom to today', () => {
    expect(match({ validFrom: '29/02/2000' }).validFrom).toBe('2000-02-29');
    expect(match({ validFrom: '  ' }).validFrom).toBe(today);
    expect(match().validTo).toBeUndefined();
  });
  it('preserves resolved fields when validTo precedes validFrom', () => {
    expect(match({ validTo: '31/12/2026' })).toMatchObject({ price: 445, validFrom: today, validTo: '2026-12-31', error: 'Valid to is before Valid from.' });
  });
  it('points duplicates at the first valid line and allows different validFrom dates', () => {
    const results = matchPriceSheet([row({ line: 3 }), row({ line: 5, validFrom: '01/01/2027' }), row({ line: 6 }), row({ line: 7, validFrom: '2027-02-01' })], customers, catalog, today);
    expect(results.map((entry) => [entry.line, entry.error])).toEqual([[3, undefined], [5, 'Duplicate of line 3.'], [6, 'Duplicate of line 3.'], [7, undefined]]);
    expect(results[1]).toMatchObject({ customerId: 'sample', tallyKey: 'glucose-key', price: 445, validFrom: today });
  });
  it('does not reserve duplicate keys for invalid rows or override earlier errors', () => {
    const results = matchPriceSheet([row({ price: '0' }), row({ line: 3 }), row({ line: 4, validTo: 'bad' })], customers, catalog, today);
    expect(results.map((entry) => entry.error)).toEqual([priceError, undefined, 'Valid to is not a real date. Use yyyy-mm-dd or dd/mm/yyyy.']);
  });
});
