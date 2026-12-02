import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initOrders,handleOrders,ordersState} from './orders.js';
import {initTrader,handleTrader,traderState,bullion} from './trader.js';

const owner={name:'Owner',role:'owner'}, trader={name:'Rae',role:'trader'}, office={name:'Office',role:'office'}, shipping={name:'Bench',role:'shipping'};
function store() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args) {const rows=db.prepare(query).all(...args);return {toArray:()=>rows};}};
  initOrders(sql);initTrader(sql);
  const act=(action,data,actor)=>{
    db.exec('BEGIN');
    try {const r=handleTrader(sql,action,data,actor) ?? handleOrders(sql,action,data,actor);db.exec('COMMIT');return r;}
    catch(error){db.exec('ROLLBACK');throw error;}
  };
  const order=(ref,extra={})=>act('order.save',{ref,channel:'auction',lineRef:'L1',description:'Auction lot',qty:1,settlement:'paid',buyerRef:'B-'+ref,...extra},office).id;
  return {sql,act,order};
}
const status=code=>error=>error.status===code;
const sale={coinKey:'ag-dollar',qty:2,unitCents:3652,spotCents:4293,premiumBp:1000};

test('coin list uses standard fine metal weights',()=>{
  const weights=Object.fromEntries(bullion.map(c=>[c.key,c.ozt]));
  assert.equal(weights['ag-dollar'],0.7734);assert.equal(weights['ag-dime90'],0.0723);assert.equal(weights['au-double-eagle'],0.9675);
  assert.equal(new Set(bullion.map(c=>c.key)).size,bullion.length);
});

test('trader sale holds stock, payment adds a packing line, inventory stays separate',()=>{
  const {sql,act,order}=store(), id=order('INV-1');
  assert.throws(()=>act('trader.stock',{coinKey:'ag-dollar',onHand:5,bin:'T1'},shipping),status(403));
  act('trader.stock',{coinKey:'ag-dollar',onHand:5,bin:'T1'},trader);
  assert.throws(()=>act('trader.sale',{...sale,orderId:id,qty:6},trader),status(409));
  const {id:saleId}=act('trader.sale',{...sale,orderId:id},trader);
  assert.equal(traderState(sql,trader).traderStock[0].available,3);
  assert.throws(()=>act('trader.stock',{coinKey:'ag-dollar',onHand:1,bin:'T1'},trader),status(409));
  // Shipping sees the pending sale; it is not on the packing list yet.
  assert.equal(traderState(sql,shipping).traderSales[0].status,'offered');
  assert.deepEqual(traderState(sql,shipping).traderStock,[]);
  assert.equal(ordersState(sql).lines.filter(l=>l.orderId===id).length,1);
  assert.throws(()=>act('trader.paid',{id:saleId,paymentRef:'R-1'},trader),status(403));
  act('trader.paid',{id:saleId,paymentRef:'R-1'},office);
  const lines=ordersState(sql).lines.filter(l=>l.orderId===id);
  assert.equal(lines.length,2);
  const addon=lines.find(l=>l.source==='addon');
  assert.equal(addon.qty,2);assert.equal(addon.bin,'T1');assert.match(addon.description,/Morgan/);
  const stock=traderState(sql,owner).traderStock[0];
  assert.equal(stock.onHand,3);assert.equal(stock.available,3);
  assert.deepEqual(act('trader.paid',{id:saleId,paymentRef:'R-1'},office),{id:saleId});
});

test('add-ons only go to paid, open live auction parcels; declines release stock',()=>{
  const {sql,act,order}=store();
  act('trader.stock',{coinKey:'au-1oz',onHand:2,bin:''},owner);
  const unpaid=order('INV-2',{settlement:'unpaid'}), whatnot=order('WN-1',{channel:'whatnot'}), noBuyer=order('INV-3',{buyerRef:''});
  for (const orderId of [unpaid,whatnot,noBuyer]) assert.throws(()=>act('trader.sale',{...sale,coinKey:'au-1oz',qty:1,orderId},trader),status(409));
  const id=order('INV-4');
  const {id:saleId}=act('trader.sale',{...sale,coinKey:'au-1oz',qty:2,orderId:id},trader);
  assert.equal(traderState(sql,trader).traderStock[0].available,0);
  act('trader.decline',{id:saleId},trader);
  assert.equal(traderState(sql,trader).traderStock[0].available,2);
  assert.throws(()=>act('trader.paid',{id:saleId,paymentRef:'R-9'},office),status(409));
  assert.throws(()=>act('trader.sale',{...sale,coinKey:'nope',orderId:id},trader),status(400));
});
