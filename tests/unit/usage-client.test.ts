import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushUsage, recordUsage, searchUsageDetail, sendFeedback, setUsageScreen, startUsage, stopUsage, useSearchUsage } from '../../lib/usage-client';
import { normalizeUsageBatch, type UsageEvent } from '../../lib/usage-types';

let original: ReturnType<typeof vi.fn>;
let beacon: ReturnType<typeof vi.fn>;
vi.mock('react', () => ({ useEffect: vi.fn(), useRef: vi.fn() }));

let cleanupSearch: (() => void) | undefined;
type Listener = () => void;
function listenerTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, listener: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: Listener) { listeners.get(type)?.delete(listener); },
    dispatchEvent(event: Event) { listeners.get(event.type)?.forEach(listener => listener()); return true; },
  };
}
const batches = () => original.mock.calls.filter(([url, init]) => url === '/api/usage' && init?.keepalive === true).map(([, init]) => JSON.parse(init.body));
const events = (kind: UsageEvent['kind']) => batches().flatMap(batch => batch.events as UsageEvent[]).filter(event => event.kind === kind);
function search(text: string, results: number | null) {
  cleanupSearch?.();
  cleanupSearch = undefined;
  useSearchUsage('orders', text, results);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(useRef).mockReturnValue({ current: new Set<string>() });
  vi.mocked(useEffect).mockImplementation(effect => { cleanupSearch = effect() || undefined; });
  original = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  beacon = vi.fn().mockReturnValue(true);
  vi.stubGlobal('window', {
    fetch: original,
    ...listenerTarget(),
    crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal('location', { href: 'https://app.test/', origin: 'https://app.test' });
  vi.stubGlobal('document', { visibilityState: 'visible', ...listenerTarget() });
  vi.stubGlobal('navigator', { sendBeacon: beacon });
  vi.stubGlobal('performance', { now: vi.fn().mockReturnValue(0) });
  startUsage('Orders');
});
afterEach(() => {
  cleanupSearch?.();
  cleanupSearch = undefined;
  stopUsage(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
describe('usage recorder', () => {
  it('sends feedback directly and returns true on 204', async () => {
    original.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await sendFeedback('Order Details!', '  please fix this  ')).toBe(true);
    expect(original).toHaveBeenCalledTimes(1);
    const [url, init] = original.mock.calls[0];
    expect(url).toBe('/api/usage');
    expect(init).toMatchObject({ method: 'POST', headers: { 'content-type': 'text/plain' } });
    const body = JSON.parse(init.body);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({ kind: 'feedback', screen: 'order-details-', detail: { note: 'please fix this' } });
  });
  it('returns false for non-204 feedback responses', async () => { original.mockResolvedValueOnce(new Response(null, { status: 503 })); expect(await sendFeedback('orders', 'check')).toBe(false); });
  it('returns false when feedback fetch rejects', async () => { original.mockRejectedValueOnce(new Error('offline')); expect(await sendFeedback('orders', 'check')).toBe(false); });
  it('returns false when not started', async () => { stopUsage(); expect(await sendFeedback('orders', 'check')).toBe(false); });
  it('returns false for a blank feedback note', async () => { expect(await sendFeedback('orders', '  ')).toBe(false); expect(original).not.toHaveBeenCalled(); });
  it('returns the identical response and leaves the body readable', async () => {
    const response = new Response('original'); original.mockResolvedValueOnce(response);
    expect(await window.fetch('/api/orders')).toBe(response);
    expect(await response.text()).toBe('original');
  });
  it('does not record GET 403', async () => {
    original.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await window.fetch('/api/orders'); flushUsage(); expect(events('error')).toHaveLength(0);
  });
  it('records POST 422, dropping query and sanitizing the path', async () => {
    original.mockResolvedValueOnce(new Response(null, { status: 422 }));
    await window.fetch('/api/orders/a.b?private=value', { method: 'POST' }); flushUsage();
    expect(events('error')).toEqual([expect.objectContaining({ screen: 'orders', detail: { status: 422, path: '/api/orders/a_b' } })]);
  });
  it('deduplicates GET 500 for five minutes', async () => {
    original.mockResolvedValue(new Response(null, { status: 500 }));
    await window.fetch('/api/orders'); await window.fetch('/api/orders'); flushUsage();
    expect(events('error')).toHaveLength(1);
    vi.advanceTimersByTime(300000);
    await window.fetch('/api/orders'); flushUsage(); expect(events('error')).toHaveLength(2);
  });
  it('records a 3.5 second response as slow and deduplicates it', async () => {
    vi.mocked(performance.now).mockReturnValueOnce(0).mockReturnValueOnce(3500).mockReturnValueOnce(4000).mockReturnValueOnce(7500);
    await window.fetch('/api/orders'); await window.fetch('/api/orders'); flushUsage();
    expect(events('slow')).toEqual([expect.objectContaining({ detail: { ms: 3500, path: '/api/orders' } })]);
  });
  it('rethrows AbortError without recording', async () => {
    const error = new DOMException('cancelled', 'AbortError'); original.mockRejectedValueOnce(error);
    await expect(window.fetch('/api/orders')).rejects.toBe(error); flushUsage(); expect(events('error')).toHaveLength(0);
  });
  it('rethrows network failures and records them', async () => {
    const error = new TypeError('offline'); original.mockRejectedValueOnce(error);
    await expect(window.fetch('/api/orders')).rejects.toBe(error); flushUsage();
    expect(events('error')[0].detail).toEqual({ status: 0, path: '/api/orders' });
  });
  it.each(['/assets/image.png', '/api/usage', '/api/usage/summary', 'https://external.test/api/orders'])('passes %s through untouched', async url => {
    const init = { method: 'POST', body: 'unchanged' }; const response = new Response(null, { status: 500 });
    original.mockResolvedValueOnce(response); expect(await window.fetch(url, init)).toBe(response);
    expect(original).toHaveBeenCalledWith(url, init); flushUsage();
    expect(events('error')).toHaveLength(0); expect(events('slow')).toHaveLength(0);
  });
  it('uses Request method and respects an init override', async () => {
    original.mockResolvedValue(new Response(null, { status: 422 }));
    await window.fetch(new Request(new URL('/api/orders', location.href), { method: 'POST' }));
    await window.fetch(new Request(new URL('/api/accounts', location.href), { method: 'POST' }), { method: 'GET' });
    flushUsage(); expect(events('error')).toHaveLength(1);
  });
  it('does not retry a synchronous pass-through failure', async () => {
    const error = new Error('original'); original.mockImplementationOnce(() => { throw error; });
    await expect(window.fetch('/asset')).rejects.toBe(error);
    expect(original).toHaveBeenCalledTimes(1);
  });
  it('sends a string beacon when hidden', () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(beacon).toHaveBeenCalledWith('/api/usage', expect.any(String));
    expect(normalizeUsageBatch(JSON.parse(beacon.mock.calls[0][1]))).not.toBeNull();
    expect(original).not.toHaveBeenCalled();
  });
  it('never throws or retries when beacon throws', () => {
    beacon.mockImplementation(() => { throw new Error('blocked'); });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
    flushUsage(); expect(original).not.toHaveBeenCalled();
  });
  it('ignores synchronous and asynchronous transport failures', () => {
    original.mockImplementationOnce(() => { throw new Error('blocked'); });
    expect(flushUsage).not.toThrow();
    recordUsage('feedback', 'orders', { note: 'check' }); original.mockRejectedValueOnce(new Error('offline'));
    expect(flushUsage).not.toThrow();
  });
  it('starts once, sanitizes screens, flushes ten events through the original fetch and stops cleanly', () => {
    const wrapper = window.fetch; startUsage('accounts'); expect(window.fetch).toBe(wrapper);
    setUsageScreen('Account Details!'); setUsageScreen('Account Details!');
    for (let n = 0; n < 8; n++) recordUsage('feedback', 'orders', { note: 'check' });
    expect(batches()).toHaveLength(1); expect(batches()[0].events).toHaveLength(10);
    expect(events('screen')[0].screen).toBe('account-details-');
    expect(original.mock.calls[0][1]).toMatchObject({ keepalive: true, headers: { 'content-type': 'text/plain' } });
    stopUsage(); expect(window.fetch).toBe(original);
    window.dispatchEvent(new Event('error')); vi.advanceTimersByTime(15000); expect(batches()).toHaveLength(1);
  });
  it('records client errors once within the dedupe window', () => {
    window.dispatchEvent(new Event('error')); window.dispatchEvent(new Event('unhandledrejection')); flushUsage();
    expect(events('error')).toEqual([expect.objectContaining({ detail: { status: 0, path: 'client' } })]);
  });
  it('records searches once after 1500 ms, retaining text only for zero results', () => {
    search(' missing ', 0); vi.advanceTimersByTime(1499); flushUsage(); expect(events('search')).toHaveLength(0);
    vi.advanceTimersByTime(1); flushUsage();
    expect(events('search')[0].detail).toEqual({ length: 7, results: 0, text: 'missing' });
    search('missing', 0); vi.advanceTimersByTime(2000);
    search('found', 3); vi.advanceTimersByTime(1500); flushUsage();
    expect(events('search')).toHaveLength(2); expect(events('search')[1].detail).toEqual({ length: 5, results: 3 });
    search('missing', 0); vi.advanceTimersByTime(1500); flushUsage(); expect(events('search')).toHaveLength(2);
  });
  it('cancels search timers on change and unmount, and skips short or loading searches', () => {
    search('old', 0); vi.advanceTimersByTime(1000); search('new', 1);
    vi.advanceTimersByTime(1000); flushUsage(); expect(events('search')).toHaveLength(0);
    search('x', 0); vi.advanceTimersByTime(2000); search('loading', null); vi.advanceTimersByTime(2000);
    search('unmounted', 0); cleanupSearch?.(); cleanupSearch = undefined; vi.advanceTimersByTime(2000);
    flushUsage(); expect(events('search')).toHaveLength(0);
  });
});

describe('searchUsageDetail', () => {
  it('includes trimmed text only for zero results', () => {
    expect(searchUsageDetail(' missing ', 0)).toEqual({ length: 7, results: 0, text: 'missing' });
    expect(searchUsageDetail(' found ', 3)).toEqual({ length: 5, results: 3 });
  });
  it('caps length, text and results', () => {
    const text = ` ${'x'.repeat(250)} `;
    expect(searchUsageDetail(text, 0)).toEqual({ length: 200, results: 0, text: 'x'.repeat(80) });
    expect(searchUsageDetail(text, 100001)).toEqual({ length: 200, results: 100000 });
  });
});
