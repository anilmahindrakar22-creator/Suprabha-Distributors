function calendarDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function addYears(date: Date, years: number): string {
  const year = date.getUTCFullYear() + years, month = date.getUTCMonth();
  const day = Math.min(date.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

export function ourReplacementDate(placedOn: string | null | undefined): string | null {
  const placed = calendarDate(placedOn);
  return placed ? addYears(placed, 6) : null;
}

export function replacementWindowOpen(dueOn: string | null | undefined, today: string): boolean {
  const due = calendarDate(dueOn), current = calendarDate(today);
  return !!due && !!current && dueOn! <= addYears(current, 1);
}

export function monthYear(value: string | null | undefined): string | null {
  const date = calendarDate(value);
  return date ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date) : null;
}
