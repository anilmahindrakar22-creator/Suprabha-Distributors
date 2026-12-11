import { getChatGPTUser } from '@/app/chatgpt-auth';
import { getStockFlowSession } from '@/lib/stockflow-session';
import { hasAnyStockFlowRole } from '@/lib/user-types';
import { callOrderGateway, OrderGatewayError } from '@/lib/order-gateway';
import { instrumentWatchRoles, parseInstrumentSignals, parseInstrumentWindows } from '@/lib/instrument-watch';
import { buildWeek, parseWeekActions, parseWeekVisits, weekSources, type WeekSource } from '@/lib/this-week';

// One request for the phone; the server merges the sources. Each source's database gateway stays the authority on
// who may read what, so this route only skips a source the role could never read.
const headers = { 'cache-control': 'private, no-store' };
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });
const visitRoles = ['administrator', 'management', 'sales'] as const;
const actionRoles = ['administrator', 'management', 'sales', 'operations'] as const;

export async function GET() {
  try {
    const user = await getChatGPTUser();
    if (!user) return failure('Sign in required', 401);
    const session = await getStockFlowSession(user.email);
    if (!session || !hasAnyStockFlowRole(session.roles, ['administrator', 'management', 'sales', 'operations'])) return failure('Account access required', 403);
    const email = session.email;
    const plan: Array<[WeekSource, Promise<unknown>]> = [];
    if (hasAnyStockFlowRole(session.roles, [...visitRoles])) plan.push(['visits', callOrderGateway(email, 'get_week_visits', {}).then(parseWeekVisits)]);
    if (hasAnyStockFlowRole(session.roles, [...actionRoles])) plan.push(['actions', callOrderGateway(email, 'get_my_actions', { page: 1 }).then(parseWeekActions)]);
    if (hasAnyStockFlowRole(session.roles, [...instrumentWatchRoles])) {
      plan.push(['upgrades', callOrderGateway(email, 'instrument_windows', { page: 1 }).then(parseInstrumentWindows)]);
      plan.push(['signals', callOrderGateway(email, 'instrument_signals', { page: 1 }).then(parseInstrumentSignals)]);
    }
    const settled = await Promise.allSettled(plan.map(([, call]) => call));
    const values: Partial<Record<WeekSource, unknown>> = {}; const partial: WeekSource[] = [];
    settled.forEach((result, index) => { const name = plan[index][0]; if (result.status === 'fulfilled') values[name] = result.value; else partial.push(name); });
    if (partial.length === plan.length) return failure('This week is temporarily unavailable', 502);
    const visits = values.visits as ReturnType<typeof parseWeekVisits> | undefined;
    const today = visits?.today ?? new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    const week = buildWeek({
      today, visits: visits?.rows, actions: values.actions as never, windows: (values.upgrades as ReturnType<typeof parseInstrumentWindows> | undefined)?.rows,
      signals: (values.signals as ReturnType<typeof parseInstrumentSignals> | undefined)?.rows,
    });
    const signalsTotal = (values.signals as ReturnType<typeof parseInstrumentSignals> | undefined)?.total ?? 0;
    return Response.json({ today, ...week, partial: weekSources.filter(name => partial.includes(name)), signalsTotal }, { headers });
  } catch (error) {
    return error instanceof OrderGatewayError ? failure(error.message, error.status) : failure('This week is temporarily unavailable', 502);
  }
}
