import { describe, expect, it } from 'vitest';
import { normalizeUsageBatch } from '../../lib/usage-types';
const event = (kind = 'screen', detail: unknown = {}, screen = 'orders') => ({ kind, detail, screen, at: '2026-12-14T06:30:00Z' });
const batch = (events: unknown[] = [event()]) => ({ sessionId: '00000000-0000-0000-0000-000000000001', device: 'phone', events });
describe('usage batch normalizer', () => {
  it.each([
    event('session'), event(), event('search', { length: 3, results: 0, text: 'lab' }),
    event('search', { length: 3, results: 1 }), event('error', { status: 500, path: '/api/orders' }),
    event('slow', { ms: 3000, path: '/api/orders' }), event('feedback', { note: ' Helpful ' }),
  ])('accepts $kind', e => { const input = batch([e]); const result = normalizeUsageBatch(input); expect(result).toEqual(input); expect(result).not.toBe(input); expect(result?.events[0].detail).not.toBe(e.detail); });
  it.each([
    batch([event('unknown')]), batch([event('screen', {}, 'Orders')]), batch(Array.from({ length: 21 }, () => event())),
    { ...batch(), extra: 1 }, batch([event('search', { length: 3, results: 1, text: 'lab' })]),
    batch([event('search', { length: 3, results: 0 })]), batch([event('error', { status: 400, path: '/api/x?q=1' })]),
    batch([event('screen', { amountPaise: 1 })]), batch([event('feedback', { note: 'x'.repeat(501) })]),
    null, {}, batch([]), { ...batch(), sessionId: 'bad' }, { ...batch(), device: 'tablet' },
    batch([event('slow', { ms: 2999, path: '/api/x' })]), batch([event('search', { length: 1.5, results: 0, text: 'x' })]),
    batch([event('feedback', { note: '   ' })]), batch([event('feedback', { note: '😀'.repeat(500) })]),
    batch([{ ...event(), at: 'bad' }]), batch([{ ...event(), extra: 1 }]),
  ])('rejects invalid input %#', input => expect(normalizeUsageBatch(input)).toBeNull());
});
