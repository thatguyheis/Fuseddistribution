import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {ShippingDesk,digest} from './shipping-desk.js';
import {HighlightRequests} from '../coin-review/highlights.js';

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

test('sessions last 30 days, renew on use, and a reissued link replaces the old one',async()=>{
  const key=randomBytes(32).toString('base64url'), oldKey=randomBytes(32).toString('base64url'), newKey=randomBytes(32).toString('base64url');
  const env={SHIPPING_OWNER_HASH:await digest(key)};
  const desk=new ShippingDesk({storage:store()},env);
  const call=(path,method,session,data,extra={})=>desk.fetch(new Request('https://desk.test/shipping/api/'+path,{
    method,headers:{Cookie:session || '', 'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined
  }));
  const login=async key=>(await call('session','POST',null,{key})).headers.get('Set-Cookie')?.split(';')[0];
  const update=(session,revision,action,data)=>call('action','POST',session,{action,data},{'If-Match':String(revision),'Idempotency-Key':crypto.randomUUID()});
  const loginResponse=await call('session','POST',null,{key});
  assert.match(loginResponse.headers.get('Set-Cookie'),/Max-Age=2592000/);
  const admin=loginResponse.headers.get('Set-Cookie').split(';')[0];
  // A fresh session is not rewritten on every request.
  assert.equal((await call('state','GET',admin)).headers.get('Set-Cookie'),null);
  // Two days later the next visit pushes the expiry out again.
  const realNow=Date.now;
  try {
    Date.now=()=>realNow()+2*86400000;
    const renewed=await call('state','GET',admin);
    assert.equal(renewed.status,200);
    assert.match(renewed.headers.get('Set-Cookie'),/Max-Age=2592000/);
    Date.now=()=>realNow()+31*86400000;
    assert.equal((await call('state','GET',admin)).status,200);
    Date.now=()=>realNow()+70*86400000;
    assert.equal((await call('state','GET',admin)).status,401);
  } finally {Date.now=realNow;}
  const owner=await login(key);
  const created=await (await update(owner,0,'access.create',{name:'Bench 2',role:'shipping',digest:await digest(oldKey)})).json();
  const bench=await login(oldKey);
  assert.equal((await update(bench,created.revision,'access.reissue',{id:created.id,digest:await digest(newKey)})).status,403);
  const reissued=await update(owner,created.revision,'access.reissue',{id:created.id,digest:await digest(newKey)});
  assert.equal(reissued.status,200);
  assert.equal((await call('state','GET',bench)).status,401);
  assert.equal(await login(oldKey),undefined);
  const fresh=await login(newKey);
  assert.equal((await (await call('state','GET',fresh)).json()).actor.name,'Bench 2');
  // Customer service renews both cookies, each on its own path.
  const serviceKey=randomBytes(32).toString('base64url');
  const rev=(await (await call('state','GET',owner)).json()).revision;
  assert.equal((await update(owner,rev,'access.create',{name:'Desk 3',role:'service',digest:await digest(serviceKey)})).status,200);
  const serviceLogin=await desk.fetch(new Request('https://desk.test/customer-service/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:serviceKey})}));
  const serviceCookie=serviceLogin.headers.getSetCookie().find(c=>c.startsWith('__Secure-customer_service_session=')).split(';')[0];
  try {
    Date.now=()=>realNow()+3*86400000;
    const renewed=await desk.fetch(new Request('https://desk.test/customer-service/api/state',{headers:{Cookie:serviceCookie}}));
    assert.equal(renewed.status,200);
    const cookies=renewed.headers.getSetCookie();
    assert.ok(cookies.some(c=>/^__Secure-shipping_session=.*Path=\/shipping\/.*Max-Age=2592000/.test(c)));
    assert.ok(cookies.some(c=>/^__Secure-customer_service_session=.*Path=\/customer-service\/.*Max-Age=2592000/.test(c)));
  } finally {Date.now=realNow;}
});

test('the trader dashboard has its own cookie, API and actions; owner and traders only',async()=>{
  const ownerKey=randomBytes(32).toString('base64url'), traderKey=randomBytes(32).toString('base64url'), shipKey=randomBytes(32).toString('base64url');
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(ownerKey)});
  const call=(path,method='GET',cookie='',data,extra={})=>desk.fetch(new Request('https://desk.test'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined}));
  const cookies=res=>Object.fromEntries(res.headers.getSetCookie().map(c=>c.split(';')[0].split('=')).filter(([,v])=>v));
  const ownerLogin=await call('/traders/api/session','POST','',{key:ownerKey});
  assert.equal(ownerLogin.status,204);
  assert.ok(ownerLogin.headers.getSetCookie().some(c=>/^__Secure-trader_session=.+Path=\/traders\//.test(c)));
  const owner=cookies(ownerLogin);
  const ownerTrader='__Secure-trader_session='+owner['__Secure-trader_session'], ownerShip='__Secure-shipping_session='+owner['__Secure-shipping_session'];
  let state=await (await call('/traders/api/state','GET',ownerTrader)).json();
  assert.ok(state.bullion.length>10);assert.ok(Array.isArray(state.traderStock));
  const change=(path,cookie,action,data)=>call(path,'POST',cookie,{action,data},{'If-Match':String(state.revision),'Idempotency-Key':crypto.randomUUID()});
  assert.equal((await change('/shipping/api/action',ownerShip,'access.create',{name:'Rae',role:'trader',digest:await digest(traderKey)})).status,200);
  state=await (await call('/traders/api/state','GET',ownerTrader)).json();
  assert.equal((await change('/shipping/api/action',ownerShip,'access.create',{name:'Bench',role:'shipping',digest:await digest(shipKey)})).status,200);
  state=await (await call('/traders/api/state','GET',ownerTrader)).json();
  // Shipping staff cannot sign in to the trader dashboard.
  assert.equal((await call('/traders/api/session','POST','',{key:shipKey})).status,403);
  const rae=cookies(await call('/traders/api/session','POST','',{key:traderKey}));
  const raeTrader='__Secure-trader_session='+rae['__Secure-trader_session'];
  // Trader stock changes only from the trader dashboard; shipping actions are refused there.
  assert.equal((await change('/traders/api/action',raeTrader,'trader.stock',{coinKey:'ag-1oz',onHand:5,bin:'T1'})).status,200);
  state=await (await call('/traders/api/state','GET',raeTrader)).json();
  assert.equal(state.traderStock[0].onHand,5);
  assert.equal((await change('/traders/api/action',raeTrader,'show.save',{id:'X',channel:'auction',name:'X',host:'X'})).status,403);
  assert.equal((await change('/shipping/api/action',ownerShip,'trader.stock',{coinKey:'ag-1oz',onHand:9,bin:''})).status,403);
  // An owner signed into shipping can open the trader dashboard without a second link.
  const bridge=await call('/shipping/api/open-trader','POST',ownerShip);
  assert.equal(bridge.status,204);assert.match(bridge.headers.get('Set-Cookie'),/^__Secure-trader_session=.+Path=\/traders\//);
});

test('the streamer dashboard tracks giveaways; owner and streamers only; winners reach shipping',async()=>{
  const ownerKey=randomBytes(32).toString('base64url'), hostKey=randomBytes(32).toString('base64url'), traderKey=randomBytes(32).toString('base64url');
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(ownerKey)});
  const call=(path,method='GET',cookie='',data,extra={})=>desk.fetch(new Request('https://desk.test'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined}));
  const cookies=res=>Object.fromEntries(res.headers.getSetCookie().map(c=>c.split(';')[0].split('=')).filter(([,v])=>v));
  const ownerLogin=await call('/streamers/api/session','POST','',{key:ownerKey});
  assert.equal(ownerLogin.status,204);
  assert.ok(ownerLogin.headers.getSetCookie().some(c=>/^__Secure-streamer_session=.+Path=\/streamers\//.test(c)));
  const owner=cookies(ownerLogin);
  const ownerShip='__Secure-shipping_session='+owner['__Secure-shipping_session'];
  let state=await (await call('/shipping/api/state','GET',ownerShip)).json();
  const change=async(path,cookie,action,data)=>{const res=await call(path,'POST',cookie,{action,data},{'If-Match':String(state.revision),'Idempotency-Key':crypto.randomUUID()});if(res.ok)state.revision=(await res.clone().json()).revision;return res;};
  for (const [name,role,key] of [['Jo','host',hostKey],['Rae','trader',traderKey]]) assert.equal((await change('/shipping/api/action',ownerShip,'access.create',{name,role,digest:await digest(key)})).status,200);
  // Traders cannot open the streamer dashboard.
  assert.equal((await call('/streamers/api/session','POST','',{key:traderKey})).status,403);
  const jo=cookies(await call('/streamers/api/session','POST','',{key:hostKey}));
  const joStream='__Secure-streamer_session='+jo['__Secure-streamer_session'];
  // Shipping sets up a show and reserves prize stock.
  assert.equal((await change('/shipping/api/action',ownerShip,'show.save',{id:'S1',channel:'whatnot',name:'Friday coins',host:'Jo'})).status,200);
  assert.equal((await change('/shipping/api/action',ownerShip,'stock.save',{sku:'GA-DIME',name:'Silver dime',bin:'P1',price:'4.00'})).status,200);
  assert.equal((await change('/shipping/api/action',ownerShip,'stock.adjust',{sku:'GA-DIME',delta:10,ref:'R1',reason:'Count'})).status,200);
  assert.equal((await change('/shipping/api/action',ownerShip,'giveaway.reserve',{showId:'S1',sku:'GA-DIME',qty:5})).status,200);
  let stream=await (await call('/streamers/api/state','GET',joStream)).json();
  assert.equal(stream.reserves[0].unassigned,5);
  assert.ok(stream.bullion.length>10);
  assert.deepEqual(Object.keys(stream.inventory[0]).sort(),['available','name','sku','unitCents']);
  // Streamers record winners; everything else is refused from this dashboard.
  assert.equal((await change('/streamers/api/action',joStream,'giveaway.award',{reserveId:stream.reserves[0].id,awardRef:'GA-1',winnerRef:'coinfan',qty:1})).status,200);
  assert.equal((await change('/streamers/api/action',joStream,'giveaway.reserve',{showId:'S1',sku:'GA-DIME',qty:1})).status,403);
  assert.equal((await change('/streamers/api/action','__Secure-streamer_session='+owner['__Secure-streamer_session'],'stock.adjust',{sku:'GA-DIME',delta:1,ref:'R2',reason:'x'})).status,403);
  // Shipping confirms the claim and the prize lands on a packing list.
  state=await (await call('/shipping/api/state','GET',ownerShip)).json();
  const award=state.awards.find(a=>a.winnerRef==='coinfan');
  assert.equal((await change('/shipping/api/action',ownerShip,'giveaway.claim',{id:award.id})).status,200);
  state=await (await call('/shipping/api/state','GET',ownerShip)).json();
  assert.ok(state.lines.some(l=>l.source==='giveaway'&&l.sku==='GA-DIME'));
  stream=await (await call('/streamers/api/state','GET',joStream)).json();
  assert.equal(stream.awards[0].status,'issued');
  assert.equal(stream.orders.length,1);assert.equal(stream.orders[0].buyerRef,undefined);
  const prizeOrderId=stream.orders[0].id;
  const prizeLine=state.lines.find(line=>line.orderId===prizeOrderId);
  assert.equal((await change('/shipping/api/action',ownerShip,'line.pick',{id:prizeLine.id,picked:true})).status,200);
  assert.equal((await change('/shipping/api/action',ownerShip,'order.advance',{id:prizeOrderId,status:'packed'})).status,200);
  assert.equal((await change('/shipping/api/action',ownerShip,'case.open',{
    orderId:prizeOrderId,kind:'packing',owner:'Shipping',detail:'Fixture private case',
    nextAction:'Verify the package',due:'2026-12-12T18:00:00Z',blocking:true
  })).status,200);
  const held=await (await call('/streamers/api/state','GET',joStream)).json();
  assert.equal(held.orders[0].status,'hold');
  assert.equal(held.cases,undefined);
  // Stream reports post sales and take freebies out of shipping stock, all or nothing.
  state=await (await call('/shipping/api/state','GET',ownerShip)).json();
  const before=state.inventory.find(i=>i.sku==='GA-DIME').onHand;
  assert.equal((await change('/streamers/api/action',joStream,'stream.report',{showId:'S1',streamDate:'2026-12-01',salesCents:125000,freebies:[{sku:'GA-DIME',qty:99}]})).status,409);
  assert.equal((await change('/streamers/api/action',joStream,'stream.report',{showId:'',title:'',streamDate:'2026-12-01',salesCents:100,freebies:[]})).status,400);
  assert.equal((await change('/streamers/api/action',joStream,'stream.report',{showId:'S1',streamDate:'2026-12-01',salesCents:125000,note:'Good night',freebies:[{sku:'GA-DIME',qty:2}]})).status,200);
  state=await (await call('/shipping/api/state','GET',ownerShip)).json();
  assert.equal(state.inventory.find(i=>i.sku==='GA-DIME').onHand,before-2);
  assert.ok(state.adjustments.some(a=>a.ref.startsWith('stream:')&&a.delta===-2));
  assert.equal(state.streamReports[0].salesCents,125000);assert.equal(state.streamReports[0].freebies[0].qty,2);
  stream=await (await call('/streamers/api/state','GET',joStream)).json();
  assert.equal(stream.streamReports.length,1);
  // Traders cannot post stream reports.
  const rae=cookies(await call('/shipping/api/session','POST','',{key:traderKey}));
  assert.equal((await change('/shipping/api/action','__Secure-shipping_session='+rae['__Secure-shipping_session'],'stream.report',{title:'X',streamDate:'2026-12-01',salesCents:1,freebies:[]})).status,403);
  // A streamer signed into shipping can open the streamer dashboard without a second link.
  const bridge=await call('/shipping/api/open-streamer','POST','__Secure-shipping_session='+jo['__Secure-shipping_session']);
  assert.equal(bridge.status,204);
});

test('a sign up promotion gives one freebie per new account from shipping stock and ships it',async()=>{
  const ownerKey=randomBytes(32).toString('base64url'), hostKey=randomBytes(32).toString('base64url');
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(ownerKey)});
  const call=(path,method='GET',cookie='',data,extra={})=>desk.fetch(new Request('https://desk.test'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined}));
  const cookies=res=>Object.fromEntries(res.headers.getSetCookie().map(c=>c.split(';')[0].split('=')).filter(([,v])=>v));
  const owner=cookies(await call('/shipping/api/session','POST','',{key:ownerKey}));
  const ship='__Secure-shipping_session='+owner['__Secure-shipping_session'];
  let state=await (await call('/shipping/api/state','GET',ship)).json();
  const change=async(cookie,action,data,path='/shipping/api/action')=>{const res=await call(path,'POST',cookie,{action,data},{'If-Match':String(state.revision),'Idempotency-Key':crypto.randomUUID()});if(res.ok)state.revision=(await res.clone().json()).revision;return res;};
  assert.equal((await change(ship,'stock.save',{sku:'FREE-CENT',name:'Wheat cent',bin:'F1'})).status,200);
  assert.equal((await change(ship,'stock.adjust',{sku:'FREE-CENT',delta:3,ref:'R1',reason:'Count'})).status,200);
  assert.equal((await change(ship,'promo.start',{name:'New account freebie',channel:'whatnot',sku:'FREE-CENT',qty:9})).status,409);
  assert.equal((await change(ship,'promo.start',{name:'New account freebie',channel:'whatnot',sku:'FREE-CENT',qty:2})).status,200);
  state=await (await call('/shipping/api/state','GET',ship)).json();
  const promo=state.shows.find(s=>s.kind==='promo'), reserve=state.reserves.find(r=>r.showId===promo.id);
  assert.equal(state.inventory[0].available,1);
  // One freebie per account: the same sign up recorded twice is the same award, a third account runs out.
  const signup=winnerRef=>change(ship,'giveaway.award',{reserveId:reserve.id,awardRef:'signup:'+winnerRef,winnerRef,qty:1});
  assert.equal((await signup('newbie1')).status,200);
  assert.equal((await signup('newbie1')).status,200);
  assert.equal((await signup('newbie2')).status,200);
  assert.equal((await signup('newbie3')).status,409);
  state=await (await call('/shipping/api/state','GET',ship)).json();
  const award=state.awards.find(a=>a.winnerRef==='newbie1');
  assert.equal((await change(ship,'giveaway.claim',{id:award.id})).status,200);
  state=await (await call('/shipping/api/state','GET',ship)).json();
  assert.ok(state.orders.some(o=>o.showId===promo.id&&o.settlement==='prize'&&o.buyerRef==='newbie1'));
  assert.equal(state.inventory[0].onHand,2);
  // Promotions are not streams.
  assert.equal((await change(ship,'access.create',{name:'Jo',role:'host',digest:await digest(hostKey)})).status,200);
  const jo=cookies(await call('/streamers/api/session','POST','',{key:hostKey}));
  assert.equal((await change('__Secure-streamer_session='+jo['__Secure-streamer_session'],'stream.report',{showId:promo.id,streamDate:'2026-12-01',salesCents:1,freebies:[]},'/streamers/api/action')).status,404);
});

test('Data Entry submits social coin requests to the existing highlights inbox without an additional login',async()=>{
  const ownerKey=randomBytes(32).toString('base64url');
  const entryKey=randomBytes(32).toString('base64url');
  const shipKey=randomBytes(32).toString('base64url');
  const instances=new Map();
  const ns={
    idFromName:name=>name,
    get(name){
      if(!instances.has(name)) {
        const object=new HighlightRequests({storage:store()},{HIGHLIGHTS:ns});
        instances.set(name,{fetch:(url,opts)=>object.fetch(new Request(url,opts))});
      }
      return instances.get(name);
    }
  };
  const env={SHIPPING_OWNER_HASH:await digest(ownerKey),HIGHLIGHTS:ns};
  const desk=new ShippingDesk({storage:store()},env);
  const call=(path,method='GET',cookie='',data,extra={})=>desk.fetch(new Request('https://desk.test'+path,{
    method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined
  }));
  const login=async key=>(await call('/shipping/api/session','POST','',{key})).headers.getSetCookie()[0].split(';')[0];
  const owner=await login(ownerKey);
  for(const [index,key,name,role] of [[0,entryKey,'Fixture Data Entry','office'],[1,shipKey,'Fixture Shipping','shipping']]){
    const inv={name,role,digest:await digest(key)};
    const res=await call('/shipping/api/action','POST',owner,{action:'access.create',data:inv},{'If-Match':String(index),'Idempotency-Key':crypto.randomUUID()});
    assert.equal(res.status,200);
  }
  const office=await login(entryKey), shipping=await login(shipKey);
  const id=crypto.randomUUID(), path='/shipping/api/social-requests/'+id;
  const payload={highlight:'1881-S Morgan dollar, show both sides',platform:'Instagram',deadline:'2026-12-18',name:'Untrusted supplied name',role:'owner'};
  assert.equal((await call(path,'POST','',payload)).status,401);
  assert.equal((await call(path,'POST',shipping,payload)).status,403);
  assert.equal((await call(path,'GET',office)).status,404);
  assert.equal((await call(path,'POST',office,{...payload,highlight:'   '})).status,400);
  assert.equal((await call(path,'POST',office,{...payload,deadline:'2026-02-31'})).status,400);
  assert.equal((await call(path,'POST',office,{...payload,highlight:'a'.repeat(2401)})).status,400);
  for(let i=0;i<2;i++){
    const res=await call(path,'POST',office,payload);
    assert.equal(res.status,201,await res.clone().text());
    assert.deepEqual(await res.json(),{id});
  }
  const inbox=await (await ns.get('inbox').fetch('https://requests.internal/list')).json();
  assert.equal(inbox.items.length,1);
  assert.equal(inbox.items[0].id,id);
  assert.equal(inbox.items[0].highlight,payload.highlight);
  assert.equal(inbox.items[0].platform,payload.platform);
  assert.equal(inbox.items[0].deadline,payload.deadline);
  assert.equal(inbox.items[0].role,'Social media');
  assert.equal(inbox.items[0].name,'Fixture Data Entry');
  // Exercise the dashboard list against the same durable inbox that held the original submission.
  const listing='/shipping/api/social-requests';
  assert.equal((await call(listing,'GET')).status,401);
  assert.equal((await call(listing,'GET',office)).status,403);
  assert.equal((await call(listing+'?before=1','GET',shipping)).status,403);
  for (const invalid of ['', '0','-1','1.5','9007199254740992','1%26before%3D2']) {
    assert.equal((await call(listing+'?before='+invalid,'GET',owner)).status,400);
  }
  const response=await call(listing,'GET',owner);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await response.json(),{next:null,items:[{
    id,highlight:payload.highlight,name:'Fixture Data Entry',platform:payload.platform,
    deadline:payload.deadline,deadlineTime:'',submitted:inbox.items[0].submitted
  }]});
  // Other workflows use the same index. A full page of their items must neither
  // leak unrelated records nor prevent the owner from reaching older social requests.
  for(let i=0;i<20;i++){
    await ns.get('inbox').fetch('https://requests.internal/register',{method:'POST',body:JSON.stringify({
      id:crypto.randomUUID(),role:'Streamer',highlight:'Unrelated fixture '+i
    })});
  }
  const latest=await (await call(listing,'GET',owner)).json();
  assert.deepEqual(latest.items,[]);
  assert.ok(latest.next>0);
  const previous=await (await call(listing+'?before='+latest.next,'GET',owner)).json();
  assert.deepEqual(previous.items.map(item=>item.id),[id]);
  assert.equal(previous.next,null);
  const st=await (await call('/shipping/api/state','GET',office)).json();
  assert.deepEqual(st.orders,[]);
  assert.deepEqual(st.inventory,[]);
  assert.equal(st.revision,2);
  delete env.HIGHLIGHTS;
  assert.equal((await call(listing,'GET',owner)).status,503);
  assert.equal((await call(path,'POST',office,payload)).status,503);
});

test('named leadership gets operational parity in all four dashboards without delegating Admin access',async()=>{
  const key=()=>randomBytes(32).toString('base64url');
  const [ownerKey,adminKey,otherAdminKey,officeKey,replacement]=Array.from({length:5},key);
  const objects=new Map();
  const ns={idFromName:n=>n,get(n){
    if(!objects.has(n)){
      const object=new HighlightRequests({storage:store()},{HIGHLIGHTS:ns});
      objects.set(n,{fetch:(url,opts)=>object.fetch(new Request(url,opts))});
    }
    return objects.get(n);
  }};
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(ownerKey),HIGHLIGHTS:ns});
  const call=(section,route,method='GET',session='',data,extra={})=>desk.fetch(new Request('https://desk.test/'+section+'/api/'+route,{
    method,headers:{Cookie:session,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined
  }));
  const areas={
    shipping:'shipping',traders:'trader',streamers:'streamer','customer-service':'customer_service'
  };
  const login=async (credential,section='shipping')=>{
    const res=await call(section,'session','POST','',{key:credential});
    assert.equal(res.status,204);
    const cookies=res.headers.getSetCookie().filter(c=>!c.endsWith('Max-Age=0')).map(c=>c.split(';')[0]);
    return Object.fromEntries(Object.entries(areas).map(([section,name])=>[section,cookies.find(c=>c.startsWith('__Secure-'+name+'_session='))]));
  };
  const owner=await login(ownerKey);
  let revision=0;
  const change=async (session,action,data,section='shipping',expected=200)=>{
    const res=await call(section,'action','POST',session[section],{action,data},{'If-Match':String(revision),'Idempotency-Key':crypto.randomUUID()});
    assert.equal(res.status,expected,action+' '+await res.clone().text());
    const reply=await res.json();
    if(res.ok)revision=reply.revision;
    return reply;
  };
  const inv=async (name,role,credential)=>({name,role,digest:await digest(credential)});
  const adminId=(await change(owner,'access.create',await inv('Leadership One','admin',adminKey))).id;
  const otherId=(await change(owner,'access.create',await inv('Leadership Two','admin',otherAdminKey))).id;
  const admin=await login(adminKey,'customer-service');
  for(const area of Object.keys(areas)){
    assert.ok(admin[area],area+' cookie');
    const named=await (await call(area,'state','GET',admin[area])).json();
    const root=await (await call(area,'state','GET',owner[area])).json();
    assert.equal(named.actor.name,'Leadership One');
    assert.equal(named.actor.role,'admin');
    const {actor:_named,...namedData}=named,{actor:_root,...rootData}=root;
    assert.deepEqual(namedData,rootData,area+' owner parity');
  }
  assert.equal((await call('shipping','open-service','POST',admin.shipping)).status,204);
  assert.equal((await call('shipping','open-trader','POST',admin.shipping)).status,204);
  assert.equal((await call('shipping','open-streamer','POST',admin.shipping)).status,204);
  await change(admin,'access.create',await inv('Regular staff','office',officeKey));
  const office=await login(officeKey);
  await change(office,'access.create',await inv('Unpermitted','admin',key()),'shipping',403);
  await change(admin,'access.create',await inv('Unpermitted','admin',key()),'shipping',403);
  await change(admin,'access.create',await inv('Unpermitted','owner',key()),'shipping',400);
  await change(admin,'access.create',await inv('Owner digest as staff','office',ownerKey),'shipping',409);
  await change(admin,'access.revoke',{id:otherId},'shipping',403);
  await change(admin,'access.reissue',{id:otherId,digest:await digest(key())},'shipping',403);
  await change(admin,'access.revoke',{id:'owner'},'shipping',404);
  await change(admin,'show.save',{id:'S1',channel:'whatnot',name:'Friday coins',host:'Host Fixture'});
  await change(admin,'stock.save',{sku:'GA-DEMO',name:'Fixture dime',bin:'P1',price:'4.00'});
  await change(admin,'trader.stock',{coinKey:'ag-1oz',onHand:4,bin:'T1'},'traders');
  await change(admin,'service.create',{subject:'Fixture customer question',channel:'phone',direction:'inbound',note:'Fixture private note'},'customer-service');
  await change(admin,'stream.report',{showId:'S1',streamDate:'2026-12-01',salesCents:125000,freebies:[]},'streamers');
  const body={highlight:'Fixture social coin',platform:'',deadline:''};
  assert.equal((await call('shipping','social-requests/'+crypto.randomUUID(),'POST',office.shipping,body)).status,201);
  assert.equal((await call('shipping','social-requests','GET',office.shipping)).status,403);
  const social=await call('shipping','social-requests','GET',admin.shipping);
  assert.equal(social.status,200);
  assert.equal((await social.json()).items[0].highlight,body.highlight);
  const overview=await (await call('shipping','state','GET',admin.shipping)).json();
  assert.ok(overview.activity.some(a=>a.actor==='Leadership One'&&a.action==='show.save'));
  await change(owner,'access.reissue',{id:adminId,digest:await digest(replacement)});
  for(const area of Object.keys(areas)) assert.equal((await call(area,'state','GET',admin[area])).status,401);
  assert.equal((await call('shipping','session','POST','',{key:adminKey})).status,403);
  const renewed=await login(replacement);
  await change(owner,'access.revoke',{id:adminId});
  for(const area of Object.keys(areas)) assert.equal((await call(area,'state','GET',renewed[area])).status,401);
  assert.equal((await call('shipping','state','GET',owner.shipping)).status,200);
});

test('Owner and Admin review every highlight request and open or download its photos',async()=>{
  // Store with .one() so the request object can stream photo parts.
  function photoStore(){
    const db=new DatabaseSync(':memory:');
    return {sql:{exec(query,...args){
      const rows=db.prepare(query).all(...args.map(a=>a instanceof ArrayBuffer?new Uint8Array(a):a));
      return {toArray:()=>rows,one:()=>{if(!rows.length)throw Error('no row');return rows[0];}};
    }},transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},setAlarm:async()=>{}};
  }
  const ownerKey=randomBytes(32).toString('base64url'), entryKey=randomBytes(32).toString('base64url');
  const instances=new Map();
  const ns={idFromName:name=>name,get(name){
    if(!instances.has(name)){const o=new HighlightRequests({storage:photoStore()},{HIGHLIGHTS:ns});instances.set(name,{fetch:(u,opts)=>o.fetch(new Request(u,{...opts,duplex:'half'}))});}
    return instances.get(name);
  }};
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(ownerKey),HIGHLIGHTS:ns});
  const call=(path,cookie='',method='GET',data,extra={})=>desk.fetch(new Request('https://desk.test/shipping/api/'+path,{
    method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:data?JSON.stringify(data):undefined}));
  const login=async key=>(await call('session','','POST',{key})).headers.getSetCookie()[0].split(';')[0];
  const owner=await login(ownerKey);
  assert.equal((await call('action',owner,'POST',{action:'access.create',data:{name:'Fixture Entry',role:'office',digest:await digest(entryKey)}},{'If-Match':'0','Idempotency-Key':crypto.randomUUID()})).status,200);
  const office=await login(entryKey);
  // A staff member (any role) sends a request with a photo through the coin desk form.
  const id=crypto.randomUUID();
  const jpeg=new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,255,217]);
  const form=new FormData();
  for(const [k,v] of Object.entries({role:'Streamer',name:'Fixture Noah',highlight:'1909-S VDB cent close-up',platform:'TikTok'}))form.set(k,v);
  form.set('photo',new Blob([jpeg],{type:'image/jpeg'}),'cent.jpg');
  const encoded=new Response(form),bytes=await encoded.arrayBuffer();
  const sent=await ns.get(id).fetch('https://requests.internal/'+id,{method:'POST',headers:{'Content-Type':encoded.headers.get('Content-Type'),'Content-Length':String(bytes.byteLength)},body:bytes});
  assert.equal(sent.status,201,await sent.clone().text());

  assert.equal((await call('highlight-requests')).status,401);
  assert.equal((await call('highlight-requests',office)).status,403);
  assert.equal((await call('highlight-requests?before=0',owner)).status,400);
  const list=await call('highlight-requests',owner);
  assert.equal(list.status,200);
  const {items,next}=await list.json();
  assert.equal(next,null);
  assert.equal(items.length,1);
  assert.equal(items[0].role,'Streamer');
  assert.equal(items[0].name,'Fixture Noah');
  assert.deepEqual(items[0].photos.map(p=>[p.id,p.type,p.size]),[['legacy','image/jpeg',jpeg.length]]);
  // The original social list still shows only Social media entries.
  assert.deepEqual((await (await call('social-requests',owner)).json()).items,[]);

  const photo='highlight-requests/'+id+'/photos/legacy';
  assert.equal((await call(photo,office)).status,403);
  const inline=await call(photo,owner);
  assert.equal(inline.status,200);
  assert.equal(inline.headers.get('Content-Type'),'image/jpeg');
  assert.match(inline.headers.get('Content-Disposition'),/^inline; filename="highlight-[a-f0-9-]+\.jpg"$/);
  assert.deepEqual(new Uint8Array(await inline.arrayBuffer()),jpeg);
  const saved=await call(photo+'?download=1',owner);
  assert.match(saved.headers.get('Content-Disposition'),/^attachment; /);
  assert.equal((await call('highlight-requests/'+id+'/photos/'+crypto.randomUUID(),owner)).status,404);
  assert.equal((await call('highlight-requests/not-a-uuid-not-a-uuid-not-a-uuid-xxxx/photos/legacy',owner)).status,404);
});

test('Social Media Dashboard: staff send photos, reviewers download them, one link opens every department',async()=>{
  function photoStore(){
    const db=new DatabaseSync(':memory:');
    return {sql:{exec(query,...args){
      const rows=db.prepare(query).all(...args.map(a=>a instanceof ArrayBuffer?new Uint8Array(a):a));
      return {toArray:()=>rows,one:()=>{if(!rows.length)throw Error('no row');return rows[0];}};
    }},transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},setAlarm:async()=>{}};
  }
  const instances=new Map();
  const ns={idFromName:name=>name,get(name){
    if(!instances.has(name)){const o=new HighlightRequests({storage:photoStore()},{HIGHLIGHTS:ns});instances.set(name,{object:o,fetch:(u,opts)=>o.fetch(new Request(u,{...opts,duplex:'half'}))});}
    return instances.get(name);
  }};
  const handoff=randomBytes(32).toString('base64url');
  const keys=Object.fromEntries(['owner','office','host','social','shipping'].map(r=>[r,randomBytes(32).toString('base64url')]));
  const desk=new ShippingDesk({storage:store()},{SHIPPING_OWNER_HASH:await digest(keys.owner),HIGHLIGHTS:ns,DESK_HANDOFF_KEY:handoff});
  const call=(path,cookie='',method='GET',body,headers={})=>desk.fetch(new Request('https://desk.test'+path,{method,headers:{Cookie:cookie,...headers},body}));
  const json=(path,cookie,method,data,extra={})=>call(path,cookie,method,JSON.stringify(data),{'Content-Type':'application/json',...extra});
  const login=async(key,base='/shipping/')=>{
    const res=await json(base+'api/session','','POST',{key});
    return Object.fromEntries(res.headers.getSetCookie().map(c=>c.split(';')[0].split('=')));
  };
  const jar=c=>name=>name+'='+c[name];
  const owner=jar(await login(keys.owner));
  let revision=0;
  for(const role of ['office','host','social','shipping']){
    const res=await json('/shipping/api/action',owner('__Secure-shipping_session'),'POST',{action:'access.create',data:{name:'Fixture '+role,role,digest:await digest(keys[role])}},{'If-Match':String(revision++),'Idempotency-Key':crypto.randomUUID()});
    assert.equal(res.status,200,await res.clone().text());
  }
  const social='__Secure-social_session';
  const office=await login(keys.office), host=await login(keys.host), media=await login(keys.social,'/social/'), shipping=await login(keys.shipping);
  assert.ok(office[social] && host[social] && media[social]);
  assert.equal(shipping[social],'');
  // Social role is sent to its own dashboard, not Shipping.
  assert.equal((await call('/shipping/api/state','__Secure-shipping_session='+media['__Secure-shipping_session'])).status,403);
  const st=await (await call('/social/api/state',social+'='+office[social])).json();
  assert.equal(st.canReview,false);
  assert.equal((await (await call('/social/api/state',social+'='+media[social])).json()).canReview,true);

  // A streamer sends a request with two photos.
  const id=crypto.randomUUID(), photos=[crypto.randomUUID(),crypto.randomUUID()];
  const jpeg=new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,255,217]);
  const hostCookie=social+'='+host[social];
  for(const p of photos){
    const put=await call('/social/api/requests/'+id+'/photos/'+p,hostCookie,'PUT',jpeg,{'Content-Length':String(jpeg.length),'X-Photo-Name':'lot%20825.jpg'});
    assert.equal(put.status,204,await put.clone().text());
  }
  assert.equal((await call('/social/api/requests/'+id+'/photos/'+photos[0],'','PUT',jpeg,{'Content-Length':String(jpeg.length)})).status,401);
  const sent=await json('/social/api/requests/'+id,hostCookie,'POST',{highlight:'1889-CC Morgan, lot 825',photoIds:photos});
  assert.equal(sent.status,201,await sent.clone().text());
  // A second request where a photo was uploaded but left off the sent form.
  const lost=crypto.randomUUID(), lostPhoto=crypto.randomUUID();
  await call('/social/api/requests/'+lost+'/photos/'+lostPhoto,hostCookie,'PUT',jpeg,{'Content-Length':String(jpeg.length),'X-Photo-Name':'kept.jpg'});
  assert.equal((await json('/social/api/requests/'+lost,hostCookie,'POST',{highlight:'Text only'})).status,201);
  await instances.get(lost).object.alarm();

  // Reviewers: owner and social media role. Data entry, streamer: send only.
  assert.equal((await call('/social/api/requests',hostCookie)).status,403);
  assert.equal((await call('/social/api/requests',social+'='+office[social])).status,403);
  const listed=await (await call('/social/api/requests',social+'='+media[social])).json();
  const byId=Object.fromEntries(listed.items.map(i=>[i.id,i]));
  assert.equal(byId[id].role,'Streamer');
  assert.equal(byId[id].name,'Fixture host');
  assert.deepEqual(byId[id].photos.map(p=>p.id),photos);
  assert.deepEqual(byId[lost].photos,[]);
  assert.deepEqual(byId[lost].unattached.map(p=>p.id),[lostPhoto]);
  const ownerSocial=jar(await login(keys.owner,'/social/'))(social);
  const download=await call('/social/api/requests/'+id+'/photos/'+photos[1]+'?download=1',ownerSocial);
  assert.equal(download.status,200);
  assert.equal(download.headers.get('Content-Disposition'),'attachment; filename="lot 825.jpg"');
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()),jpeg);
  assert.equal((await call('/social/api/requests/'+lost+'/photos/'+lostPhoto,ownerSocial)).status,200);
  assert.equal((await call('/social/api/requests/'+id+'/photos/'+photos[1],hostCookie)).status,403);
  const archive='/social/api/requests/'+id+'/photos.zip';
  assert.equal((await call(archive)).status,401);
  assert.equal((await call(archive,hostCookie)).status,403);
  const archiveResponse=await call(archive,social+'='+media[social]);
  assert.equal(archiveResponse.status,200);
  assert.match(archiveResponse.headers.get('Content-Disposition'),/^attachment; filename="request-.*-photos\.zip"$/);
  const zip=Buffer.from(await archiveResponse.arrayBuffer());
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.equal(zip.readUInt16LE(zip.length-12),2);
  assert.equal(zip.length,Number(archiveResponse.headers.get('Content-Length')));

  // Department switcher: owner opens Social and the coin desk from Shipping with one session.
  const ownerShip=owner('__Secure-shipping_session');
  const go=await call('/shipping/api/open/social',ownerShip);
  assert.equal(go.status,302);assert.equal(go.headers.get('Location'),'/social/');
  assert.match(go.headers.getSetCookie()[0],/^__Secure-social_session=.+; Path=\/social\//);
  const coin=await call('/shipping/api/open/coindesk',ownerShip);
  assert.equal(coin.status,302);assert.equal(coin.headers.get('Location'),'/coin-review/');
  const video=coin.headers.getSetCookie()[0];
  assert.match(video,/^__Secure-fused_video=.+; Path=\/coin-review\/; HttpOnly; Secure; SameSite=Strict/);
  const verify=token=>desk.fetch(new Request('https://staff.internal/video',{headers:{Cookie:token}}));
  assert.deepEqual(await (await verify(video.split(';')[0])).json(),{role:'reviewer',leadership:true});
  assert.equal((await verify('__Secure-fused_video='+randomBytes(32).toString('base64url'))).status,403);
  const officeShip='__Secure-shipping_session='+office['__Secure-shipping_session'];
  assert.equal((await call('/shipping/api/open/coindesk',officeShip)).status,403);
  assert.equal((await call('/shipping/api/open/trader',officeShip)).status,403);
  assert.equal((await call('/shipping/api/open/social',officeShip)).status,302);
});
