import {appendFulfillmentLine,createShippingCase} from './orders.js';
import {findStock} from './inventory.js';
import qrcode from 'qrcode-generator';

const rows=(sql,q,...args)=>sql.exec(q,...args).toArray();
const one=(sql,q,...args)=>rows(sql,q,...args)[0];
const now=()=>new Date().toISOString();
const manage=actor=>['owner','admin'].includes(actor.role);
const review=actor=>manage(actor)||actor.role==='office';
export const canUsePromotions=actor=>review(actor)||actor.role==='stakeholder';
const slug=/^[a-z0-9][a-z0-9-]{1,39}$/;
const emailPattern=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const stateMessage='This promotion is unavailable. Check the link or contact the auction team.';
const day=86400000;

function fail(status,message){throw Object.assign(new Error(message),{status});}
function field(value,label,max=96){
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f\x7f]/.test(value))fail(400,'Check '+label+'.');
  return value.trim();
}
function time(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))fail(400,'Check the date and time.');
  return new Date(value).toISOString();
}

export function initPromotions(sql){
  for(const query of [
    `CREATE TABLE IF NOT EXISTS campaigns(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,showId TEXT NOT NULL,
      terms TEXT NOT NULL,auctionUrl TEXT NOT NULL,capacity INTEGER NOT NULL,created TEXT NOT NULL,deadline TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open')`,
    `CREATE TABLE IF NOT EXISTS campaign_gifts(id TEXT PRIMARY KEY,campaign TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,UNIQUE(campaign,sku))`,
    `CREATE TABLE IF NOT EXISTS placements(
      campaign TEXT NOT NULL,source TEXT NOT NULL,visits INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(campaign,source))`,
    `CREATE TABLE IF NOT EXISTS enrollments(
      id TEXT PRIMARY KEY,campaign TEXT NOT NULL,source TEXT NOT NULL,giftId TEXT NOT NULL,fullName TEXT,email TEXT COLLATE NOCASE,joined TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'pending',buyer TEXT COLLATE NOCASE,bidRef TEXT,bidAt TEXT,orderId TEXT,paidAt TEXT,
      evidence TEXT,lineId TEXT,reason TEXT,UNIQUE(campaign,email))`,
    'CREATE INDEX IF NOT EXISTS promo_choices ON enrollments(giftId,stage)',
    "CREATE UNIQUE INDEX IF NOT EXISTS first_gift_buyer ON enrollments(buyer) WHERE stage='issued'",
    "CREATE UNIQUE INDEX IF NOT EXISTS first_gift_parcel ON enrollments(orderId) WHERE stage='issued'",
    "CREATE UNIQUE INDEX IF NOT EXISTS bidder_per_sale ON enrollments(campaign,buyer) WHERE stage IN ('bid','issued')",
    `CREATE TABLE IF NOT EXISTS promotion_events(
      id INTEGER PRIMARY KEY,campaign TEXT NOT NULL,lead TEXT NOT NULL,action TEXT NOT NULL,
      actorId TEXT NOT NULL,actor TEXT NOT NULL,role TEXT NOT NULL,at TEXT NOT NULL)`,
    'CREATE TABLE IF NOT EXISTS promotion_rate(bucket TEXT PRIMARY KEY,untilMs INTEGER NOT NULL,hits INTEGER NOT NULL)',
    'CREATE INDEX IF NOT EXISTS promo_rate_expiry ON promotion_rate(untilMs)'
  ])sql.exec(query);
}
function log(sql,campaign,lead,action,actor){
  sql.exec('INSERT INTO promotion_events(campaign,lead,action,actorId,actor,role,at) VALUES(?,?,?,?,?,?,?)',
    campaign,lead,action,actor.id,actor.name,actor.role,now());
}
function getCampaign(sql,id){
  return one(sql,'SELECT * FROM campaigns WHERE id=?',field(id,'campaign',40))||fail(404,stateMessage);
}
function isOpen(c){return c.status==='open'&&now()<=c.deadline;}
function giftStock(sql,id){
  return rows(sql,`SELECT g.campaign,g.id,g.name,g.sku,r.total,r.issued,r.total-r.released-r.issued held,
    r.total-r.released-r.issued-(SELECT count(*) FROM enrollments e WHERE e.giftId=g.id AND e.stage IN ('pending','bid')) remaining
    FROM campaign_gifts g JOIN inventory_reserves r ON r.id=g.id WHERE g.campaign=? ORDER BY g.rowid`,id);
}
export function publicOffer(sql,id,source){
  const c=getCampaign(sql,id);
  if(!one(sql,'SELECT 1 FROM placements WHERE campaign=? AND source=?',id,source))fail(404,stateMessage);
  if(c.status==='paused'&&now()<=c.deadline)fail(410,'Enrollment is paused. Please check back later.');
  if(!isOpen(c))fail(410,'Enrollment for this offer has ended.');
  const gifts=giftStock(sql,id).map(({id,name,remaining})=>({id,name,available:remaining>0}));
  return {name:c.name,gifts,terms:c.terms,showId:c.showId,deadline:c.deadline,capacity:c.capacity,auctionUrl:c.auctionUrl};
}

// Count page loads separately from enrollments. A forwarded link keeps its placement.
export function recordVisit(sql,id,source){
  const offer=publicOffer(sql,id,source);
  if(!offer.gifts.some(g=>g.available))fail(410,'All enrollment spots have been taken.');
  sql.exec('UPDATE placements SET visits=visits+1 WHERE campaign=? AND source=?',id,source);
  return offer;
}
export function limitRequests(sql,bucket,limit){
  const stamp=Date.now();
  sql.exec('DELETE FROM promotion_rate WHERE untilMs<=?',stamp);
  sql.exec(`INSERT INTO promotion_rate VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1`,bucket,stamp+600000);
  if(one(sql,'SELECT hits FROM promotion_rate WHERE bucket=?',bucket).hits>limit)fail(429,'Please wait ten minutes and try again.');
}
export function enroll(sql,id,source,data){
  const offer=publicOffer(sql,id,source);
  const email=field(data?.email,'your auction email',254).toLowerCase();
  if(!emailPattern.test(email)||data.accept!==true||data.website)fail(400,'Check your email and accept the offer terms.');
  const lead=crypto.randomUUID();
  const fullName=field(data.fullName,'your name',100);
  const gift=offer.gifts.find(g=>g.id===data.giftId);
  if(!gift?.available)fail(409,'That item is unavailable. Refresh and choose an available item.');
  // The same browser response for new and repeated emails. Never expose a lookup by email.
  sql.exec(`INSERT INTO enrollments(id,campaign,source,email,joined,fullName,giftId) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(campaign,email) DO NOTHING`,lead,id,source,email,now(),fullName,gift.id);
  return {auctionUrl:offer.auctionUrl};
}

// Only Fused uses these URL segments. No code is sent to the auction site.
function campaignLinks(d){
  const id=d.id===undefined ? 'offer-'+crypto.randomUUID().replaceAll('-','').slice(0,16) : field(d.id,'campaign code',40);
  if(!slug.test(id))fail(400,'Check the campaign code. Start with a letter or number and use 2 to 40 lowercase letters, numbers or dashes.');
  // Preserve custom placements from older dashboards and existing integrations.
  const sources=d.sources===undefined ? ['reel-qr','reel-link'] : d.sources;
  if(!Array.isArray(sources)||!sources.length||sources.length>20)fail(400,'Choose 1 to 20 placements.');
  const placements=new Set();
  function add(value,label){
    if(typeof value!=='string'||!slug.test(value))fail(400,'Check '+label+'. Use 2 to 40 letters, numbers or dashes, starting with a letter or number.');
    if(placements.has(value))fail(400,'Duplicate placement at '+label+'. Give each link a different name. Reel QR and Reel Link are already included by default.');
    placements.add(value);
  }
  sources.forEach((value,i)=>add(value,'placement '+(i+1)));
  if(d.extraLinks!==undefined&&d.extraLinks!==''){
    if(typeof d.extraLinks!=='string'||d.extraLinks.length>800)fail(400,'Check the extra link names.');
    const extras=d.extraLinks.split(',').map(v=>v.trim()).filter(Boolean);
    if(extras.length>20-sources.length)fail(400,'Use at most '+(20-sources.length)+' extra links.');
    extras.forEach((name,i)=>{
      const value=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      add(value,'extra link '+(i+1));
    });
  }
  return {id,placements};
}

function create(sql,d,actor){
  const {id,placements}=campaignLinks(d);
  const name=field(d.name,'campaign name',80);
  const showId=field(d.showId,'auction ID');
  if(!Array.isArray(d.gifts)||d.gifts.length<1||d.gifts.length>3)fail(400,'Select one to three gifts.');
  const gifts=d.gifts.map(g=>{
    const sku=field(g?.sku,'stock code',80);
    if(!Number.isInteger(g.qty)||g.qty<1||g.qty>1000)fail(400,'Use a whole number of units per gift.');
    const item=findStock(sql,sku);
    if(item.available<g.qty)fail(409,'There is not enough available stock for '+sku+'.');
    return {sku,qty:g.qty,name:item.name};
  });
  if(new Set(gifts.map(g=>g.sku)).size!==gifts.length)fail(400,'Use a different stock item for each choice.');
  const capacity=gifts.reduce((sum,g)=>sum+g.qty,0);
  const terms=field(typeof d.terms==='string'?d.terms.replace(/\r?\n/g,' '):d.terms,'offer terms',600),deadline=time(d.deadline);
  if(!Number.isInteger(capacity)||capacity<1||capacity>1000||deadline<=now()||Date.parse(deadline)>Date.now()+day*180)
    fail(400,'Set 1 to 1,000 places and a future deadline within 180 days.');
  if(d.approved!==true)fail(400,'Confirm the auction team approved these terms and the gift.');
  if(one(sql,'SELECT id FROM campaigns WHERE id=?',id))fail(409,'That campaign code has already been used.');
  if(!one(sql,"SELECT id FROM shows WHERE id=? AND channel='auction' AND kind='show'",showId))fail(409,'Choose a direct auction in Shows & hosts.');
  const auctionUrl=field(d.auctionUrl,'auction link',350);
  if(!/^https:\/\/auctions\.coinssince1994\.com\/[a-zA-Z0-9_/-]*$/.test(auctionUrl))fail(400,'Use an official auctions.coinssince1994.com link without tracking parameters.');
  const created=now();
  sql.exec(`INSERT INTO campaigns(id,name,showId,terms,auctionUrl,capacity,created,deadline)
    VALUES(?,?,?,?,?,?,?,?)`,id,name,showId,terms,auctionUrl,capacity,created,deadline);
  for(const gift of gifts){
    const reserveId=crypto.randomUUID();
    sql.exec('INSERT INTO inventory_reserves(id,showId,sku,total,actor,at) VALUES(?,?,?,?,?,?)',reserveId,'welcome:'+reserveId,gift.sku,gift.qty,actor.name,created);
    sql.exec('INSERT INTO campaign_gifts(id,campaign,sku,name) VALUES(?,?,?,?)',reserveId,id,gift.sku,gift.name);
  }
  for(const source of placements)sql.exec('INSERT INTO placements(campaign,source) VALUES(?,?)',id,source);
  log(sql,id,'','Opened enrollment',actor);
  return {id};
}

export function handlePromotions(sql,action,d,actor){
  if(!action.startsWith('campaign.'))return;
  if(!review(actor))fail(403,'Promotion review access is required.');
  if(['campaign.create','campaign.pause','campaign.resume','campaign.close'].includes(action)&&!manage(actor))
    fail(403,'Only leadership can manage campaigns.');
  if(action==='campaign.create')return create(sql,d,actor);
  const c=getCampaign(sql,d.campaign);
  if(c.status==='closed')fail(409,'This campaign is closed.');
  if(action==='campaign.pause'||action==='campaign.resume'){
    const status=action==='campaign.pause'?'paused':'open';
    if(status==='open'&&c.deadline<=now())fail(409,'The payment deadline has passed.');
    sql.exec('UPDATE campaigns SET status=? WHERE id=?',status,c.id);
    log(sql,c.id,'',status==='open'?'Resumed enrollment':'Paused enrollment',actor);
    return {id:c.id};
  }
  if(action==='campaign.close'){
    if(c.deadline>now()||one(sql,"SELECT 1 FROM enrollments WHERE campaign=? AND stage IN ('pending','bid')",c.id))
      fail(409,'Wait until the payment deadline and finish every review first.');
    sql.exec("UPDATE campaigns SET status='closed' WHERE id=?",c.id);
    sql.exec('UPDATE inventory_reserves SET released=total-issued WHERE id IN (SELECT id FROM campaign_gifts WHERE campaign=?)',c.id);
    sql.exec('UPDATE enrollments SET email=NULL,fullName=NULL WHERE campaign=?',c.id);
    log(sql,c.id,'','Closed and removed names and emails',actor);
    return {id:c.id};
  }
  let e=one(sql,'SELECT * FROM enrollments WHERE campaign=? AND id=?',c.id,field(d.id,'entry'));
  if(!e||!['pending','bid'].includes(e.stage))fail(409,'Choose an entry awaiting review.');
  if(action==='campaign.decline'){
    const reason=field(d.reason,'review reason');
    if(!['Prior purchase','Duplicate account','No qualifying bid or payment','Withdrawn','Identity mismatch','Invalid signup'].includes(reason))fail(400,'Choose a reason.');
    if(reason==='No qualifying bid or payment'&&c.deadline>now())fail(409,'The customer still has time to pay.');
    sql.exec("UPDATE enrollments SET stage='declined',reason=?,email=NULL,fullName=NULL WHERE id=?",reason,e.id);
    log(sql,c.id,e.id,'Declined · '+reason,actor);
    return {id:e.id};
  }
  if(action==='campaign.bid'||action==='campaign.winner'){
    if(e.stage!=='pending'||d.matched!==true||!e.email||field(d.email,'auction email',254).toLowerCase()!==e.email)
      fail(409,'Match the registered auction email to this entry before confirming a bid.');
    const buyer=field(d.buyer,'buyer reference');
    const winning=action==='campaign.winner';
    const bidRef=winning?'Paid invoice '+field(d.ref,'order reference',120):field(d.bidRef,'bid reference');
    const bidAt=winning?time(d.paidAt):time(d.bidAt);
    if(bidAt<e.joined||bidAt>c.deadline||bidAt>now())fail(409,'The qualifying bid must follow enrollment and fall within the offer period.');
    if(one(sql,"SELECT 1 FROM enrollments WHERE buyer=? AND (stage='issued' OR (campaign=? AND stage='bid'))",buyer,c.id))
      fail(409,'This account already has a bid in review or a first purchase gift.');
    sql.exec("UPDATE enrollments SET stage='bid',buyer=?,bidRef=?,bidAt=? WHERE id=?",buyer,bidRef,winning?null:bidAt,e.id);
    log(sql,c.id,e.id,winning?'Matched paid winner':'Matched account and bid',actor);
    if(!winning)return {id:e.id};
    e={...e,stage:'bid',buyer,bidAt};
  }
  if(!['campaign.issue','campaign.winner'].includes(action))fail(400,'Unknown promotion action.');
  if(e.stage!=='bid'||d.historyChecked!==true)fail(409,'Verify the bid and the complete purchase history first.');
  const paidAt=time(d.paidAt),evidence=field(d.evidence,'purchase history reference',120);
  if(paidAt<e.bidAt||paidAt>now()||paidAt>c.deadline)fail(409,'Payment must follow the bid and meet the offer deadline.');
  const order=one(sql,`SELECT * FROM orders WHERE channel='auction' AND ref=? AND showId=? AND buyerRef=?
    AND settlement='paid' AND status='ready' AND EXISTS(SELECT 1 FROM lines WHERE orderId=orders.id AND source='sale')`,
    field(d.ref,'paid order reference',120),c.showId,e.buyer);
  if(!order)fail(409,'Match a paid auction order for this buyer and sale before packing.');
  if(one(sql,"SELECT 1 FROM cases WHERE orderId=? AND status='open' AND blocking=1",order.id))fail(409,'Resolve the shipping hold before issuing the gift.');
  if(one(sql,"SELECT 1 FROM enrollments WHERE stage='issued' AND (buyer=? OR orderId=?)",e.buyer,order.id))
    fail(409,'This buyer or parcel has already received a first purchase gift.');
  if(one(sql,`SELECT 1 FROM orders WHERE channel='auction' AND buyerRef=? COLLATE NOCASE AND settlement='paid'
    AND id<>? AND EXISTS(SELECT 1 FROM lines WHERE orderId=orders.id AND source='sale')`,e.buyer,order.id))
    fail(409,'Another paid order exists for this account. Reconcile the history before fulfillment.');
  const gift=one(sql,'SELECT * FROM campaign_gifts WHERE id=? AND campaign=?',e.giftId,c.id);
  const stock=findStock(sql,gift.sku);
  if(!one(sql,'SELECT 1 FROM inventory_reserves WHERE id=? AND total>released+issued',gift.id)||stock.onHand<1)
    fail(409,'Check reserved stock before fulfillment.');
  const lineId=appendFulfillmentLine(sql,{orderId:order.id,source:'welcome',sourceKey:'welcome:'+e.id,
    description:gift.name,qty:1,sku:gift.sku,bin:stock.bin},actor);
  sql.exec('UPDATE inventory_items SET onHand=onHand-1 WHERE sku=?',gift.sku);
  sql.exec('UPDATE inventory_reserves SET issued=issued+1 WHERE id=?',gift.id);
  sql.exec("UPDATE enrollments SET stage='issued',orderId=?,paidAt=?,lineId=?,evidence=? WHERE id=?",order.id,paidAt,lineId,evidence,e.id);
  log(sql,c.id,e.id,'Verified first payment and added to packing',actor);
  return {id:e.id,orderId:order.id};
}

// A corrected settlement must never send the gift to another account. A changed
// parcel after carrier handoff is already routed to a case by applySale.
export function reconcilePromotions(sql,actor){
  const changed=rows(sql,`SELECT e.id,e.campaign,e.orderId,e.lineId,g.sku,g.id reserveId,c.status
    FROM enrollments e JOIN campaigns c ON c.id=e.campaign JOIN campaign_gifts g ON g.id=e.giftId JOIN orders o ON o.id=e.orderId
    WHERE e.stage='issued' AND o.status IN ('ready','packed') AND
    (o.buyerRef<>e.buyer OR o.settlement<>'paid' OR o.showId<>c.showId)`);
  for(const e of changed){
    sql.exec("DELETE FROM lines WHERE id=? AND source='welcome' AND orderId=?",e.lineId,e.orderId);
    sql.exec('UPDATE inventory_items SET onHand=onHand+1 WHERE sku=?',e.sku);
    sql.exec('UPDATE inventory_reserves SET issued=issued-1,released=released+? WHERE id=?',Number(e.status==='closed'),e.reserveId);
    sql.exec("UPDATE enrollments SET stage='reversed',reason='Settlement changed' WHERE id=?",e.id);
    createShippingCase(sql,{orderId:e.orderId,kind:'packing',owner:'Data entry',blocking:true,due:now(),
      detail:'First purchase gift removed after a settlement correction. Check the parcel for '+e.sku+'.',
      nextAction:'Return any picked gift to its bin and reconcile eligibility before dispatch.'},actor);
    log(sql,e.campaign,e.id,'Reversed after settlement correction',actor);
  }
}
export function promotionState(sql,actor){
  if(!canUsePromotions(actor))fail(403,'Promotion access is required.');
  const campaigns=rows(sql,'SELECT id,name,showId,deadline,status,capacity,created FROM campaigns ORDER BY created DESC');
  for(const c of campaigns){
    const gifts=giftStock(sql,c.id);
    c.gifts=gifts.map(({name,total,held,issued,remaining})=>({name,total,held,issued,remaining}));
    c.held=gifts.reduce((n,g)=>n+g.held,0);
    c.issued=gifts.reduce((n,g)=>n+g.issued,0);
  }
  const sources=rows(sql,`SELECT p.campaign,p.source,p.visits,count(e.id) AS joined,
    count(DISTINCT CASE WHEN e.stage IN ('bid','issued','reversed') THEN e.buyer END) AS bidders,sum(CASE WHEN e.stage='issued' THEN 1 ELSE 0 END) AS paid,
    sum(CASE WHEN e.stage='issued' AND l.picked=1 THEN 1 ELSE 0 END) AS picked,
    sum(CASE WHEN e.stage='issued' AND o.status IN ('dispatched','delivered') THEN 1 ELSE 0 END) AS shipped,
    sum(CASE WHEN e.stage IN ('pending','bid') THEN 1 ELSE 0 END) AS waiting,
    sum(CASE WHEN e.stage='reversed' THEN 1 ELSE 0 END) AS reversed
    FROM placements p LEFT JOIN enrollments e ON e.campaign=p.campaign AND e.source=p.source
    LEFT JOIN orders o ON e.orderId=o.id LEFT JOIN lines l ON e.lineId=l.id GROUP BY p.campaign,p.source ORDER BY p.source`);
  const state={campaigns,sources,asOf:now()};
  if(!review(actor))return state;
  state.queue=rows(sql,`SELECT e.*,g.name AS gift,o.ref,o.status AS parcel,l.picked FROM enrollments e
    LEFT JOIN orders o ON o.id=e.orderId LEFT JOIN lines l ON e.lineId=l.id
    JOIN campaigns c ON c.id=e.campaign JOIN campaign_gifts g ON g.id=e.giftId WHERE c.status<>'closed' ORDER BY e.joined`);
  state.events=rows(sql,'SELECT * FROM promotion_events ORDER BY id DESC LIMIT 300');
  state.offers=rows(sql,'SELECT id,terms,auctionUrl FROM campaigns');
  if(manage(actor)){
    state.shows=rows(sql,"SELECT id,name FROM shows WHERE channel='auction' AND kind='show' ORDER BY name");
    state.stock=rows(sql,'SELECT sku,name FROM inventory_items ORDER BY name').map(i=>({...i,available:findStock(sql,i.sku).available}));
  }
  return state;
}
export function qrResponse(sql,id,source,actor,origin){
  if(!review(actor))fail(403,'Campaign staff access is required.');
  publicOffer(sql,id,source);
  const qr=qrcode(0,'M');
  qr.addData(origin+'/welcome/'+id+'/'+source);
  qr.make();
  return new Response(qr.createSvgTag(16,64),{headers:{'Content-Type':'image/svg+xml','Content-Disposition':'inline; filename="'+id+'-'+source+'.svg"'}});
}
