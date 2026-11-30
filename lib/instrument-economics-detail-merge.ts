import type { EconomicsWorkspaceData } from './instrument-economics-types';

/** Keep summary figures and attach only detail items from the same generation. */
export function mergeDetail(summary: EconomicsWorkspaceData, detail: EconomicsWorkspaceData): EconomicsWorkspaceData | null {
  if (summary.readView !== 'summary' || detail.readView !== 'detail'
    || summary.generation !== detail.generation || detail.targets.length !== 0
    || !Array.isArray(detail.targetExtras)) return null;

  const extras = new Map(detail.targetExtras.map(extra => [extra.id, extra]));
  const summaryIds = new Set(summary.targets.map(target => target.id));
  if (summaryIds.size !== extras.size || [...summaryIds].some(id => !extras.has(id))) return null;

  const merged = { ...detail, targets: summary.targets.map(target => ({ ...target, itemBreakdown: extras.get(target.id)!.itemBreakdown })) };
  delete merged.targetExtras;
  return merged;
}
