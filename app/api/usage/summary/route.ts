import { getChatGPTUser } from '@/app/chatgpt-auth';
import { getStockFlowSession } from '@/lib/stockflow-session';
import { hasAnyStockFlowRole } from '@/lib/user-types';
import { callOrderGateway, OrderGatewayError } from '@/lib/order-gateway';
import { normalizeUsageSummary } from '@/lib/usage-summary-types';

const headers = { 'cache-control': 'private, no-store' };
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });
export async function GET(request: Request) {
  try {
    const user = await getChatGPTUser();
    if (!user) throw new OrderGatewayError('Sign in required', 401);
    const session = await getStockFlowSession(user.email);
    if (!session || !hasAnyStockFlowRole(session.roles, ['administrator', 'management'])) throw new OrderGatewayError('Usage view is restricted', 403);
    if (new URL(request.url).searchParams.size) return failure('Invalid usage request', 400);
    const body = await callOrderGateway(session.email, 'get_usage_summary', {});
    try { return Response.json(normalizeUsageSummary(body), { headers }); }
    catch { return failure('Usage view is temporarily unavailable', 502); }
  } catch (error) {
    return error instanceof OrderGatewayError ? failure(error.message, error.status)
      : failure('Usage view is temporarily unavailable', 502);
  }
}
