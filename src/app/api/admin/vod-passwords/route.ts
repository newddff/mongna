import { FieldValue } from 'firebase-admin/firestore';
import { getAdminFirestore } from '../../../../lib/server/admin-firestore';
import { isAdminSession } from '../../../../lib/server/admin-session';
import { countPasswords, movePasswords } from '../../../../lib/server/vod-login.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const send = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

// 개수만 알려준다. 아이디와 비밀번호는 응답에 넣지 않는다.
export async function GET(request: Request) {
  if (process.env.VERCEL_ENV !== 'production' || process.env.VOD_MOVE_ENABLED !== '1') return send({}, 403);
  if (!isAdminSession(request)) return send({}, 401);
  try { return send(await countPasswords(getAdminFirestore())); }
  catch (error: any) { console.error('비밀번호 점검 실패', error?.code || error?.name); return send({}, 500); }
}
export async function POST(request: Request) {
  if (process.env.VERCEL_ENV !== 'production' || process.env.VOD_MOVE_ENABLED !== '1') return send({}, 403);
  if (!isAdminSession(request)) return send({}, 401);
  const origin = request.headers.get('origin'), host = request.headers.get('host');
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) return send({}, 403);
  try {
    if ((await request.json())?.confirm !== '옮기기') return send({}, 400);
    return send(await movePasswords({ db: getAdminFirestore(), removeField: () => FieldValue.delete() }));
  } catch (error: any) { console.error('비밀번호 이동 실패', error?.code || error?.name); return send({}, 500); }
}
