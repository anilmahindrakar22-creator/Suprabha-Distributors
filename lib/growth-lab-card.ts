export function declinePercent(last: number, previous: number): number {
  return previous > 0 ? Math.round((1 - last / previous) * 100) : 0;
}

export function barWidths(last: number, previous: number): { before: number; last: number } {
  return { before: 100, last: Math.max(2, Math.min(100, previous > 0 ? last / previous * 100 : 0)) };
}

export function monthBars(monthsPaise: number[]): number[] {
  const best = Math.max(0, ...monthsPaise);
  return monthsPaise.map(value => best > 0 && value > 0 ? value / best * 100 : 0);
}

export function daysAgoLabel(isoDate: string, todayIso: string): string {
  const days = Math.max(0, Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${isoDate}T00:00:00Z`)) / 86400000));
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
