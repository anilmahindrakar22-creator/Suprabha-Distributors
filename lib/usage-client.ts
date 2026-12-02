import { useEffect, useRef } from 'react';
import type { UsageDevice, UsageEvent, UsageKind } from './usage-types';

let started = false;
let sessionId = '';
let device: UsageDevice = 'desktop';
let currentScreen = 'unknown';
let lastScreen = '';
let queue: UsageEvent[] = [];
let originalFetch: typeof fetch | undefined;
const lastSent = new Map<string, number>();
let interval: ReturnType<typeof setInterval> | undefined;
const sanitize = (screen: string) => screen.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40) || 'unknown';

function flush(beacon: boolean): void {
  try {
    if (!started || !queue.length) return;
    const events = queue.splice(0, 20);
    const body = JSON.stringify({ sessionId, device, events });
    if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/usage', body);
    else if (originalFetch) void originalFetch.call(window, '/api/usage', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
  } catch { /* Analytics is best effort. */ }
}

export function recordUsage(kind: UsageKind, screen: string, detail: UsageEvent['detail']): void {
  try {
    if (!started) return;
    if (kind === 'error' || kind === 'slow') {
      const key = `${kind}|${detail.path}|${detail.status ?? ''}`;
      const now = Date.now();
      const previous = lastSent.get(key);
      if (previous !== undefined && now - previous < 300000) return;
      lastSent.set(key, now);
    }
    queue.push({ kind, screen: sanitize(screen), at: new Date().toISOString(), detail });
    if (queue.length > 100) queue.shift();
    if (queue.length >= 10) flush(false);
  } catch { /* Analytics is best effort. */ }
}
export async function sendFeedback(screen: string, note: string): Promise<boolean> {
  try {
    if (!started || !note.trim()) return false;
    const body = JSON.stringify({ sessionId, device, events: [{ kind: 'feedback', screen: sanitize(screen), at: new Date().toISOString(), detail: { note: note.trim().slice(0, 500) } }] });
    const response = await (originalFetch ?? fetch).call(window, '/api/usage', { method: 'POST', headers: { 'content-type': 'text/plain' }, body });
    return response.status === 204;
  } catch { return false; }
}
const clientError = () => { try { recordUsage('error', currentScreen, { status: 0, path: 'client' }); } catch {} };
const visibility = () => { try { if (document.visibilityState === 'hidden') flush(true); } catch {} };

export function startUsage(initialScreen: string): void {
  try {
    if (started || typeof window === 'undefined') return;
    originalFetch = window.fetch;
    sessionId = window.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.floor(Math.random() * 16);
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    });
    device = window.matchMedia?.('(max-width: 767px)').matches ? 'phone' : 'desktop';
    currentScreen = sanitize(initialScreen);
    started = true;
    recordUsage('session', currentScreen, {});
    const savedFetch = originalFetch;
    window.fetch = async (input, init) => {
      let path = '';
      let method = '';
      let began = 0;
      let tracked = false;
      try {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.origin === location.origin && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/usage')) {
          method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
          path = url.pathname.replace(/[^A-Za-z0-9/_-]/g, '_').slice(0, 80);
          began = performance.now();
          tracked = true;
        }
      } catch {}
      if (!tracked) return savedFetch.call(window, input, init);
      let response: Response;
      try { response = await savedFetch.call(window, input, init); }
      catch (error) {
        try { if ((error as { name?: string } | null)?.name !== 'AbortError') recordUsage('error', currentScreen, { status: 0, path }); } catch {}
        throw error;
      }
      try {
        const ms = performance.now() - began;
        if (response.status >= 500 || (response.status >= 400 && method !== 'GET' && method !== 'HEAD')) recordUsage('error', currentScreen, { status: response.status, path });
        if (ms >= 3000) recordUsage('slow', currentScreen, { ms: Math.min(Math.round(ms), 600000), path });
      } catch {}
      return response;
    };
    window.addEventListener('error', clientError);
    window.addEventListener('unhandledrejection', clientError);
    document.addEventListener('visibilitychange', visibility);
    interval = setInterval(() => { try { flush(false); } catch {} }, 15000);
  } catch { /* Analytics is best effort. */ }
}
export function stopUsage(): void {
  try {
    if (typeof window !== 'undefined') {
      if (originalFetch) window.fetch = originalFetch;
      window.removeEventListener('error', clientError);
      window.removeEventListener('unhandledrejection', clientError);
      document.removeEventListener('visibilitychange', visibility);
    }
    clearInterval(interval);
    interval = undefined;
    started = false;
    sessionId = '';
    device = 'desktop';
    currentScreen = 'unknown';
    lastScreen = '';
    queue = [];
    originalFetch = undefined;
    lastSent.clear();
  } catch {}
}
export function setUsageScreen(screen: string): void {
  try {
    currentScreen = sanitize(screen);
    if (currentScreen !== lastScreen) {
      lastScreen = currentScreen;
      recordUsage('screen', currentScreen, {});
    }
  } catch {}
}
export function flushUsage(): void { try { flush(false); } catch {} }

export function searchUsageDetail(text: string, results: number) {
  const trimmed = text.trim();
  return { length: Math.min(trimmed.length, 200), results: Math.min(results, 100000), ...(results === 0 ? { text: trimmed.slice(0, 80) } : {}) };
}

export function useSearchUsage(screen: string, text: string, results: number | null): void {
  const recorded = useRef(new Set<string>());
  useEffect(() => {
    try {
      const trimmed = text.trim();
      if (trimmed.length < 2 || results === null || recorded.current.has(trimmed)) return;
      const timer = setTimeout(() => {
        try {
          recorded.current.add(trimmed);
          recordUsage('search', screen, searchUsageDetail(trimmed, results));
        } catch {}
      }, 1500);
      return () => { try { clearTimeout(timer); } catch {} };
    } catch {}
  }, [screen, text, results]);
}
