import { getChatGPTUser } from '@/app/chatgpt-auth';
import { getStockFlowSession } from '@/lib/stockflow-session';
import { callOrderGateway } from '@/lib/order-gateway';
import { normalizeUsageBatch, usageBatchMaxBytes } from '@/lib/usage-types';

const headers = { 'cache-control': 'private, no-store' };
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== new URL(request.url).origin) return failure('Request denied', 403);
  const user = await getChatGPTUser();
  if (!user) return failure('Sign in required', 401);
  const session = await getStockFlowSession(user.email);
  if (!session || !session.roles?.length) return failure('Usage recording is restricted', 403);
  if (Number(request.headers.get('content-length')) > usageBatchMaxBytes) return failure('Request is too large', 413);
  const reader = request.body?.getReader();
  if (!reader) return failure('Invalid usage batch', 400);
  let text = '';
  let bytes = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let input: unknown;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > usageBatchMaxBytes) { await reader.cancel(); return failure('Request is too large', 413); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    input = JSON.parse(text);
  } catch { return failure('Invalid usage batch', 400); }
  finally { reader.releaseLock(); }
  const batch = normalizeUsageBatch(input);
  if (!batch) return failure('Invalid usage batch', 400);
  try {
    const result = await callOrderGateway(session.email, 'record_usage', batch);
    if (result && typeof result === 'object' && 'accepted' in result && result.accepted === 0) return failure('Too many usage events', 429);
  } catch { return failure('Not recorded', 503); }
  return new Response(null, { status: 204, headers });
}
