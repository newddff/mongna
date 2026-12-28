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
    backups: (await db.collection(BACKUP).count().get()).data().count,
    unusable: text.filter(d => typeof d.password !== 'string' || !d.password).length,
    moved: (await db.collection(LEGACY).get()).docs.length,
  };
}
export const BACKUP='mongna_vod_backup';
// 문서 이름 순서로 한 번만 훑는다. after에 앞 응답의 next를 넣으면 이어서 처리한다.
const validCursor = id => typeof id === 'string' && id.length > 0 && Buffer.byteLength(id) <= 1500 &&
  !id.includes('/') && id !== '.' && id !== '..' && !/^__[\s\S]*__$/.test(id);
export async function passwordBatch({db,removeField},action,after=null,limit=action==='clear'||action==='backup'?100:10){
  if(!['backup','move','restore','clear'].includes(action)||(after!==null&&!validCursor(after))) fail(400,'invalid');
  const fromUsers=action==='backup'||action==='move';
  let source=db.collection(fromUsers?USERS:BACKUP).orderBy('__name__').limit(limit);
  if(after!==null)source=source.startAfter(after);
  const docs=(await source.get()).docs;
  const run=({id})=>db.runTransaction(async tx=>{
    const user=db.collection(USERS).doc(id),copy=db.collection(BACKUP).doc(id),verifier=db.collection(LEGACY).doc(id);
    const b=(await tx.get(copy)).data();
    if(action==='clear'){
      if(!b)return 0;
      tx.delete(copy);return 1;
    }
    const u=(await tx.get(user)).data();
    if(!u)return -1;
    if(action==='restore'){
      if(u.authUid)return 0;                                          // Firebase 회원은 검증값을 쓰지 않는다
      if(!b||u.password!==undefined||typeof b.password!=='string'||!b.password)return -1;
      const v=(await tx.get(verifier)).data();
      if(v?.restored)return 0;
      if(v&&!v.migrated)return -1;
      const salt=randomBytes(16).toString('hex');
      tx.set(verifier,{salt,digest:(await digest(b.password,salt)).toString('hex'),restored:true});
      return 1;
    }
    if(u.password===undefined)return 0;
    if(typeof u.password!=='string'||!u.password||u.password.length>200||!validId(id))return -1;
    if(action==='backup'){
      if(b)return b.password===u.password?0:-1;
      tx.set(copy,{password:u.password});return 1;
    }
    if(!b||b.password!==u.password)return -1;
    if(!u.authUid){                                                   // Firebase 회원은 남은 비밀번호만 지운다
      if((await tx.get(verifier)).exists)return -1;
      const salt=randomBytes(16).toString('hex');
      tx.set(verifier,{salt,digest:(await digest(b.password,salt)).toString('hex'),migrated:true});
    }
    tx.update(user,{password:removeField()});return 1;
  });
  const todo=docs.filter(d=>!fromUsers||d.data().password!==undefined),done=[];
  for(let i=0;i<todo.length;i+=10){
    if(action==='move'||action==='restore')for(const d of todo.slice(i,i+10))done.push(await run(d));
    else done.push(...await Promise.all(todo.slice(i,i+10).map(run)));
  }
  const count=n=>done.filter(r=>r===n).length;
  return {processed:count(1),skipped:count(-1),unchanged:count(0),next:docs.length===limit?docs[docs.length-1].id:null};
}
