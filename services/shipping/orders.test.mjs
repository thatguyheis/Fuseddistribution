import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {initOrders,handleOrders,ordersState,CSV_HEADER,createPrizeOrder,appendFulfillmentLine} from './orders.js';

const office={name:'Office',role:'office'}, shipping={name:'Shipping',role:'shipping'}, host={name:'Live host',role:'host'};
const sale={channel:'auction',ref:'INV-1',lineRef:'1',description:'1921 dollar',settlement:'paid',qty:1};
const due='2026-12-08T16:00:00Z';
function desk() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(q,...args){const statement=db.prepare(q);const rows=statement.all(...args);return {toArray(){return rows;}};}};
  initOrders(sql);
  const act=(action,data,actor=office)=>{
    db.exec('BEGIN');
    try { const result=handleOrders(sql,action,data,actor);db.exec('COMMIT');return result; }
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
