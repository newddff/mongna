import { getAdminFirestore } from '../../../../lib/server/admin-firestore';
import { vodLogin } from '../../../../lib/server/vod-login.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const send = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  if (process.env.VERCEL_ENV === 'preview' && !process.env.FIRESTORE_EMULATOR_HOST) return send({}, 403);
  const origin = request.headers.get('origin'), host = request.headers.get('host');
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) return send({ error: 'origin' }, 403);
  try {
    const raw = await request.text();
    if (raw.length > 2000) return send({ error: 'too_large' }, 413);
    const ip = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim();
    return send(await vodLogin({ db: getAdminFirestore() }, JSON.parse(raw), ip));
  } catch (error: any) {
    if (error?.status) return send({ error: error.code }, error.status);
    if (error instanceof SyntaxError) return send({ error: 'bad_request' }, 400);
    console.error('VOD 로그인 처리 실패', error?.code || error?.name);   // 입력값은 남기지 않는다
    return send({ error: 'server' }, 500);
  }
}
