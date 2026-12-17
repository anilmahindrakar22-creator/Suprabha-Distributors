export const priceSheetTemplate: string = 'Customer,Product,Price,Valid from,Valid to\r\nSample Laboratory,Sample reagent,445,2027-01-01,\r\n';
export const PRICE_SHEET_MAX_ROWS = 100;

export type SheetRow = { line: number; customer: string; product: string; price: string; validFrom: string; validTo: string };
export type ParsedSheet = { rows: SheetRow[]; errors: string[] };
export type SheetCustomer = { id: string; name: string };
export type SheetProduct = { tallyKey: string; item: string; active: boolean };
export type MatchedRow = { line: number; customerId?: string; customerName?: string; tallyKey?: string; productName?: string; price?: number; validFrom?: string; validTo?: string; error?: string };

export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  const finishRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== '')) rows.push(cells);
    cells = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') { cells.push(cell); cell = ''; }
    else if (char === '\r' || char === '\n') {
      finishRow();
      if (char === '\r' && source[i + 1] === '\n') i++;
    } else cell += char;
  }
  finishRow();
  return rows;
}

export function parsePriceSheet(text: string, maxRows = PRICE_SHEET_MAX_ROWS): ParsedSheet {
  const [header = [], ...data] = parseCsv(text);
  const names = header.map((name) => name.trim().toLowerCase().replace(/[\s_-]+/g, ' '));
  const column = (aliases: string[]) => names.findIndex((name) => aliases.includes(name));
  const customer = column(['customer', 'customer name']);
  const product = column(['product', 'product name', 'item', 'item name', 'tally key']);
  const price = column(['price', 'selling price', 'rate']);
  const validFrom = column(['valid from', 'from', 'effective from']);
  const validTo = column(['valid to', 'to', 'until']);
  const missing = [['Customer', customer], ['Product', product], ['Price', price]]
    .filter(([, index]) => index === -1).map(([name]) => name);
  if (missing.length) return { rows: [], errors: [`The sheet needs these columns: ${missing.join(', ')}.`] };
  const rows = data.map((cells, index): SheetRow => {
    const value = (at: number) => (cells[at] ?? '').trim();
    return { line: index + 2, customer: value(customer), product: value(product), price: value(price), validFrom: value(validFrom), validTo: value(validTo) };
  }).filter((row) => row.customer !== '' || row.product !== '' || row.price !== '');
  if (!rows.length) return { rows: [], errors: ['The sheet has no price rows.'] };
  if (rows.length > maxRows) return { rows: [], errors: [`The sheet has more than ${maxRows} rows. Send it in parts of ${maxRows} or fewer.`] };
  return { rows, errors: [] };
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function calendarDate(value: string): string | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{2})([/-])(\d{2})\2(\d{4})$/.exec(value);
  if (!iso && !local) return undefined;
  const year = Number(iso ? iso[1] : local![4]);
  const month = Number(iso ? iso[2] : local![3]);
  const day = Number(iso ? iso[3] : local![1]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return undefined;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function matchPriceSheet(rows: SheetRow[], customers: SheetCustomer[], catalog: SheetProduct[], today: string): MatchedRow[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const result: MatchedRow = { line: row.line };
    const fail = (error: string): MatchedRow => ({ ...result, error });
    const customer = normalize(row.customer);
    if (!customer) return fail('Customer is missing.');
    const customerMatches = customers.filter((entry) => normalize(entry.name) === customer);
    if (!customerMatches.length) return fail('Customer not found.');
    if (customerMatches.length > 1) return fail('More than one customer has this name.');
    result.customerId = customerMatches[0].id;
    result.customerName = customerMatches[0].name;
    const product = normalize(row.product);
    if (!product) return fail('Product is missing.');
    const products = catalog.filter((entry) => normalize(entry.item) === product || normalize(entry.tallyKey) === product);
    const active = products.filter((entry) => entry.active);
    if (!active.length) return fail(products.length ? 'This product is not active.' : 'Product not found.');
    if (active.length > 1) return fail('More than one product has this name.');
    result.tallyKey = active[0].tallyKey;
    result.productName = active[0].item;
    const price = row.price.replace(/₹|Rs|INR|\s|,/gi, '');
    const amount = Number(price);
    if (!/^\d+(\.\d{1,2})?$/.test(price) || amount < 0.01 || amount > 100000000) {
      return fail('Price must be a number between 0.01 and 100000000, with at most 2 decimals.');
    }
    result.price = amount;
    const from = row.validFrom.trim();
    const parsedFrom = from ? calendarDate(from) : today;
    if (!parsedFrom) return fail('Valid from is not a real date. Use yyyy-mm-dd or dd/mm/yyyy.');
    result.validFrom = parsedFrom;
    const to = row.validTo.trim();
    if (to) {
      const parsedTo = calendarDate(to);
      if (!parsedTo) return fail('Valid to is not a real date. Use yyyy-mm-dd or dd/mm/yyyy.');
      result.validTo = parsedTo;
      if (parsedTo < parsedFrom) return fail('Valid to is before Valid from.');
    }
    const key = JSON.stringify([result.customerId, result.tallyKey, result.validFrom]);
    const earlier = seen.get(key);
    if (earlier !== undefined) return fail(`Duplicate of line ${earlier}.`);
    seen.set(key, row.line);
    return result;
  });
}
