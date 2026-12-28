// 몽다살(VOD) 회원 로그인. 옛 회원의 비밀번호 비교만 브라우저 대신 서버에서 한다. 회원이 새로 할 일은 없다.
// 비밀번호와 아이디는 로그에 남기지 않는다.
import { promisify } from 'node:util';
import { scrypt, randomBytes, createHash, timingSafeEqual } from 'node:crypto';

const derive = promisify(scrypt);
async function digest(password, salt) {
  return derive(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 67108864 });
}
export const USERS = 'mongna_users';
export const LEGACY = 'mongna_vod_legacy';        // 서버만 읽는다. 규칙의 기본 차단에 들어간다.
export const LIMITS = 'mongna_vod_login_limits';  // 서버만 읽는다.
const MAX_FAILS = 10, WINDOW_MS = 15 * 60 * 1000;

const sha = value => createHash('sha256').update(String(value)).digest('hex');
const same = (a, b) => typeof a === 'string' && timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 100 && !/[\/\x00-\x1f]/.test(id) && !/^\.{1,2}$|^__.*__$/.test(id);
async function checkLimit(db, key, now) {
  const row = (await db.collection(LIMITS).doc(key).get()).data();
  if (row && row.until > now && row.fails >= MAX_FAILS) fail(429, 'too_many');
}
async function addFail(db, key, now) {
  const ref = db.collection(LIMITS).doc(key);
  await db.runTransaction(async tx => {
    const row = (await tx.get(ref)).data(), active = row && row.until > now;
    tx.set(ref, { fails: active ? row.fails + 1 : 1, until: active ? row.until : now + WINDOW_MS });
  });
}

export async function vodLogin({ db, now = Date.now() }, input, ip) {
  const { id, password } = input || {};
  if (!validId(id) || typeof password !== 'string' || !password || password.length > 200) fail(400, 'bad_request');
  const user = (await db.collection(USERS).doc(id).get()).data();
  if (!user) fail(404, 'no_user');
  if (user.authUid) fail(409, 'use_firebase');                         // 새 회원은 지금처럼 Firebase로 로그인한다
  const keys = [`id-${sha(id)}`, `ip-${sha(ip || 'unknown')}`];
  for (const key of keys) await checkLimit(db, key, now);
  const kept = (await db.collection(LEGACY).doc(id).get()).data();
  const ok = kept?.digest ? timingSafeEqual(Buffer.from(kept.digest, 'hex'), await digest(password, kept.salt))
    : same(kept ? kept.password : user.password, password);
  if (!ok) {
    for (const key of keys) await addFail(db, key, now);
    fail(401, 'wrong_password');
  }
  return { ok: true };
}

// 공개 문서에 남은 비밀번호를 서버 전용 문서로 옮긴다. 값은 돌려주지 않고 개수만 센다.
export async function countPasswords(db) {
  const docs = (await db.collection(USERS).orderBy('password').get()).docs;
  const text = docs.map(d => d.data()).filter(d => !d.authUid);
  return {
    exposed: docs.length,
    unusable: text.filter(d => typeof d.password !== 'string' || !d.password).length,
    moved: (await db.collection(LEGACY).get()).docs.length,
  };
}
export async function movePasswords({ db, removeField }, limit = 10) {
  const docs = (await db.collection(USERS).orderBy('password').limit(limit).get()).docs;
  for (const { id } of docs) {
    const ref = db.collection(USERS).doc(id), legacyRef = db.collection(LEGACY).doc(id);
    await db.runTransaction(async tx => {
      const user = (await tx.get(ref)).data(), kept = (await tx.get(legacyRef)).data();
      if (!user || user.password === undefined) return;
      if (!user.authUid && !kept && typeof user.password === 'string') {
        const salt = randomBytes(16).toString('hex');
        tx.set(legacyRef, { salt, digest: (await digest(user.password, salt)).toString('hex') });
      }
      tx.update(ref, { password: removeField() });
    });
  }
  return { moved: docs.length };
}
