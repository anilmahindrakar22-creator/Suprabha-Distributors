import { getChatGPTUser } from '@/app/chatgpt-auth';
import { getStockFlowSession } from '@/lib/stockflow-session';
import { hasAnyStockFlowRole } from '@/lib/user-types';
import { callOrderGateway, OrderGatewayError } from '@/lib/order-gateway';
import { report, parseOrderKpiReport, type OrderKpiInput } from '@/lib/order-kpi';

const headers = { 'cache-control': 'private, no-store' };
export async function GET() {
  try {
    const user = await getChatGPTUser();
    if (!user) return Response.json({ error: 'Sign in required' }, { status: 401, headers });
    const session = await getStockFlowSession(user.email);
    if (!session || !hasAnyStockFlowRole(session.roles, ['administrator', 'management', 'operations'])) {
      return Response.json({ error: 'KPI access required' }, { status: 403, headers });
    }
    const input = await callOrderGateway<OrderKpiInput>(session.email, 'get_order_kpi_report', {}, 15_000);
    return Response.json(parseOrderKpiReport(report(input)), { headers });
  } catch (error) {
    const timeout = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
    const status = timeout ? 503 : error instanceof OrderGatewayError ? error.status : 502;
    return Response.json({ error: 'KPIs could not be loaded.' }, { status, headers });
  }
}
