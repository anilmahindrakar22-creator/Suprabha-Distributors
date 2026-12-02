import React, { type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0 }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual,
    useState: (initial: unknown) => {
      const index = hooks.stateIndex++;
      if (!(index in hooks.states)) hooks.states[index] = initial;
      return [hooks.states[index], (value: unknown) => { hooks.states[index] = value; }];
    },
    useRef: (initial: unknown) => {
      const index = hooks.refIndex++;
      return hooks.refs[index] ?? (hooks.refs[index] = { current: initial });
    },
  };
});
import { UsageView } from '../../components/usage-view';

const at = '2026-12-14T08:35:00Z';
const fixture = {
  days: 14,
  screens: [{ role: 'management', screen: 'accounts', opens: 3, people: 1 }],
  people: [{ email: 'manager@example.test', sessions: 2, screenOpens: 3, topScreens: ['accounts', 'orders'], lastSeenAt: at }],
  devices: { phone: 1, desktop: 2 },
  failedSearches: [{ screen: 'orders', text: 'missing item', count: 1 }],
  errors: [{ path: '/api/orders', status: 0, count: 2, lastAt: at }],
  slow: [{ path: '/api/accounts', count: 1, medianMs: 4000, maxMs: 5100 }],
  feedback: [{ email: 'manager@example.test', screen: 'accounts', note: 'Please check this.', at }],
  generatedAt: at,
};
function view() {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  return UsageView() as ReactElement<{ onToggle: (event: { currentTarget: { open: boolean } }) => void }>;
}
async function open() {
  view().props.onToggle({ currentTarget: { open: true } });
  await vi.waitFor(() => expect(hooks.states[1]).toBe(false));
  return renderToStaticMarkup(view());
}
beforeEach(() => {
  hooks.states = [];
  hooks.refs = [];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => fixture }));
});
afterEach(() => vi.unstubAllGlobals());

describe('UsageView', () => {
  it('fetches only when first opened and does not refetch when reopened', async () => {
    expect(renderToStaticMarkup(view())).toContain('Usage, last 14 days');
    expect(fetch).not.toHaveBeenCalled();
    const html = await open();
    view().props.onToggle({ currentTarget: { open: false } });
    await open();
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/usage/summary', { cache: 'no-store' });
    expect(html).toContain('Sessions: 1 on phone, 2 on desktop');
  });
  it('renders tables, local names, IST times, search failures and feedback', async () => {
    const html = await open();
    for (const heading of ['Screens by role', 'People', 'Searches that found nothing', 'Errors', 'Slow screens', 'Feedback']) expect(html).toContain(heading);
    expect(html.match(/<table /g)).toHaveLength(4);
    expect(html).toContain('min-w-[420px]');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('>manager</td>');
    expect(html).not.toContain('manager@example.test');
    expect(html).toContain('accounts, orders');
    expect(html).toContain('14 Dec, 14:05');
    expect(html).toContain('Network/script');
    expect(html).toContain('4.0 s');
    expect(html).toContain('5.1 s');
    expect(html).toContain('Please check this.');
  });
  it('shows None yet for each empty list', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ ...fixture, screens: [], people: [], failedSearches: [], errors: [], slow: [], feedback: [] }) } as Response);
    expect((await open()).match(/None yet\./g)).toHaveLength(6);
  });
  it('shows loading and a retry after a failure', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    view().props.onToggle({ currentTarget: { open: true } });
    expect(renderToStaticMarkup(view())).toContain('Loading usage…');
    await vi.waitFor(() => expect(hooks.states[1]).toBe(false));
    expect(renderToStaticMarkup(view())).toContain('Usage is unavailable.');
    expect(renderToStaticMarkup(view())).toContain('>Retry</button>');
  });
});
