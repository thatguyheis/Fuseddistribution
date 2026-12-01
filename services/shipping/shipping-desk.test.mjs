import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {ShippingDesk,digest} from './shipping-desk.js';

function store() {
  const db=new DatabaseSync(':memory:');
  return {sql:{exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    return {toArray:()=>rows};
  }},transactionSync(fn) {
    db.exec('BEGIN');
    try {const result=fn(); db.exec('COMMIT');return result;}
    catch(error) {db.exec('ROLLBACK');throw error;}
  }};
}
test('sessions, named roles, revisions, safe retries, and immediate staff revocation',async()=>{
  const key=randomBytes(32).toString('base64url'), staffKey=randomBytes(32).toString('base64url');
  const env={SHIPPING_OWNER_HASH:await digest(key)};
  const desk=new ShippingDesk({storage:store()},env);
  const call=(path,method,session,data,extra={})=>desk.fetch(new Request('https://desk.test/shipping/api/'+path,{
    method,headers:{Cookie:session || '', 'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined
  }));
  const login=async key=>(await call('session','POST',null,{key})).headers.get('Set-Cookie')?.split(';')[0];
  const update=(session,revision,id,action,data)=>call('action','POST',session,{action,data},{'If-Match':String(revision),'Idempotency-Key':id});
  assert.equal((await call('state','GET')).status,401);
  const admin=await login(key),id=crypto.randomUUID(),inv={name:'Bench 1',role:'shipping',digest:await digest(staffKey)};
  let result=await update(admin,0,id,'access.create',inv);assert.equal(result.status,200);
  const created=await result.json();
  assert.deepEqual(await (await update(admin,0,id,'access.create',inv)).json(),created);
  assert.equal((await update(admin,0,id,'access.create',{...inv,name:'Other'})).status,409);
  assert.equal((await update(admin,0,crypto.randomUUID(),'access.create',inv)).status,409);
  const bench=await login(staffKey);
  const state=await (await call('state','GET',bench)).json();
  assert.equal(state.actor.name,'Bench 1');assert.deepEqual(state.staff,[]);assert.deepEqual(state.offers,[]);
  assert.equal((await update(bench,1,crypto.randomUUID(),'access.revoke',{id:created.id})).status,403);
  assert.equal((await update(admin,1,crypto.randomUUID(),'access.revoke',{id:created.id})).status,200);
  assert.equal((await call('state','GET',bench)).status,401);assert.equal(await login(staffKey),undefined);
  env.SHIPPING_OWNER_HASH=await digest(randomBytes(32).toString('base64url'));
  assert.equal((await call('state','GET',admin)).status,401);
});
