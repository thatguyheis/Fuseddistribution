import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {ShippingDesk,digest} from './shipping-desk.js';
import {departmentsFor} from './nav.client.js';

const origin='https://fuseddistribution.com';
const makeKey=()=>randomBytes(32).toString('base64url');
const stamp=ms=>new Date(Date.now()+ms).toISOString();
const promo='/promotions/api/',ship='/shipping/api/',landing='/welcome/first/reel-qr';
const sale={channel:'auction',showId:'sale1',buyerRef:'buyer1',ref:'invoice1',lineRef:'lot1',qty:1,description:'Coin',settlement:'paid'};
const entry={email:'buyer@example.org',fullName:'Test Person',accept:true};
const gifts=[{sku:'holder',qty:3},{sku:'gold',qty:2},{sku:'goldback',qty:1}];
function campaign(extra={}){
  return {id:'first',showId:'sale1',name:'Pilot',sources:['reel-qr','bio'],deadline:stamp(86400000),
    terms:'Domestic shipping only',auctionUrl:'https://auctions.coinssince1994.com/',gifts,approved:true,...extra};
}
async function fixture(){
  const db=new DatabaseSync(':memory:');
  const storage={sql:{exec(q,...args){const r=db.prepare(q).all(...args);return {toArray:()=>r};}},
    transactionSync(f){db.exec('BEGIN');try{const r=f();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}};
  const key=makeKey(),desk=new ShippingDesk({storage},{SHIPPING_OWNER_HASH:await digest(key)});
  async function call(path,cookie='',method='GET',data,headers={}){
    return desk.fetch(new Request(origin+path,{method,headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie,...headers},
      body:data===undefined?undefined:JSON.stringify(data)}));
  }
  async function login(secret,base){
    const res=await call(base+'session','','POST',{key:secret});
    assert.equal(res.status,204);
    const jar=res.headers.getSetCookie().map(c=>c.split(';')[0]);
    return name=>jar.find(c=>c.startsWith('__Secure-'+name+'_session='))||'';
  }
  const owner=await login(key,ship);
  async function action(who,name,data,status=200,base=name.startsWith('campaign.')?promo:ship,headers={}){
    const r=await call(base+'action',who(base===promo?'promotions':'shipping'),'POST',{action:name,data},
      {'Idempotency-Key':crypto.randomUUID(),'If-Match':String(desk.revision()),...headers});
    const result=await r.json();assert.equal(r.status,status,name+' '+JSON.stringify(result));return result;
  }
  async function invite(role){
    const secret=makeKey();
    const {id}=await action(owner,'access.create',{role,name:'Test '+role,digest:await digest(secret)});
    return {id,jar:await login(secret,role==='stakeholder'?promo:ship),secret};
  }
  const state=async(who=owner,base=promo)=>(await call(base+'state',who(base===promo?'promotions':'shipping'))).json();
  await action(owner,'show.save',{id:'sale1',name:'Sale one',host:'Test',channel:'auction'});
  for(const gift of gifts){
    await action(owner,'stock.save',{sku:gift.sku,name:gift.sku+' gift',bin:'A'});
    await action(owner,'stock.adjust',{sku:gift.sku,delta:gift.qty,ref:gift.sku,reason:'Stock count'});
  }
  await action(owner,'campaign.create',campaign());
  const info=await (await call(landing)).json();
  const join=(extra={},path=landing,headers={})=>call(path,'','POST',{...entry,giftId:info.gifts[0].id,...extra},headers);
  async function enroll(){
    assert.equal((await join()).status,200);
    const {queue:[lead]}=await state();
    return {id:lead.id,campaign:'first',email:entry.email,buyer:sale.buyerRef,ref:sale.ref,matched:true,
      paidAt:stamp(0),evidence:'Paid history report 1',historyChecked:true};
  }
  return {info,call,owner,action,invite,state,join,enroll,desk,db};
}

test('three gifts, first placement, consent, closed sources, capacity, rate limit and no public records',async()=>{
  const {info,call,owner,action,state,join}=await fixture();
  assert.equal(info.gifts.length,3);
  assert.equal((await call('/welcome/first/invented')).status,404);
  assert.equal((await join({accept:false})).status,400);
  assert.equal((await join({},landing,{Origin:'https://elsewhere.test'})).status,403);
  assert.equal((await join({giftId:'wrong'})).status,409);
  assert.equal((await join()).status,200);
  assert.equal((await join({email:'BUYER@EXAMPLE.ORG'},'/welcome/first/bio')).status,200);
  assert.equal((await join({email:'second@example.org',giftId:info.gifts[2].id})).status,200);
  assert.equal((await join({email:'third@example.org',giftId:info.gifts[2].id})).status,409);
  assert.equal((await join({email:'third@example.org',giftId:info.gifts[1].id})).status,200);
  assert.equal((await join()).status,429);
  const results=await state();
  assert.equal(results.queue.length,3);
  assert.equal(results.sources.find(s=>s.source==='reel-qr').joined,3);
  assert.equal(results.sources.find(s=>s.source==='bio').joined,0);
  assert.ok(!(await (await call(landing)).text()).includes(entry.email));
  assert.equal((await call(promo+'state')).status,401);
  await action(owner,'campaign.pause',{campaign:'first'});
  assert.equal((await call(landing)).status,410);
  await action(owner,'campaign.resume',{campaign:'first'});
  assert.equal((await call(landing)).status,200);
  await action(owner,'campaign.create',campaign({id:'more'}),409);
  await action(owner,'stock.adjust',{sku:'gold',delta:-1,ref:'bad',reason:'Incorrect count'},409);
  assert.equal((await state(owner,ship)).reserves.length,0);
});

test('all nine roles enforce the same promotion rules on navigation, data and writes',async()=>{
  const {call,owner,action,invite,state,enroll}=await fixture();
  const winner=await enroll();
  for(const role of ['owner','admin','office','stakeholder','service','shipping','social','trader','host']){
    const allowed=['owner','admin','office','stakeholder'].includes(role);
    const {jar,id}=role==='owner'?{jar:owner}:await invite(role);
    assert.equal(departmentsFor(role).some(d=>d.key==='promotions'),allowed,role);
    const cookie=allowed?jar('promotions'):jar('shipping').replace('shipping','promotions');
    const result=await call(promo+'state',cookie);
    assert.equal(result.status,allowed?200:403,role);
    const qr=await call(promo+'qr/first/reel-qr.svg',cookie);
    assert.equal(qr.status,allowed&&role!=='stakeholder'?200:403,role);
    if(!allowed){await action(()=>cookie,'campaign.winner',winner,403);continue;}
    const data=await result.json();
    if(role==='stakeholder'){
      assert.deepEqual(Object.keys(data).sort(),['actor','asOf','campaigns','revision','sources']);
      assert.doesNotMatch(JSON.stringify(data),/buyer@|Test Person|invoice1|buyer1|History report/);
      assert.equal((await call(ship+'state',cookie.replace('promotions','shipping'))).status,403);
      for(const other of ['shipping','coindesk','service','social','trader','streamer'])assert.equal((await call(promo+'open/'+other,cookie)).status,403);
      await action(jar,'campaign.winner',winner,403);
      await action(owner,'access.revoke',{id});
      assert.equal((await call(promo+'state',cookie)).status,401);
    }else{
      assert.equal(data.queue[0].email,entry.email);
      await action(jar,'campaign.pause',{campaign:'first'},403,ship);
      await action(jar,'order.save',sale,403,promo);
      await action(jar,'campaign.pause',{campaign:'first'},role==='office'?403:200);
      if(role!=='office')await action(jar,'campaign.resume',{campaign:'first'});
    }
  }
  const shipping=await state(owner,ship);
  assert.equal(shipping.staff.find(s=>s.role==='office').signIns,1);
  assert.doesNotMatch(JSON.stringify(shipping),/Test Person|buyer@example/);
});
test('manual paid winner verification, original parcel, single issuance, reviewer identity and shipment funnel',async()=>{
  const {owner,action,invite,state,enroll}=await fixture();
  const {jar:office,id}=await invite('office'),{jar:shipping}=await invite('shipping');
  const winner=await enroll();
  const order=await action(owner,'order.save',sale);
  for(const diff of [{matched:false},{email:'other@example.org'},{buyer:'other'},{historyChecked:false},{paidAt:stamp(-60000)},{paidAt:stamp(60000)}])
    await action(office,'campaign.winner',{...winner,...diff},409);
  assert.equal((await state()).queue[0].stage,'pending');
  const retry={'Idempotency-Key':crypto.randomUUID()};
  const result=await action(office,'campaign.winner',winner,200,promo,retry);
  assert.deepEqual(await action(office,'campaign.winner',winner,200,promo,retry),result);
  await action(office,'campaign.winner',winner,409);
  const before=await state();
  assert.equal(before.events[0].actorId,id);
  assert.equal(before.events[0].role,'office');
  assert.equal(before.sources.find(s=>s.source==='reel-qr').paid,1);
  const parcel=await state(shipping,ship);
  assert.equal(parcel.orders.length,1);
  assert.equal(parcel.inventory.find(i=>i.sku==='holder').onHand,2);
  assert.equal(parcel.lines.length,2);
  assert.ok(parcel.lines.every(l=>l.orderId===order.id));
  assert.doesNotMatch(JSON.stringify(parcel),/buyer@example|Test Person|Paid history report/);
  await action(shipping,'order.advance',{id:order.id,status:'packed'},409);
  for(const line of parcel.lines)await action(shipping,'line.pick',{id:line.id,picked:true});
  await action(shipping,'order.advance',{id:order.id,status:'packed'});
  await action(shipping,'order.advance',{id:order.id,status:'dispatched',carrier:'Test',tracking:'test1'});
  const source=(await state()).sources.find(s=>s.source==='reel-qr');
  assert.deepEqual([source.joined,source.bidders,source.paid,source.picked,source.shipped],[1,1,1,1,1]);
  await action(owner,'order.save',{...sale,settlement:'refunded'});
  assert.equal((await state(owner,ship)).cases.length,1);
});

test('bid alone, incorrect settlement, duplicate buyer, past payments, void and refund stay out of packing',async()=>{
  const {owner,action,state,enroll,join}=await fixture();
  const w=await enroll();
  await action(owner,'campaign.bid',{...w,bidAt:stamp(0),bidRef:'Lot 15'});
  assert.equal((await state()).campaigns[0].issued,0);
  await join({email:'second@example.org'});
  const duplicate=(await state()).queue.find(e=>e.email==='second@example.org');
  await action(owner,'campaign.bid',{...w,email:duplicate.email,id:duplicate.id,bidAt:stamp(0),bidRef:'Lot 15'},409);
  for(const settlement of ['void','refunded','unpaid','pickup']){
    await action(owner,'order.save',{...sale,settlement});
    await action(owner,'campaign.issue',{...w,paidAt:stamp(0)},409);
  }
  await action(owner,'order.save',sale);
  await action(owner,'order.save',{...sale,ref:'earlier'});
  await action(owner,'campaign.issue',{...w,paidAt:stamp(0)},409);
  assert.equal((await state()).campaigns[0].issued,0);
});

test('a corrected settlement pulls the gift, restores its stock and holds the parcel',async()=>{
  for(const diff of [{settlement:'refunded'},{buyerRef:'different'},{settlement:'void'},{showId:''}]){
    const {owner,action,state,enroll}=await fixture();
    const w=await enroll();
    await action(owner,'order.save',sale);
    await action(owner,'campaign.winner',w);
    await action(owner,'order.save',{...sale,...diff});
    const s=await state(owner,ship);
    assert.equal(s.lines.length,1);
    assert.equal(s.inventory.find(i=>i.sku==='holder').onHand,3);
    assert.equal(s.cases[0].blocking,1);
    assert.equal((await state()).queue[0].stage,'reversed');
  }
});

test('a named offer generates Fused links and matches a paid winner without a referral code', async () => {
  const {owner, action, invite, call, state, join} = await fixture();
  await action(owner,'stock.adjust',{sku:'holder',delta:2,ref:'extra',reason:'Additional supply'});
  const data = campaign({name:'Gold & Silver — 12/26!', gifts:[{sku:'holder',qty:1}]});
  delete data.id;
  delete data.sources;
  const {jar:office} = await invite('office');
  await action(office,'campaign.create',data,403);
  await action(owner,'campaign.create',{...data,approved:false},400);
  const request = {'Idempotency-Key':crypto.randomUUID()};
  const created = await action(owner,'campaign.create',data,200,promo,request);
  assert.deepEqual(await action(owner,'campaign.create',data,200,promo,request),created);
  const {id} = created;
  assert.match(id,/^[a-z0-9][a-z0-9-]{1,39}$/);
  const second = await action(owner,'campaign.create',{...data,extraLinks:'Facebook Live, Print flyer'});
  assert.notEqual(second.id,id);
  const results = await state();
  const links = key => results.sources.filter(s=>s.campaign===key).map(s=>s.source);
  assert.deepEqual(links(id),['reel-link','reel-qr']);
  assert.deepEqual(links(second.id),['facebook-live','print-flyer','reel-link','reel-qr']);
  assert.equal(results.campaigns.find(c=>c.id===id).name,data.name);
  assert.equal((await call(landing)).status,200);
  assert.equal((await call(promo+'qr/'+id+'/reel-qr.svg',owner('promotions'))).status,200);
  const path = '/welcome/'+id+'/reel-link';
  const offer = await (await call(path)).json();
  assert.equal(offer.auctionUrl,data.auctionUrl);
  const enrolled = await join({giftId:offer.gifts[0].id},path);
  assert.equal(enrolled.status,200);
  assert.equal((await enrolled.json()).auctionUrl,data.auctionUrl);
  const [lead] = (await state()).queue;
  assert.equal(lead.campaign,id);
  assert.equal(lead.source,'reel-link');
  assert.equal(lead.email,entry.email);
  await action(owner,'order.save',sale);
  await action(office,'campaign.winner',{id:lead.id,campaign:id,email:entry.email,buyer:sale.buyerRef,
    ref:sale.ref,matched:true,paidAt:stamp(0),historyChecked:true,evidence:'Paid history report 1'});
  const after = await state();
  assert.equal(after.sources.find(s=>s.campaign===id&&s.source==='reel-link').paid,1);
  assert.equal(after.sources.find(s=>s.campaign===id&&s.source==='reel-qr').paid,0);
});

test('link errors identify the right field and never reserve stock on failure', async () => {
  const {owner, action, state} = await fixture();
  await action(owner,'stock.adjust',{sku:'holder',delta:2,ref:'extra',reason:'Additional supply'});
  const data = campaign({id:'different',gifts:[{sku:'holder',qty:1}]});
  for(const [changes,message] of [
    [{id:'Bad code'},/campaign code/i],
    [{sources:['ok','bad value']},/placement 2/i],
    [{sources:['qr','qr']},/duplicate placement/i],
    [{sources:[]},/placements/i],
    [{sources:undefined,extraLinks:'Facebook Live, facebook-live'},/duplicate placement/i],
    [{sources:undefined,extraLinks:'!!!'},/extra link 1/i],
    [{sources:undefined,extraLinks:'post,'.repeat(20)},/18 extra links/i],
  ]){
    const result = await action(owner,'campaign.create',{...data,...changes},400);
    assert.match(result.error,message);
  }
  const unchanged = await state();
  assert.equal(unchanged.campaigns.length,1);
  assert.equal(unchanged.stock.find(s=>s.sku==='holder').available,2);
});

test('only approved, stocked offers for official auction destinations can open',async()=>{
  const {owner,action,state,info}=await fixture();
  await action(owner,'stock.adjust',{sku:'holder',delta:2,ref:'extra',reason:'Additional supply'});
  const next={id:'second',gifts:[{sku:'holder',qty:1}]};
  for(const data of [{approved:false},{auctionUrl:'https://example.org/'},{sources:['repeat','repeat']},
    {deadline:stamp(-5000)},{gifts:[...next.gifts,...next.gifts]}])
    await action(owner,'campaign.create',campaign({...next,...data}),400);
  await action(owner,'giveaway.release',{id:info.gifts[0].id},404);
  await action(owner,'campaign.create',campaign({...next,terms:'Region A only.\nNo pickups.'}));
  assert.equal((await state()).campaigns.length,2);
  assert.equal((await state(owner,ship)).inventory.find(s=>s.sku==='holder').available,1);
});

test('reviews retain the placement, scrub declined contacts and release a choice without counting a false bid',async()=>{
  const {owner,action,state,enroll,call}=await fixture();
  const w=await enroll();
  await action(owner,'campaign.bid',{...w,bidAt:stamp(0),bidRef:'lot-4'});
  await action(owner,'campaign.decline',{...w,reason:'No qualifying bid or payment'},409);
  await action(owner,'campaign.decline',{...w,reason:'Identity mismatch'});
  const results=await state();
  assert.equal(results.queue[0].email,null);
  assert.equal(results.queue[0].fullName,null);
  const source=results.sources.find(s=>s.source==='reel-qr');
  assert.deepEqual([source.joined,source.bidders,source.waiting],[1,0,0]);
  assert.equal(results.campaigns[0].gifts[0].remaining,3);
  assert.equal((await (await call(landing)).json()).gifts[0].available,true);
});

test('staff switching desks preserves identity, a revoked invitation loses access and shipping gets only the show reminder',async()=>{
  const {owner,action,state,invite,call,enroll}=await fixture();
  const {jar,id}=await invite('office');
  const {jar:shipper}=await invite('shipping');
  await enroll();
  const r=await call(ship+'open/promotions',jar('shipping'));
  assert.equal(r.status,302);
  assert.equal(r.headers.get('Location'),'/promotions/');
  assert.equal((await state(jar)).actor.id,id);
  const packing=await state(shipper,ship);
  assert.deepEqual(packing.offerShows,['sale1']);
  assert.doesNotMatch(JSON.stringify(packing),/Test Person|buyer@example.org|reel-qr/);
  await action(owner,'access.revoke',{id});
  assert.equal((await call(promo+'state',jar('promotions'))).status,401);
  assert.equal((await call(ship+'state',jar('shipping'))).status,401);
});

test('expired campaign blocks intake, permits timely payment review and releases unused stock on close',async()=>{
  const {owner,action,state,enroll,db,call}=await fixture();
  const w=await enroll();
  await action(owner,'campaign.close',{campaign:'first'},409);
  db.prepare("UPDATE campaigns SET deadline=?").run(w.paidAt);
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal((await call(landing)).status,410);
  await action(owner,'campaign.close',{campaign:'first'},409);
  await action(owner,'order.save',sale);
  await action(owner,'campaign.winner',w);
  await action(owner,'campaign.close',{campaign:'first'});
  assert.equal((await state()).campaigns[0].held,0);
  assert.equal((await state(owner,ship)).inventory.find(i=>i.sku==='holder').available,2);
  assert.equal(db.prepare("SELECT count(*) n FROM enrollments WHERE email IS NOT NULL OR fullName IS NOT NULL").get().n,0);
});
