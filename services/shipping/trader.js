// Fused Trader Dashboard: spot-based quotes, a separate trader bullion inventory,
// and add-on sales that reach the shipping packing list once payment is confirmed.
import {appendFulfillmentLine} from './orders.js';

// Fine metal content per coin in troy ounces (standard published weights).
export const bullion = [
  {key:'ag-1oz', metal:'silver', name:'1 oz silver (Eagle, round, bar)', ozt:1},
  {key:'ag-dollar', metal:'silver', name:'Morgan or Peace dollar (90%)', ozt:0.7734},
  {key:'ag-half90', metal:'silver', name:'Half dollar, 90% (Walking, Franklin, 1964 Kennedy)', ozt:0.3617},
  {key:'ag-half40', metal:'silver', name:'Kennedy half, 40% (1965 to 1970)', ozt:0.1479},
  {key:'ag-quarter90', metal:'silver', name:'Quarter, 90% (1964 and earlier)', ozt:0.1808},
  {key:'ag-dime90', metal:'silver', name:'Dime, 90% (Mercury, Roosevelt 1964 and earlier)', ozt:0.0723},
  {key:'ag-warnickel', metal:'silver', name:'War nickel, 35% (1942 to 1945)', ozt:0.05626},
  {key:'ag-face90', metal:'silver', name:'$1 face value of 90% silver coins', ozt:0.715},
  {key:'au-1oz', metal:'gold', name:'1 oz gold (Eagle, Buffalo, Maple Leaf)', ozt:1},
  {key:'au-half', metal:'gold', name:'1/2 oz gold Eagle', ozt:0.5},
  {key:'au-quarter', metal:'gold', name:'1/4 oz gold Eagle', ozt:0.25},
  {key:'au-tenth', metal:'gold', name:'1/10 oz gold Eagle', ozt:0.1},
  {key:'au-double-eagle', metal:'gold', name:'$20 Double Eagle (Liberty, Saint-Gaudens)', ozt:0.9675},
  {key:'au-eagle10', metal:'gold', name:'$10 gold Eagle (pre-1933)', ozt:0.48375},
  {key:'au-half-eagle5', metal:'gold', name:'$5 gold Half Eagle (pre-1933)', ozt:0.24187}
];
const coins = new Map(bullion.map(c=>[c.key,c]));
const traders = ['owner','admin','trader'];
const payments = ['owner','admin','office'];
const now = () => new Date().toISOString();
const rows = (sql,query,...args) => sql.exec(query,...args).toArray();
const first = (sql,query,...args) => rows(sql,query,...args)[0];

function fail(message,status=400) {throw Object.assign(new Error(message),{status});}
function allow(actor,roles) {if (!roles.includes(actor.role)) fail('Your role cannot make this change.',403);}
function text(value,label,max,required=false) {
  if (value==null) value='';
  if (typeof value!=='string') fail('Enter a valid '+label+'.');
  const result=value.trim();
  if ((required && !result) || result.length>max || /[\x00-\x1f\x7f]/.test(result)) fail('Enter a valid '+label+'.');
  return result;
}
function whole(value,label,min,max) {
  const n=Number(value);
  if (!Number.isInteger(n) || n<min || n>max) fail('Enter a valid '+label+'.');
  return n;
}
function coin(key) {return coins.get(key) || fail('Choose a coin from the list.');}

export function initTrader(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS trader_stock(
    coinKey TEXT PRIMARY KEY, onHand INTEGER NOT NULL DEFAULT 0, bin TEXT NOT NULL DEFAULT '',
    updatedBy TEXT NOT NULL, updatedAt TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS trader_sales(
    id TEXT PRIMARY KEY, orderId TEXT NOT NULL, coinKey TEXT NOT NULL, qty INTEGER NOT NULL,
    unitCents INTEGER NOT NULL, spotCents INTEGER NOT NULL, premiumBp INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, paymentRef TEXT UNIQUE,
    actor TEXT NOT NULL, at TEXT NOT NULL, updatedBy TEXT, updatedAt TEXT)`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS trader_move_fulfillment AFTER UPDATE OF orderId ON lines
    WHEN OLD.source='addon' AND NEW.orderId<>OLD.orderId BEGIN
      UPDATE trader_sales SET orderId=NEW.orderId WHERE OLD.orderId=orderId AND 'trader:' || id=OLD.lineRef;
    END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS trader_buyer_change AFTER UPDATE OF buyerRef ON orders
    WHEN NEW.buyerRef<>OLD.buyerRef BEGIN
      UPDATE trader_sales SET status='expired',updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updatedBy='Buyer correction'
        WHERE orderId=NEW.id AND status='offered';
    END`);
  sql.exec('CREATE INDEX IF NOT EXISTS trader_sales_by_order ON trader_sales(orderId,status)');
}

// Units promised to a buyer but not yet paid are held back from the available count.
const stockQuery = `SELECT s.*, s.onHand - COALESCE((SELECT SUM(t.qty) FROM trader_sales t
  WHERE t.coinKey=s.coinKey AND t.status='offered'),0) AS available FROM trader_stock s`;

export function traderState(sql,actor) {
  const sales=rows(sql,'SELECT * FROM trader_sales ORDER BY at DESC LIMIT 300');
  if (traders.includes(actor.role)) return {bullion,traderStock:rows(sql,stockQuery),traderSales:sales};
  // Data entry confirms payments; shipping sees what is coming for each parcel.
  if (['office','shipping'].includes(actor.role)) return {bullion,traderStock:[],traderSales:sales};
  return {bullion,traderStock:[],traderSales:[]};
}

function openOrder(sql,orderId) {
  const order=first(sql,'SELECT * FROM orders WHERE id=?',text(orderId,'order',100,true));
  if (!order) fail('Order not found.',404);
  if (order.channel!=='auction' || order.settlement!=='paid' || !order.buyerRef) fail('Choose a paid live auction order with a buyer reference.',409);
  if (!['ready','packed'].includes(order.status)) fail('This parcel has already shipped. Add-ons must go in an open parcel.',409);
  return order;
}

export function handleTrader(sql,action,data,actor) {
  if (!action.startsWith('trader.')) return undefined;
  const at=now();
  if (action==='trader.stock') {
    allow(actor,traders);
    const c=coin(data.coinKey), onHand=whole(data.onHand,'quantity on hand',0,1000000), bin=text(data.bin,'bin',80);
    const held=first(sql,"SELECT COALESCE(SUM(qty),0) n FROM trader_sales WHERE coinKey=? AND status='offered'",c.key).n;
    if (onHand<held) fail(held+' of these are promised to buyers awaiting payment. On hand cannot be lower than that.',409);
    sql.exec(`INSERT INTO trader_stock(coinKey,onHand,bin,updatedBy,updatedAt) VALUES(?,?,?,?,?)
      ON CONFLICT(coinKey) DO UPDATE SET onHand=excluded.onHand,bin=excluded.bin,updatedBy=excluded.updatedBy,updatedAt=excluded.updatedAt`,
      c.key,onHand,bin,actor.name,at);
    return {id:c.key};
  }
  if (action==='trader.sale') {
    allow(actor,traders);
    const c=coin(data.coinKey), order=openOrder(sql,data.orderId);
    const qty=whole(data.qty,'quantity',1,9999), unitCents=whole(data.unitCents,'sale price',1,100000000);
    const spotCents=whole(data.spotCents,'spot price',1,100000000), premiumBp=whole(data.premiumBp,'percent over spot',-10000,100000);
    const note=text(data.note,'note',300);
    const stock=first(sql,stockQuery+' WHERE s.coinKey=?',c.key);
    if (!stock || stock.available<qty) fail('Only '+(stock?.available || 0)+' of this coin are available in trader inventory.',409);
    const id=crypto.randomUUID();
    sql.exec(`INSERT INTO trader_sales(id,orderId,coinKey,qty,unitCents,spotCents,premiumBp,note,status,actor,at)
      VALUES(?,?,?,?,?,?,?,?,'offered',?,?)`,id,order.id,c.key,qty,unitCents,spotCents,premiumBp,note,actor.name,at);
    return {id,orderId:order.id};
  }
  const id=text(data.id,'sale',100,true);
  const sale=first(sql,'SELECT * FROM trader_sales WHERE id=?',id) || fail('Sale not found.',404);
  if (action==='trader.paid') {
    allow(actor,payments);
    const paymentRef=text(data.paymentRef,'payment receipt reference',120,true);
    if (sale.status==='paid' && sale.paymentRef===paymentRef) return {id};
    if (sale.status!=='offered') fail('This sale has already been closed.',409);
    if (first(sql,'SELECT id FROM trader_sales WHERE paymentRef=?',paymentRef)) fail('This receipt already belongs to another sale.',409);
    openOrder(sql,sale.orderId);
    const c=coin(sale.coinKey), stock=first(sql,'SELECT * FROM trader_stock WHERE coinKey=?',c.key);
    if (!stock || stock.onHand<sale.qty) fail('Trader inventory no longer has enough of this coin.',409);
    appendFulfillmentLine(sql,{orderId:sale.orderId,description:c.name,sku:'TRADER-'+c.key,bin:stock.bin,qty:sale.qty,source:'addon',sourceKey:'trader:'+id},actor);
    sql.exec('UPDATE trader_stock SET onHand=onHand-?,updatedBy=?,updatedAt=? WHERE coinKey=?',sale.qty,actor.name,at,c.key);
    sql.exec("UPDATE trader_sales SET status='paid',paymentRef=?,updatedBy=?,updatedAt=? WHERE id=?",paymentRef,actor.name,at,id);
    return {id,orderId:sale.orderId};
  }
  if (action==='trader.decline') {
    allow(actor,[...traders,...payments]);
    if (sale.status==='declined') return {id};
    if (sale.status!=='offered') fail('This sale has already been closed.',409);
    sql.exec("UPDATE trader_sales SET status='declined',updatedBy=?,updatedAt=? WHERE id=?",actor.name,at,id);
    return {id,orderId:sale.orderId};
  }
  fail('Unknown trader action.');
}
