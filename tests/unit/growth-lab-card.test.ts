import { expect, it } from 'vitest';
import { barWidths, daysAgoLabel, declinePercent, monthBars } from '../../lib/growth-lab-card';

it('calculates decline including no previous sales', () => {
  expect(declinePercent(28, 100)).toBe(72);
  expect(declinePercent(20, 0)).toBe(0);
});
it('clamps bar widths and keeps small values visible', () => {
  expect(barWidths(28, 100).before).toBe(100);
  expect(barWidths(28, 100).last).toBeCloseTo(28);
  expect(barWidths(120, 100).last).toBe(100);
  expect(barWidths(0, 0).last).toBe(2);
  expect(barWidths(1, 1000).last).toBe(2);
});
it('scales months to their own maximum', () => {
  expect(monthBars([0, 50, 100, -20])).toEqual([0, 50, 100, 0]);
  expect(monthBars([0, 0, 0])).toEqual([0, 0, 0]);
});
it('labels calendar days across month boundaries', () => {
  expect(daysAgoLabel('2026-12-15', '2026-12-15')).toBe('today');
  expect(daysAgoLabel('2026-12-14', '2026-12-15')).toBe('yesterday');
  expect(daysAgoLabel('2026-11-30', '2026-12-15')).toBe('15 days ago');
});
