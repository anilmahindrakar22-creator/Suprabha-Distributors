import { describe, expect, it } from 'vitest';
import { isOrderBootstrapShape } from '../../lib/order-bootstrap-shape';

describe('isOrderBootstrapShape', () => {
  it('rejects incomplete or non-object bodies', () => {
    expect(isOrderBootstrapShape({})).toBe(false);
    expect(isOrderBootstrapShape(null)).toBe(false);
    expect(isOrderBootstrapShape([])).toBe(false);
    expect(isOrderBootstrapShape({ orders: [] })).toBe(false);
  });

  it('accepts a body with orders and a snapshot fetchedAt', () => {
    expect(isOrderBootstrapShape({ orders: [], snapshot: { fetchedAt: '2026-12-11T00:00:00Z' } })).toBe(true);
  });
});
