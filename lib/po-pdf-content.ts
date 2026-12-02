import type { PurchaseOrder } from './purchase-orders';
import type { Letterhead } from './letterhead';
import { formatPaise } from './wallet-format';
import { rupeesInWords } from './amount-in-words';

export type PoPdfExtras = { logo: { type: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | null; terms: string[] };
export type PoPdfRow = { serial: string; item: string; quantity: string; unit: string; rate?: string; amount?: string };
export type PoPdfContent = {
  companyName: string; title: 'Purchase order';
  poNumber: string; date: string; supplier: string; showRates: boolean;
  columns: string[]; rows: PoPdfRow[]; total?: string;
  headerIds: string[]; billTo: string[]; shipTo: string[]; itemCountLabel: string; cancelled: boolean;
  signatory: { forLine: string; label: string }; signatureNote: string; fileName: string;
  logo: PoPdfExtras['logo']; amountInWords?: string; gstNote: string | null; instructions: string[]; footer: string;
};

const cleanLine = (value: string) => value.replace(/(?:,\s*)+/g, ', ').replace(/\s+/g, ' ').replace(/^[, ]+|[, ]+$/g, '');
const lines = (value: string) => value.split('\n').map(cleanLine).filter(Boolean);

export function buildPoPdfContent(po: PurchaseOrder, letterhead: Letterhead | null, extras?: PoPdfExtras | null, ids?: { dlNumber: string; email: string } | null): PoPdfContent {
  const companyName = letterhead?.companyName || 'Suprabha Distributors';
  const address = letterhead ? lines(letterhead.address) : [];
  const delivery = letterhead ? lines(letterhead.deliveryAddress) : [];
  const comparable = (values: string[]) => values.join('').toLowerCase().replace(/\s/g, '');
  const headerIds = [
    ...(letterhead?.gstin ? [`GSTIN ${letterhead.gstin}`] : []),
    ...(ids?.dlNumber.trim() ? [`DL ${ids.dlNumber.trim()}`] : []),
  ];
  const billTo = [
    companyName, ...address,
    ...(letterhead?.phone ? [`Phone: ${letterhead.phone}`] : []),
    ...(ids?.email.trim() ? [`Email: ${ids.email.trim()}`] : []),
  ];
  const shipTo = delivery.length && comparable(delivery) !== comparable(address) ? delivery : ['Same as billing address'];
  const parsedDate = new Date(po.createdAt);
  const date = Number.isFinite(parsedDate.getTime())
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(parsedDate)
    : '';
  const showRates = po.lines.length > 0 && po.lines.every((line) => Object.hasOwn(line, 'rate'));
  const columns = ['#', 'Item', 'Qty', 'Unit', ...(showRates ? ['Rate', 'Amount'] : [])];
  const rows = po.lines.map((line, index): PoPdfRow => {
    const row: PoPdfRow = {
      serial: String(index + 1),
      item: line.itemName,
      quantity: String(Math.round(line.quantity * 1000) / 1000),
      unit: line.unit?.trim() || '—',
    };
    if (showRates) {
      if (line.rate === null) {
        row.rate = '—';
        row.amount = '—';
      } else if (typeof line.rate === 'number' && Number.isFinite(line.rate)) {
        row.rate = formatPaise(Math.round(line.rate * 100));
        row.amount = formatPaise(Math.round(line.quantity * line.rate * 100));
      }
    }
    return row;
  });
  const content: PoPdfContent = {
    companyName, title: 'Purchase order', poNumber: po.poNumber, date,
    supplier: po.supplierName, showRates, columns, rows,
    headerIds, billTo, shipTo, itemCountLabel: `${rows.length} ${rows.length === 1 ? 'item' : 'items'}`,
    signatory: { forLine: `For ${companyName}`, label: 'Authorised signatory' },
    cancelled: po.status === 'cancelled',
    signatureNote: 'This is a computer-generated purchase order and does not need a signature.',
    fileName: `${po.poNumber.replaceAll('/', '-')}.pdf`,
    logo: extras?.logo ?? null,
    gstNote: showRates ? 'Rates are exclusive of GST; GST as applicable.' : null,
    instructions: [`Please quote ${po.poNumber} on your invoice and delivery challan.`,
      'Please confirm this order and your expected delivery date.',
      ...(extras?.terms ?? []).map(term => term.trim()).filter(Boolean).slice(0, 5)],
    footer: `Computer-generated purchase order · ${po.poNumber}`,
  };
  if (showRates && typeof po.totalValue === 'number' && Number.isFinite(po.totalValue)) {
    content.total = formatPaise(Math.round(po.totalValue * 100));
    content.amountInWords = rupeesInWords(Math.round(po.totalValue * 100));
  }
  if ((po.revisionCount ?? 0) > 0) {
    const changes = po.lines.filter(line => line.originalQuantity !== undefined && line.originalQuantity !== line.quantity).map(line => `${line.itemName} was ${line.originalQuantity}, now ${line.quantity}`);
    content.instructions.unshift(`Revision ${po.revisionCount}.${changes.length ? ` Changed: ${changes.join('; ')}` : ''}`);
    content.footer += ` · Revision ${po.revisionCount}`;
  }
  return content;
}
