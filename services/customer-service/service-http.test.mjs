import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {ShippingDesk,digest} from '../shipping/shipping-desk.js';

const shipping='/shipping/api/', service='/customer-service/api/';
const newKey=()=>randomBytes(32).toString('base64url');

async function fixture() {
  const db=new DatabaseSync(':memory:');
  const storage={
    sql:{exec(query,...args) {
      const rows=db.prepare(query).all(...args);
      return {toArray:()=>rows};
    }},
    transactionSync(fn) {
      db.exec('BEGIN');
      try {const value=fn();db.exec('COMMIT');return value;}
      catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
  const ownerKey=newKey(),desk=new ShippingDesk({storage},{SHIPPING_OWNER_HASH:await digest(ownerKey)});
  function call(path,method='GET',cookie='',body,headers={}) {
    return desk.fetch(new Request('https://desk.test'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined}));
  }
  async function login(key,base) {
    const res=await call(base+'session','POST','',{key});
    assert.equal(res.status,204);
    const cookies=res.headers.getSetCookie();
    const [shippingCookie,serviceCookie]=cookies.map(c=>c.split(';')[0]);
    assert.match(cookies[0],/^__Secure-shipping_session=.*Path=\/shipping\//);
    assert.match(cookies[1],/^__Secure-customer_service_session=.*Path=\/customer-service\//);
    return {shippingCookie,serviceCookie};
  }
  let revision=0;
  async function change(base,cookie,action,data,status=200) {
    const res=await call(base+'action','POST',cookie,{action,data},{'If-Match':String(revision),'Idempotency-Key':crypto.randomUUID()});
    const result=await res.json();assert.equal(res.status,status,JSON.stringify(result));
    if(res.ok) revision=result.revision;
    return result;
  }
  const owner=await login(ownerKey,shipping);
  async function staff(role) {
    const key=newKey();
    await change(shipping,owner.shippingCookie,'access.create',{name:'Test '+role,role,digest:await digest(key)});
    return {key,...await login(key,role==='service'?service:shipping)};
  }
  return {call,change,owner,staff};
}

test('separate desk cookies and API namespaces preserve private service records',async()=>{
  const {call,change,owner,staff}=await fixture(),rep=await staff('service');
  assert.equal((await call(service+'state','GET',owner.shippingCookie)).status,401);
  assert.equal((await call(shipping+'state','GET',owner.serviceCookie)).status,401);
  const bridge=await call(shipping+'open-service','POST',owner.shippingCookie);
  assert.equal(bridge.status,204);
  assert.equal(bridge.headers.getSetCookie()[0].split(';')[0],owner.serviceCookie);

  const line={ref:'Pilot invoice',lineRef:'1',description:'Test lot',qty:1,settlement:'paid',channel:'auction'};
  const order=await change(shipping,owner.shippingCookie,'order.save',line);
  const intake={channel:'phone',direction:'inbound',subject:'Restricted ticket subject',note:'Restricted call notes',contact:'private@example.invalid',orderId:order.id};
  await change(shipping,owner.shippingCookie,'service.create',intake,403);
  await change(service,owner.serviceCookie,'order.save',line,403);
  await change(shipping,rep.shippingCookie,'case.open',{},403);
  const ticket=await change(service,rep.serviceCookie,'service.create',intake);
  let ship=await (await call(shipping+'state','GET',owner.shippingCookie)).json();
  assert.equal(ship.cases.length,0);
  await change(service,rep.serviceCookie,'service.escalate',{id:ticket.id,summary:'Check condition before dispatch.'});
  ship=await (await call(shipping+'state','GET',owner.shippingCookie)).json();
  assert.equal(ship.cases.length,1);assert.equal(ship.cases[0].detail,'Case 1001: Check condition before dispatch.');
  assert.ok(!Object.hasOwn(ship,'serviceTickets'));assert.ok(!Object.hasOwn(ship,'serviceNotes'));
  for(const privateValue of [ticket.id,intake.subject,intake.note,intake.contact]) assert.ok(!JSON.stringify(ship).includes(privateValue));
  assert.ok(!ship.activity.some(item=>item.action.startsWith('service.')));
  const support=await (await call(service+'state','GET',rep.serviceCookie)).json();
  assert.equal(support.serviceTickets[0].contact,intake.contact);assert.equal(support.serviceNotes[0].body,intake.note);
});

test('Trader sees shipping references and can request only nonblocking lot clarification',async()=>{
  const {call,change,owner,staff}=await fixture(),trader=await staff('trader');
  assert.equal((await call(service+'session','POST','',{key:trader.key})).status,403);
  assert.equal((await call(shipping+'open-service','POST',trader.shippingCookie)).status,403);
  const renamedCookie=trader.shippingCookie.replace('__Secure-shipping_session','__Secure-customer_service_session');
  assert.equal((await call(service+'state','GET',renamedCookie)).status,403);

  const order=await change(shipping,owner.shippingCookie,'order.save',{ref:'Sale order',buyerRef:'buyer-private',lineRef:'1',description:'Test lot',qty:1,settlement:'paid',channel:'auction'});
  const fields={orderId:order.id,owner:'Warehouse',detail:'Clarify lot label',nextAction:'Inspect coin',due:'2026-12-08T00:00:00Z',blocking:false};
  await change(shipping,owner.shippingCookie,'case.open',{...fields,kind:'packing',detail:'Back office only'});
  await change(shipping,trader.shippingCookie,'case.open',{...fields,kind:'packing'},403);
  await change(shipping,trader.shippingCookie,'case.open',{...fields,kind:'clarification',blocking:true},403);
  const clarification=await change(shipping,trader.shippingCookie,'case.open',{...fields,kind:'clarification'});
  await change(shipping,trader.shippingCookie,'case.resolve',{id:clarification.id,resolution:'Checked'},403);
  const result=await (await call(shipping+'state','GET',trader.shippingCookie)).json();
  assert.deepEqual(result.cases.map(c=>c.id),[clarification.id]);
  const row=result.orders[0];
  // Traders see buyer references (approved 2026-12-02) but never carrier or tracking details.
  for(const field of ['carrier','tracking'])assert.ok(!Object.hasOwn(row,field));
  assert.ok(Object.hasOwn(row,'buyerRef'));
  for(const field of ['activity','trackingEvents','inventory','photos','staff'])assert.deepEqual(result[field],[]);
  assert.equal(result.lines[0].description,'Test lot');
});
