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

const secret=()=>randomBytes(32).toString('base64url');
const password=secret();
const origin='https://fuseddistribution.com';
const cookies=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
const accountToken=jar=>jar.split('; ').find(pair=>pair.startsWith('__Secure-fused_account=')).split('=')[1];
async function fixture(){
  const key=secret(),env={SHIPPING_OWNER_HASH:await digest(key)},desk=new ShippingDesk({storage:store()},env);
  const call=(path,jar='',body,method=body?'POST':'GET',headers={})=>desk.fetch(new Request(origin+path,{
    method,headers:{Origin:origin,Cookie:jar,'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined
  }));
  const login=(op,data,jar)=>call('/login/api/'+op,jar,data);
  const owner=cookies(await call('/shipping/api/session','',{key}));
  async function change(jar,action,data,status=200){
    const response=await call('/shipping/api/action',jar,{action:'access.'+action,data},'POST',
      {'Idempotency-Key':crypto.randomUUID(),'If-Match':String(desk.revision())});
    const result=await response.json();
    assert.equal(response.status,status,action+' '+JSON.stringify(result));return result;
  }
  async function add(role,extra=[],name=role){
    const email=name+'@example.com',code=secret(),codeHash=await digest('setup:'+code);
    const {id}=await change(owner,'add',{name,role,extra,email,codeHash});
    const data={email,code,password};
    const response=await login('setup',data);
    assert.equal(response.status,200);
    return {jar:cookies(response),id,email,data};
  }
  return {change,desk,key,env,add,owner,login,call};
}
const all=['shipping','customer-service','promotions','social','streamers','traders'];
const expected={owner:all,admin:all,office:all.slice(0,4),service:['customer-service'],stakeholder:['promotions'],
  host:['streamers','shipping','social'],trader:['traders','shipping'],shipping:['shipping'],social:['social'],production:[],reviewer:[]};
const video=(desk,jar)=>desk.fetch(new Request('https://staff.internal/video',{headers:{Cookie:jar}}));
test('all eleven roles get exactly their assigned desks, including protected video sessions',async()=>{
  for(const [role,desks] of Object.entries(expected)){
    const {add,key,login,desk,call,change}=await fixture();
    const email=role+'@example.com';
    if(role==='owner')assert.equal((await login('owner',{email,key,password})).status,200);
    else await add(role);
    const response=await login('password',{email:email.toUpperCase(),password});
    assert.equal(response.status,200,role);
    const jar=cookies(response);
    const next=await response.json();
    assert.equal(next.role,role);
    assert.equal(next.home,'/'+(desks[0]||'coin-review')+'/');
    const account=await (await login('session',null,jar)).json();
    assert.equal(account.actor.role,role);
    assert.deepEqual(account.roles,[role]);
    const token=accountToken(jar);
    const leader=['admin','owner'].includes(role);
    const movie=await video(desk,'__Secure-fused_video='+token);
    assert.equal(movie.status,leader||['production','reviewer'].includes(role)?200:403,role);
    if(movie.ok)assert.deepEqual(await movie.json(),{leadership:leader,role:role==='production'?'worker':'reviewer'});
    for(const name of all){
      const cookie=name==='customer-service'?'customer_service':name==='streamers'?'streamer':name==='traders'?'trader':name;
      const result=await call('/'+name+'/api/state','__Secure-'+cookie+'_session='+token);
      assert.equal(result.status,desks.includes(name)?200:403,role+' -> '+name);
      if(result.ok){
        const body=await result.json();
        assert.equal(body.actor.role,role);
        if(!leader){
          assert.equal(body.staff?.length||0,0);assert.equal(body.signIns,undefined);
        }
        if(name==='promotions')assert.deepEqual(body.campaigns,[]);
      }
    }
    if(!leader)await change('__Secure-shipping_session='+token,'add',{},403);
    const out=await call('/login/api/session',jar,null,'DELETE');
    assert.equal(out.status,204);
    assert.equal((await video(desk,jar)).status,403);
    assert.equal((await (await login('session',null,jar)).json()).actor,null);
  }
});
test('owner setup needs the private key and preserves link sign-in. Rotation invalidates credentials',async()=>{
  const {env,owner,key,login,call,desk}=await fixture();
  const data={key,email:'lead@example.com',password};
  assert.equal((await login('owner',{...data,key:secret()})).status,401);
  assert.equal((await login('owner',{...data,password:'weak'})).status,400);
  assert.equal((await call('/login/api/owner','',data,'POST',{Origin:'https://elsewhere.example'})).status,403);
  assert.equal((await call('/login/api/owner','',data,'POST',{'Content-Type':'text/plain'})).status,415);
  const response=await login('owner',data),jar=cookies(response);
  assert.equal(response.status,200);
  assert.match(response.headers.getSetCookie().find(c=>c.startsWith('__Secure-fused_account=')),/Path=\/login\/; HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await call('/shipping/api/state',owner)).status,401);
  assert.equal((await call('/shipping/api/session','',{key})).status,204);
  assert.equal((await call('/shipping/api/state',jar)).status,200);
  env.SHIPPING_OWNER_HASH=await digest(secret());
  assert.equal((await call('/shipping/api/state',jar)).status,401);
  assert.equal((await login('password',data)).status,401);
  assert.equal(desk.one('SELECT count(*) AS n FROM campaigns').n,0);
});
test('one-time activation, role switching, admin controls, reset, expiration and immediate revocation',async()=>{
  const {desk,add,owner,call,change,login}=await fixture();
  const admin=await add('admin'), user=await add('office',['service','production']);
  const {id,email,data}=user;
  assert.equal((await login('setup',data)).status,401);
  const old=user.jar;
  assert.equal((await login('switch',{role:'admin'},old)).status,403);
  const switched=cookies(await login('switch',{role:'production'},old));
  assert.equal((await video(desk,switched)).status,200);
  assert.equal((await call('/shipping/api/state',old)).status,401);
  const payload={id,role:'admin',name:'Office',extra:[]};
  await change(admin.jar,'roles',payload,403);
  await change(admin.jar,'setup',{id:admin.id},403);
  await change(admin.jar,'add',{...payload,email,codeHash:await digest(secret())},403);
  await change(admin.jar,'roles',{id,name:'Test',role:'office',extra:['admin']},400);
  await change(owner,'roles',{id,name:'Test',role:'stakeholder',extra:['office']},400);
  await change(owner,'roles',{id,name:'Test',role:'owner'},400);
  await change(owner,'setup',{id,email:admin.email,codeHash:await digest(secret())},409);
  await change(admin.jar,'roles',{id,name:'Test',role:'service'});
  assert.equal((await video(desk,switched)).status,403);
  const code=secret(),reset={id,email,codeHash:await digest('setup:'+code)};
  await change(admin.jar,'setup',reset);
  assert.equal((await login('password',data)).status,401);
  desk.sql.exec('UPDATE staff_accounts SET expires=0 WHERE staffId=?',id);
  assert.equal((await login('setup',{...data,code})).status,401);
  const another=secret();
  await change(owner,'setup',{...reset,codeHash:await digest('setup:'+another)});
  assert.equal((await login('setup',{...data,code})).status,401);
  const fresh=cookies(await login('setup',{...data,code:another}));
  assert.equal((await call('/customer-service/api/state',fresh)).status,200);
  const updated=secret();
  const changed=cookies(await login('change',{current:password,password:updated},fresh));
  assert.equal((await call('/customer-service/api/state',fresh)).status,401);
  assert.equal((await login('password',data)).status,401);
  assert.equal((await call('/customer-service/api/state',changed)).status,200);
  const state=await (await call('/shipping/api/state',owner)).json();
  assert.ok(state.signIns.some(s=>s.method==='Switch role'));
  for(const secretValue of [password,updated,code,another,'passwordHash','codeHash','ownerBinding']){
    assert.ok(!JSON.stringify(state).includes(secretValue));
    assert.ok(!JSON.stringify(desk.sql.exec('SELECT * FROM requests').toArray()).includes(secretValue));
  }
  await change(owner,'revoke',{id});
  assert.equal((await call('/customer-service/api/state',changed)).status,401);
  assert.equal((await login('password',{email,password:updated})).status,401);
});
test('personal links remain usable, cannot assume additional roles and can be retired independently',async()=>{
  const {change,login,call,owner}=await fixture();
  const key=secret(),code=secret(),email='old@example.com';
  const {id}=await change(owner,'create',{name:'Original',role:'shipping',digest:await digest(key)});
  await change(owner,'setup',{id,email,codeHash:await digest('setup:'+code)});
  assert.equal((await login('setup',{code,email,password})).status,200);
  await change(owner,'roles',{id,name:'Original',role:'shipping',extra:['service']});
  const old=await call('/shipping/api/session','',{key});
  assert.equal(old.status,204);
  const legacy=cookies(old);
  assert.equal((await login('switch',{role:'service'},legacy)).status,403);
  assert.equal((await login('register-options',{password},legacy)).status,401);
  await change(owner,'retire',{id});
  assert.equal((await call('/shipping/api/state',legacy)).status,401);
  assert.equal((await call('/shipping/api/session','',{key})).status,403);
  assert.equal((await login('password',{email,password})).status,200);
});
test('setup attempts are limited and passkey challenges are single-use',async()=>{
  const {login}=await fixture();
  const {challenge}=await (await login('key-options',{})).json();
  const response={id:secret()};
  assert.equal((await login('key',{response,challenge})).status,401);
  assert.equal((await login('key',{response,challenge})).status,401);
  const data={email:'missing@example.com',code:secret(),password};
  for(let i=0;i<10;i++)assert.equal((await login('setup',data)).status,401);
  assert.equal((await login('setup',data)).status,429);
});
