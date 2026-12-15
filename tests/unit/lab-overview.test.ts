import { describe, expect, it } from 'vitest';
import { monthYear, ourReplacementDate, replacementWindowOpen } from '../../lib/lab-overview';

describe('our replacement dates', () => {
  it('adds six calendar years and clamps 29 February', () => {
    expect(ourReplacementDate('2020-02-29')).toBe('2026-02-28');
    expect(ourReplacementDate('2020-12-15')).toBe('2026-12-15');
  });
  it('has no replacement date or window without a placement date', () => {
    expect(ourReplacementDate(null)).toBeNull();
    expect(ourReplacementDate(undefined)).toBeNull();
    expect(replacementWindowOpen(null, '2026-12-15')).toBe(false);
  });
  it('includes exactly twelve months away and all past dates', () => {
    expect(replacementWindowOpen('2027-12-15', '2026-12-15')).toBe(true);
    expect(replacementWindowOpen('2027-12-16', '2026-12-15')).toBe(false);
    expect(replacementWindowOpen('2020-01-01', '2026-12-15')).toBe(true);
    expect(replacementWindowOpen('2025-02-28', '2024-02-29')).toBe(true);
    expect(replacementWindowOpen('2025-03-01', '2024-02-29')).toBe(false);
  });
  it('formats a calendar month without timezone shifts and rejects invalid dates', () => {
    expect(monthYear('2026-03-01')).toBe('Mar 2026');
    expect(monthYear(null)).toBeNull();
    expect(monthYear('2026-02-29')).toBeNull();
    expect(ourReplacementDate('bad')).toBeNull();
  });
});
