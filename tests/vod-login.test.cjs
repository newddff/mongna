const test = require('node:test'), assert = require('node:assert/strict');
const DEL = Symbol('delete');
function fakes(users = {}) {
  const data = new Map(Object.entries(users).map(([k, v]) => ['mongna_users/' + k, v])), accounts = new Map();
  const snap = k => ({ id: k.split('/')[1], exists: data.has(k), data: () => structuredClone(data.get(k)) });
  const list = (n, f = () => true, max = Infinity) => ({ select: () => list(n,f,max), limit: m => list(n, f, m), get: async () => { const docs = [...data.keys()].filter(k => k.startsWith(n + '/') && f(data.get(k))).slice(0, max).map(snap); return { docs, empty: !docs.length }; } });
  const update = (k, v) => { const o = { ...data.get(k) }; for (const [a, b] of Object.entries(v)) b === DEL ? delete o[a] : o[a] = b; data.set(k, o); };
  const db = {
    collection: n => ({ ...list(n), doc: id => ({ k: n + '/' + id, get: async () => snap(n + '/' + id) }), where: (f, _, v) => list(n, d => d[f] === v), orderBy: f => list(n, d => d[f] !== undefined) }),
    runTransaction: async fn => { const w = []; const r = await fn({ get: async x => { assert(!w.length, '읽기는 쓰기보다 먼저'); return snap(x.k); }, set: (x, v) => w.push(() => data.set(x.k, v)), update: (x, v) => w.push(() => update(x.k, v)), delete: x => w.push(() => data.delete(x.k)) }); w.forEach(f => f()); return r; },
  };
  const miss = () => { throw Object.assign(new Error(), { code: 'auth/user-not-found' }); };
  const auth = {
    getUser: async u => accounts.get(u) || miss(), getUserByEmail: async e => [...accounts.values()].find(a => a.email === e) || miss(),
    createUser: async a => { if (a.password.length < 6) throw Object.assign(new Error(), { code: 'auth/invalid-password' }); accounts.set(a.uid, { ...a }); }, updateUser: async (u, v) => Object.assign(accounts.get(u), v), deleteUser: async u => accounts.delete(u),
  };
  return { data, accounts, ctx: { db, auth, removeField: () => DEL, now: 1000 } };
}
const old = (password, more = {}) => ({ nickname: '닉', id: 'x', password, stats: { total: 77, revived: 2 }, history: { '2026-11': { total: 5 } }, periodKey: '2026-12', ...more });
const load = () => import('../src/lib/server/vod-login.mjs');
const code = c => e => e.code === c;

test('옛 회원은 짧은 비밀번호도 그대로 쓰고 회원 문서는 바뀌지 않는다', async () => {
  const { vodLogin } = await load(), f = fakes({ Kim: old('1234') }), before = structuredClone(f.data.get('mongna_users/Kim'));
  assert.deepEqual(await vodLogin(f.ctx, { id: 'Kim', password: '1234' }, '1'), { ok: true }); assert.deepEqual(f.data.get('mongna_users/Kim'), before);
});
test('백업 없이는 이동하지 않고 복구해도 원문은 공개하지 않는다', async () => {
 const {passwordBatch,vodLogin}=await load(), f=fakes({a:old('1234')})
 const run=op=>passwordBatch(f.ctx,op)
 assert.equal((await run('move')).skipped,1)
 await run('backup')
 assert.equal((await run('move')).processed,1)
 await run('restore')
 assert.equal(f.data.get('mongna_users/a').password,undefined)
 await run('clear')
 await vodLogin(f.ctx,{id:'a',password:'1234'},'1')
})
test('10번 틀리면 잠기고 15분 뒤 풀린다', async () => {
  const { vodLogin } = await load(), f = fakes({ a: old('1234') });
  for (let i = 0; i < 10; i++) await assert.rejects(vodLogin(f.ctx, { id: 'a', password: 'nope' }, String(i)), code('wrong_password'));
  await assert.rejects(vodLogin(f.ctx, { id: 'a', password: '1234' }, 'z'), code('too_many'));
  await vodLogin({ ...f.ctx, now: 1000 + 16 * 60e3 }, { id: 'a', password: '1234' }, 'z');
});
test('잘못된 입력', async () => {
  const { vodLogin } = await load(), f = fakes({ a: old(1234), n: { authUid: 'u' } });
  for (const x of [null, {}, { id: 'a/b', password: 'x' }, { id: '..', password: 'x' }, { id: 'a', password: 1234 }]) await assert.rejects(vodLogin(f.ctx, x, '1'), code('bad_request'));
  await assert.rejects(vodLogin(f.ctx, { id: 'none', password: 'x' }, '1'), code('no_user')); await assert.rejects(vodLogin(f.ctx, { id: 'n', password: 'x' }, '1'), code('use_firebase'));
});
module.exports = { fakes, old };
