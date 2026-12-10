import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {initOrders,handleOrders,ordersState,CSV_HEADER,createPrizeOrder,appendFulfillmentLine} from './orders.js';

import {initInventory,handleInventory,inventoryState} from './inventory.js';
import {initTrader,handleTrader,traderState} from './trader.js';

const office={name:'Office',role:'office'}, shipping={name:'Shipping',role:'shipping'}, host={name:'Live host',role:'host'};
const sale={channel:'auction',ref:'INV-1',lineRef:'1',description:'1921 dollar',settlement:'paid',qty:1};
const due='2026-12-08T16:00:00Z';
function desk() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(q,...args){const statement=db.prepare(q);const rows=statement.all(...args);return {toArray(){return rows;}};}};
  initOrders(sql);initInventory(sql);initTrader(sql);
  const act=(action,data,actor=office)=>{
    db.exec('BEGIN');
    try { const result=handleOrders(sql,action,data,actor) ?? handleInventory(sql,action,data,actor) ?? handleTrader(sql,action,data,actor);db.exec('COMMIT');return result; }
    catch(error){db.exec('ROLLBACK');throw error;}
  };
  return {act,sql,state:()=>ordersState(sql)};
}
test('import quoted settlement, reject duplicates and roll back incomplete imports',()=>{
  const {act,state}=desk();
  const csv=CSV_HEADER+'\r\nauction,INV-1,L1,"One, fine coin",2,paid,,,2026-12-08T16:00:00Z,SKU,102,B-1\r\n';
  assert.deepEqual(act('order.import',{csv}),{orders:1,lines:1});
  act('order.import',{csv});assert.equal(state().orders.length,1);assert.equal(state().lines.length,1);
  assert.equal(state().lines[0].description,'One, fine coin');
  assert.throws(()=>act('order.import',{csv:csv+csv.split('\r\n')[1]}),/duplicate/);
  const more=csv.replace('INV-1','INV-2')+'auction,INV-3,L2,New coin,1,paid,no-show,,,,,';
  assert.throws(()=>act('order.import',{csv:more}),/show/);assert.equal(state().orders.length,1);
  assert.throws(()=>act('order.import',{csv},host),/role/);
});
test('packing release requires valid settlement, picked lines and resolved holds; corrections reopen packed parcel',()=>{
  const {act,state}=desk();
  const {id}=act('order.save',{...sale,settlement:'unpaid'});const line=state().lines[0].id;
  assert.throws(()=>act('line.pick',{id:line,picked:true},shipping),/paid/);
  act('order.save',sale);
  assert.throws(()=>act('order.advance',{id,status:'packed'},shipping),/every packing/);
  act('line.pick',{id:line,picked:true},shipping);
  const issue=act('case.open',{orderId:id,kind:'clarification',owner:host.name,detail:'Slab mismatch',nextAction:'Read holder',due,blocking:true},shipping);
  assert.throws(()=>act('order.advance',{id,status:'packed'},shipping),/blocking/);
  assert.throws(()=>act('case.resolve',{id:issue.id,resolution:'Matched'}, {...host,name:'Other host'}),/assigned host/);
  act('case.resolve',{id:issue.id,resolution:'Read slab and matched'},host);act('order.advance',{id,status:'packed'},shipping);
  act('order.save',{...sale,qty:2});assert.equal(state().orders[0].status,'ready');assert.equal(state().lines[0].picked,0);
  act('line.pick',{id:line,picked:true},shipping);act('order.advance',{id,status:'packed'},shipping);
  act('order.save',{...sale,qty:2});assert.equal(state().orders[0].status,'packed');
  act('order.advance',{id,status:'dispatched',carrier:'FedEx',tracking:'10001'},shipping);
  act('order.tracking',{id,event:'exception',detail:'Address review'},shipping);
  assert.equal(state().trackingEvents.length,2);assert.equal(state().cases.filter(c=>c.kind==='carrier').length,1);
  act('order.save',{...sale,qty:8,settlement:'refunded'});assert.equal(state().lines[0].qty,2);
  assert.equal(state().cases.filter(c=>c.kind==='packing').length,1);
  act('order.save',{...sale,qty:8,settlement:'refunded'});assert.equal(state().cases.filter(c=>c.kind==='packing').length,1);
  act('order.tracking',{id,event:'delivered'},shipping);
  assert.equal(state().orders[0].status,'delivered');
});
test('prize and add-on lines are recorded once and packed orders return to the bench',()=>{
  const {act,state,sql}=desk();
  act('show.save',{id:'SHOW',name:'Monday live',channel:'whatnot',host:'Live host'});
  const prize={channel:'whatnot',showId:'SHOW',ref:'award-1',buyerRef:'winner1'};
  const o=createPrizeOrder(sql,prize);assert.equal(createPrizeOrder(sql,prize).id,o.id);
  assert.throws(()=>createPrizeOrder(sql,{...prize,buyerRef:'winner2'}),/already in use/);
  const item={source:'giveaway',sourceKey:'award1',description:'Coin capsule',qty:1,sku:'CAP',orderId:o.id};
  const id=appendFulfillmentLine(sql,item,office);
  assert.equal(appendFulfillmentLine(sql,item,office),id);
  act('line.pick',{id,picked:true},shipping);act('order.advance',{id:o.id,status:'packed'},shipping);
  const extra=appendFulfillmentLine(sql,{...item,source:'giveaway',sourceKey:'award2'},office);
  assert.equal(state().orders[0].status,'ready');assert.equal(state().lines.find(l=>l.id===extra).picked,0);
});

test('public packing references require the exact catalog sale and lot, with ambiguous lots omitted',()=>{
  const {act,state}=desk();
  act('show.save',{id:'12353',channel:'auction',name:'Auction',host:'Auctioneer'});
  act('show.save',{id:'marketplace',channel:'whatnot',name:'Whatnot',host:'Host'});
  act('order.save',{...sale,lineRef:'match',lot:'245',showId:'12353'});
  act('order.save',{...sale,lineRef:'leading-zero',lot:'0245',showId:'12353'});
  act('order.save',{...sale,lineRef:'ambiguous',lot:'840',showId:'12353'});
  act('order.save',{...sale,ref:'INV-2',lineRef:'no-show',lot:'245'});
  act('order.save',{...sale,channel:'whatnot',lineRef:'different-channel',lot:'245',showId:'marketplace'});
  const matched=state().lines.filter(l=>l.catalog);
  assert.equal(matched.length,1);
  assert.deepEqual(Object.keys(matched[0].catalog).sort(),['imageUrl','title','url']);
  assert.equal(matched[0].lineRef,'match');
  assert.equal(matched[0].catalog.url,'https://auctions.coinssince1994.com/lotview/12353/1948814/0');
  assert.equal(new URL(matched[0].catalog.imageUrl).origin,'https://cronimages.auction.io');
});

test('buyer changes keep paid extras and claimed prizes with their original recipient through repacking',()=>{
  const {act,state,sql}=desk(),owner={role:'owner',name:'Owner'};
  act('show.save',{id:'A',channel:'auction',name:'Morning sale',host:'Host A'});
  act('show.save',{id:'B',channel:'auction',name:'Evening sale',host:'Host B'});
  const original={...sale,showId:'A',buyerRef:'buyer-A'};
  const {id}=act('order.save',original);
  act('stock.save',{sku:'CAP',name:'Capsule',bin:'C',price:'2.00'});
  act('stock.adjust',{sku:'CAP',ref:'opening',reason:'Opening count',delta:10});
  const offer=act('addon.offer',{offerRef:'o',orderId:id,sku:'CAP',qty:2,permissionRef:'p',cutoff:new Date(Date.now()+600000).toISOString()});
  act('addon.paid',{id:offer.id,paymentRef:'R1'});
  const awardReserve=act('giveaway.reserve',{showId:'A',sku:'CAP',qty:1});
  const award=act('giveaway.award',{reserveId:awardReserve.id,winnerRef:'buyer-A',awardRef:'A1',qty:1},host);
  act('giveaway.claim',{id:award.id,orderId:id});
  act('trader.stock',{coinKey:'ag-dollar',onHand:3,bin:'T'},owner);
  const coin={orderId:id,coinKey:'ag-dollar',qty:1,unitCents:2999,spotCents:2200,premiumBp:400};
  const paid=act('trader.sale',coin,owner);act('trader.paid',{id:paid.id,paymentRef:'R2'},office);
  const pending=act('trader.sale',coin,owner);
  const extras=state().lines.filter(line=>line.source!=='sale').map(line=>line.id).sort();
  act('order.save',{...original,buyerRef:'buyer-B',showId:'B'});
  act('order.save',{...original,buyerRef:'buyer-C',showId:'B'});
  assert.equal(state().cases.length,1);
  const review=state().cases[0];
  assert.equal(review.previousBuyer,'buyer-A');assert.equal(review.blocking,1);
  for(const line of state().lines)act('line.pick',{id:line.id,picked:true},shipping);
  assert.throws(()=>act('order.advance',{id,status:'packed'},shipping),/blocking/);
  assert.throws(()=>act('order.tracking',{id,event:'label created',carrier:'Demo',tracking:'Demo'},shipping),/blocking/);
  assert.throws(()=>act('trader.paid',{id:pending.id,paymentRef:'late'},office),/already been closed/);
  const resolve={id:review.id,resolution:'Checked receipts and removed all three extras.'};
  assert.throws(()=>act('case.resolve',resolve),/Confirm the item/);
  assert.throws(()=>act('case.resolve',{...resolve,verifiedBuyer:'buyer-C',confirmBuyerReview:true}),/does not match/);
  const confirm={...resolve,verifiedBuyer:'buyer-A',confirmBuyerReview:true};
  assert.throws(()=>act('case.resolve',confirm,shipping),/role/);
  act('case.resolve',confirm);act('case.resolve',confirm);
  const snapshot=state(),separate=snapshot.orders.find(o=>o.id!==id);
  assert.equal(snapshot.orders.length,2);
  assert.equal(snapshot.cases[0].splitOrderId,separate.id);
  assert.deepEqual([separate.buyerRef,separate.showId,separate.settlement,separate.status,separate.carrier,separate.tracking],['buyer-A','A','paid','ready','','']);
  assert.deepEqual(snapshot.lines.filter(l=>l.orderId===separate.id).map(l=>l.id).sort(),extras);
  assert.deepEqual(snapshot.lines.filter(l=>l.orderId===id).map(l=>l.source),['sale']);
  assert.ok(snapshot.lines.every(l=>l.picked===0));
  for(const line of snapshot.lines.filter(l=>l.orderId===id))act('line.pick',{id:line.id,picked:true},shipping);
  act('order.advance',{id,status:'packed'},shipping);
  act('order.advance',{id,status:'dispatched',carrier:'Test',tracking:'Test'},shipping);
  const inventory=inventoryState(sql,office),trader=traderState(sql,owner);
  assert.equal(inventory.inventory[0].onHand,7);assert.equal(trader.traderStock[0].onHand,2);
  assert.equal(inventory.offers[0].orderId,separate.id);assert.equal(inventory.awards[0].orderId,separate.id);
  assert.equal(trader.traderSales.find(s=>s.id===paid.id).orderId,separate.id);
  act('addon.paid',{id:offer.id,paymentRef:'R1'});act('giveaway.claim',{id:award.id,orderId:id});act('trader.paid',{id:paid.id,paymentRef:'R2'});
  assert.equal(state().lines.length,4);
});

test('verifying a restored original buyer keeps the existing parcel; a hold applied after packing blocks its handoff',()=>{
  const {act,state,sql}=desk();
  const original={...sale,buyerRef:'original'},order=act('order.save',original);
  appendFulfillmentLine(sql,{orderId:order.id,source:'addon',sourceKey:'receipt',description:'Extra coin',qty:1},office);
  act('order.save',{...original,buyerRef:'changed'});act('order.save',original);
  const correction=state().cases[0];
  act('case.resolve',{id:correction.id,resolution:'Buyer confirmed on invoice.',verifiedBuyer:'original',confirmBuyerReview:true});
  assert.equal(state().orders.length,1);assert.equal(state().cases[0].splitOrderId,null);
  for(const line of state().lines)act('line.pick',{id:line.id,picked:true},shipping);
  act('order.advance',{id:order.id,status:'packed'},shipping);
  const hold=act('case.open',{orderId:order.id,kind:'packing',owner:'Bench',detail:'Customer requested review',nextAction:'Review',due,blocking:true},shipping);
  assert.throws(()=>act('order.advance',{id:order.id,status:'dispatched',carrier:'Test',tracking:'Test'},shipping),/blocking/);
  act('case.resolve',{id:hold.id,resolution:'Checked.'},shipping);
  act('order.advance',{id:order.id,status:'dispatched',carrier:'Test',tracking:'Test'},shipping);
  assert.equal(state().orders[0].status,'dispatched');
});
