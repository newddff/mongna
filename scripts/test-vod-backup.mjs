import {Firestore,FieldValue} from '@google-cloud/firestore'
import {passwordBatch,vodLogin,countPasswords,USERS,LEGACY,BACKUP} from '../src/lib/server/vod-login.mjs'
import assert from 'node:assert/strict'
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8688'
const projectId='demo-backup',db=new Firestore({projectId}),ctx={db,removeField:()=>FieldValue.delete()}
const rows=Array.from({length:4},()=>({id:crypto.randomUUID(),password:crypto.randomUUID().slice(0,4)}))
const user=x=>db.collection(USERS).doc(x.id)
for(const x of rows)await user(x).set({password:x.password,points:1})
const run=op=>passwordBatch(ctx,op,2)
assert.equal((await run('move')).skipped,4)
assert.equal((await countPasswords(db)).exposed,4)
await run('backup');await run('backup')
const first=rows[0]
await user(first).update({password:crypto.randomUUID()})
await run('move');await run('move')
assert.equal((await run('move')).skipped,1)
assert.equal((await countPasswords(db)).exposed,1)
await user(first).update({password:first.password});await run('move')
await user(first).update({points:77})
await user(rows[3]).delete()
await run('restore');await run('restore')
assert(!(await user(rows[3]).get()).exists)
const u=(await user(first).get()).data();assert.equal(u.points,77);assert(!('password' in u))
await vodLogin(ctx,first,'local')
await run('clear');await run('clear')
assert.equal((await countPasswords(db)).backups,0)
for(const x of rows.slice(0,3))await vodLogin(ctx,x,'local')
console.log('backup/mismatch/resume/restore/points/delete/login PASS')
const base='http://127.0.0.1:8688'
const rule="rules_version = '2'; service cloud.firestore {match /databases/{database}/documents {match /mongna_users/{userId} {allow read,create,update: if true;} match /{document=**} {allow read,write: if false;}}}"
const rr=await fetch(base+'/emulator/v1/projects/'+projectId+':securityRules',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rule}]}})})
assert(rr.ok)
for(const c of [BACKUP])for(const method of ['GET','PATCH']){const r=await fetch(base+'/v1/projects/'+projectId+'/databases/(default)/documents/'+c+'/'+crypto.randomUUID(),{method,headers:{'Content-Type':'application/json'},body:method==='PATCH'?'{"fields":{}}':undefined});assert.equal(r.status,403)}
console.log('rules PASS');await db.terminate()
