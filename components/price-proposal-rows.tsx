'use client';

import type { CatalogItem } from '@/lib/order-types';

export type ProposalRow = {
  id: string;
  product: CatalogItem | null;
  productQuery: string;
  price: string;
  status: 'idle' | 'saved' | 'failed';
  error?: string;
};

export function newProposalRow(): ProposalRow {
  return { id: crypto.randomUUID(), product: null, productQuery: '', price: '', status: 'idle' };
}

export function PriceProposalRows({ catalog, rows, onChange, busy }: {
  catalog: CatalogItem[];
  rows: ProposalRow[];
  onChange: (rows: ProposalRow[]) => void;
  busy: boolean;
}) {
  function update(id: string, changes: Partial<ProposalRow>) {
    onChange(rows.map(row => row.id === id ? { ...row, ...changes, status: 'idle', error: undefined } : row));
  }

  return <div className="space-y-3 md:col-span-2">
    {rows.map((row, index) => {
      const query = row.productQuery.trim().toLowerCase();
      const matches = row.product || query.length < 2 ? [] : catalog.filter(item => item.active && `${item.item} ${item.group}`.toLowerCase().includes(query)).slice(0, 8);
      const productLabel = index === 0 ? 'Product' : `Product ${index + 1}`;
      const priceLabel = index === 0 ? 'Selling price (₹)' : `Selling price ${index + 1} (₹)`;
      return <div key={row.id} className={rows.length === 1 ? 'space-y-2' : 'space-y-2 rounded-lg border border-sf-line-soft bg-white p-3'} role="group" aria-label={`Price proposal ${index + 1}`}>
        {row.status === 'saved' ? <div className="flex min-h-11 flex-wrap items-center gap-3 text-sm">
          <strong>{row.product?.item}</strong><span>₹{row.price}</span><span className="rounded-full bg-sf-success-soft px-3 py-1 text-xs font-bold text-sf-success">Saved</span>
        </div> : <div className="grid gap-3 md:grid-cols-2">
          <label className="relative text-xs font-bold">{productLabel}<input disabled={busy} value={row.product ? row.product.item : row.productQuery} onChange={event => update(row.id, { product: null, productQuery: event.target.value })} placeholder="Type at least 2 letters" className="mt-1 min-h-11 w-full rounded-lg border border-sf-line px-3 font-normal"/>{matches.length ? <span className="absolute z-10 mt-1 block max-h-60 w-full overflow-y-auto rounded-lg border border-sf-line bg-white p-1 shadow-lg">{matches.map(item => <button key={item.tallyKey} type="button" disabled={busy} onClick={() => update(row.id, { product: item, productQuery: item.item })} className="block min-h-11 w-full rounded-md px-3 py-2 text-left hover:bg-sf-accent-soft"><strong className="block text-xs text-sf-strong">{item.item}</strong>{item.group ? <small className="text-sf-subtle">{item.group}</small> : null}</button>)}</span> : null}</label>
          <label className="text-xs font-bold">{priceLabel}<input disabled={busy} type="number" min="0.01" max="100000000" step="0.01" value={row.price} onChange={event => update(row.id, { price: event.target.value })} className="mt-1 min-h-11 w-full rounded-lg border border-sf-line px-3 font-normal"/></label>
        </div>}
        {row.error ? <p role="alert" className="rounded-lg bg-sf-danger-soft p-3 text-xs font-bold text-sf-danger">{row.error}</p> : null}
        {rows.length > 1 && row.status !== 'saved' ? <button type="button" disabled={busy} onClick={() => onChange(rows.filter(item => item.id !== row.id))} className="min-h-11 rounded-lg border border-sf-line px-3 text-xs font-bold disabled:opacity-50">Remove</button> : null}
      </div>;
    })}
    {rows.length < 20 ? <button type="button" disabled={busy} onClick={() => onChange([...rows, newProposalRow()])} className="min-h-11 rounded-lg border border-sf-line px-3 text-xs font-bold disabled:opacity-50">Add another product</button> : null}
  </div>;
}
