import type { EconomicTarget } from '@/lib/instrument-economics-types';

export type EconomicTargetHealthFilter = 'all' | EconomicTarget['health'];
export type EconomicTargetKindFilter = 'all' | EconomicTarget['kind'];
export type InstrumentEconomicsPortfolioFilterValues = {
  query: string;
  health: EconomicTargetHealthFilter;
  kind: EconomicTargetKindFilter;
};

const healthOptions: { value: EconomicTargetHealthFilter; label: string }[] = [
  { value: 'all', label: 'All statuses' }, { value: 'healthy', label: 'Healthy' }, { value: 'watch', label: 'Watch' },
  { value: 'critical', label: 'Critical' }, { value: 'data_incomplete', label: 'Data incomplete' },
  { value: 'inactive', label: 'Inactive' }, { value: 'proposed', label: 'Proposed' },
];
const kindOptions: { value: EconomicTargetKindFilter; label: string }[] = [
  { value: 'all', label: 'All types' }, { value: 'placement', label: 'Placement' }, { value: 'group', label: 'Group' },
];

export function filterEconomicTargets(
  targets: EconomicTarget[],
  filters: InstrumentEconomicsPortfolioFilterValues,
): EconomicTarget[] {
  const query = filters.query.trim().toLocaleLowerCase();
  return targets.filter(target => {
    const matchesQuery = !query || [target.name, target.customerName, target.siteId, target.modelId]
      .some(value => value.toLocaleLowerCase().includes(query));
    return matchesQuery && (filters.health === 'all' || target.health === filters.health)
      && (filters.kind === 'all' || target.kind === filters.kind);
  });
}

export function InstrumentEconomicsPortfolioFilters({
  filters, onChange, total, matching,
}: {
  filters: InstrumentEconomicsPortfolioFilterValues;
  onChange: (filters: InstrumentEconomicsPortfolioFilterValues) => void;
  total: number;
  matching: number;
}) {
  const update = (change: Partial<InstrumentEconomicsPortfolioFilterValues>) => onChange({ ...filters, ...change });
  const hasActiveFilters = filters.query.trim() !== '' || filters.health !== 'all' || filters.kind !== 'all';
  return <div aria-label="Instrument filters" className="flex min-w-0 basis-full flex-wrap items-center gap-2 max-sm:contents lg:flex-1 lg:basis-auto">
    <input aria-label="Search instruments" type="search" value={filters.query} onChange={event => update({ query: event.currentTarget.value })} placeholder="Search instruments" className="min-h-11 w-full min-w-0 basis-full rounded-lg border border-sf-line-strong bg-white px-2 text-xs max-sm:order-1 max-sm:col-span-2 lg:min-h-8 lg:w-40 lg:flex-1 lg:basis-auto" />
    <details className="relative max-sm:order-3">
      <summary className="min-h-11 cursor-pointer py-3 text-xs rounded-lg border border-sf-line-strong bg-white px-2 lg:min-h-8 lg:py-2">Status / type{hasActiveFilters ? ' · Filtered' : ''}</summary>
      <div className="absolute right-0 z-10 grid w-48 gap-2 border border-sf-line bg-white p-2 shadow-sm lg:left-0 lg:right-auto">
        <label className="grid gap-1">Status<select aria-label="Status" value={filters.health} onChange={event => update({ health: event.currentTarget.value as EconomicTargetHealthFilter })} className="min-h-11 rounded border border-sf-line lg:min-h-8">{healthOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label className="grid gap-1">Type<select aria-label="Type" value={filters.kind} onChange={event => update({ kind: event.currentTarget.value as EconomicTargetKindFilter })} className="min-h-11 rounded border border-sf-line lg:min-h-8">{kindOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        {hasActiveFilters ? <button type="button" aria-label="Reset filters" onClick={() => onChange({ query: '', health: 'all', kind: 'all' })} className="min-h-11 lg:min-h-8">Reset filters</button> : null}
      </div>
    </details>
    <span aria-live="polite" className="sr-only">{matching} of {total} instruments</span>
  </div>;
}
