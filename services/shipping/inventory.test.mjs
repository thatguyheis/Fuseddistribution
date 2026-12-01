import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initOrders,ordersState,handleOrders} from './orders.js';
import {initInventory,inventoryState,handleInventory} from './inventory.js';

const host={role:'host',name:'Host'}, shipping={role:'shipping',name:'Packer'}, office={role:'office',name:'Office'};
const item={sku:'SLV',name:'Sleeve',bin:'B-03',price:'1.25'};
const stock={sku:'SLV',ref:'Opening count',reason:'Verified opening count',delta:8};
const sale={channel:'auction',showId:'show-a',ref:'invoice-1',buyerRef:'winner-a',settlement:'paid',
  description:'Lot 1',lineRef:'lot1',qty:1};
const offer={offerRef:'offer-1',sku:'SLV',qty:2,permissionRef:'consent-371',cutoff:new Date(Date.now()+3600000).toISOString()};
function desk(){
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args){const data=db.prepare(query).all(...args);return {toArray:()=>data};}};
  initOrders(sql);initInventory(sql);
  const act=(action,data,actor=office)=>{
    db.exec('BEGIN');
    try{const response=handleOrders(sql,action,data,actor)??handleInventory(sql,action,data,actor);db.exec('COMMIT');return response;}
    catch(e){db.exec('ROLLBACK');throw e;}
  };
  act('show.save',{id:'show-a',name:'Tuesday auction',channel:'auction',host:'Alex'});
  act('stock.save',item);act('stock.adjust',stock);
  return {act,sql,inv:(actor=office)=>inventoryState(sql,actor),orders:()=>ordersState(sql)};
}
test('prize reservations, releases, claims and retries reconcile to one packing line',()=>{
  const d=desk();d.act('stock.adjust',stock);assert.equal(d.inv().inventory[0].onHand,8);
  const r=d.act('giveaway.reserve',{sku:'SLV',showId:'show-a',qty:6});
  const award={reserveId:r.id,winnerRef:'winner-a',awardRef:'draw-1',qty:2};
  const a=d.act('giveaway.award',award,host);assert.deepEqual(d.act('giveaway.award',award,host),a);
  assert.throws(()=>d.act('stock.adjust',{...stock,ref:'missing',delta:-4},shipping),/reserved/);
  d.act('giveaway.release',{id:r.id});
  assert.equal(d.inv().inventory[0].available,6);
  const wrong=d.act('order.save',{...sale,buyerRef:'someone-else'});
  assert.throws(()=>d.act('giveaway.claim',{id:a.id,orderId:wrong.id}),/same winner/);
  assert.throws(()=>d.act('giveaway.claim',{id:a.id},host),/role/);
  const claim=d.act('giveaway.claim',{id:a.id},shipping);
  assert.deepEqual(d.act('giveaway.claim',{id:a.id},shipping),claim);
  assert.equal(d.orders().lines.filter(l=>l.source==='giveaway').length,1);
  assert.equal(d.orders().orders.find(o=>o.id===claim.orderId).settlement,'prize');
  const stockItem=d.inv().inventory[0];assert.equal(stockItem.onHand,6);assert.equal(stockItem.available,6);
});
test('confirmed direct-auction payments issue and reserve stock exactly once',()=>{
  const d=desk(),o=d.act('order.save',sale);
  const f=d.act('addon.offer',{...offer,orderId:o.id});
  assert.equal(d.inv().inventory[0].available,6);assert.equal(d.inv(shipping).offers.length,0);
  assert.throws(()=>d.act('addon.paid',{id:f.id,paymentRef:'receipt'},host),/role/);
  d.act('addon.paid',{id:f.id,paymentRef:'receipt'});d.act('addon.paid',{id:f.id,paymentRef:'receipt'});
  const line=d.orders().lines.find(l=>l.source==='addon');assert.equal(line.qty,2);assert.equal(line.picked,0);
  assert.equal(d.inv().inventory[0].onHand,6);assert.equal(d.inv().inventory[0].available,6);
  assert.throws(()=>d.act('order.advance',{id:o.id,status:'packed'},shipping),/packing/);
  const g=d.act('addon.offer',{...offer,offerRef:'offer-2',orderId:o.id});
  assert.throws(()=>d.act('addon.paid',{id:g.id,paymentRef:'receipt'}),/another offer/);
  d.act('addon.decline',g);assert.equal(d.inv().inventory[0].available,6);
});
test('marketplace and stale orders cannot accept add-ons and expired stock is reusable',()=>{
  const d=desk(),o=d.act('order.save',sale);
  const other=d.act('order.save',{...sale,channel:'tiktok',showId:''});
  assert.throws(()=>d.act('addon.offer',{...offer,orderId:other.id}),/direct auction/);
  assert.throws(()=>d.act('addon.offer',{...offer,orderId:o.id,cutoff:'2001-01-01T00:00:00Z'}),/future/);
  const f=d.act('addon.offer',{...offer,orderId:o.id});
  d.act('line.pick',{id:d.orders().lines.find(l=>l.orderId===o.id).id,picked:true},shipping);
  d.act('order.advance',{id:o.id,status:'packed'},shipping);
  assert.equal(d.inv().inventory[0].available,8);
  d.act('order.save',{...sale,description:'Corrected lot label'});
  assert.equal(d.inv().offers[0].displayStatus,'expired');
  assert.throws(()=>d.act('addon.paid',{id:f.id,paymentRef:'receipt'}),/closed/);
  assert.equal(d.inv().inventory[0].onHand,8);
});
