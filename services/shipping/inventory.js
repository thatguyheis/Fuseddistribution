import {appendFulfillmentLine, createPrizeOrder} from './orders.js';

const office = ['owner', 'admin', 'office'];
const warehouse = [...office, 'shipping'];
const staff = [...warehouse, 'host'];
const now = () => new Date().toISOString();
const rows = (sql, query, ...args) => sql.exec(query, ...args).toArray();
const first = (sql, query, ...args) => rows(sql, query, ...args)[0];

function fail(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}
function allow(actor, roles) {
  if (!roles.includes(actor.role)) fail('Your role cannot make this change.', 403);
}
function value(raw, label, max = 120, required = true) {
  if (raw == null && !required) return '';
  if (typeof raw !== 'string') fail('Enter a valid ' + label + '.');
  const result = raw.trim();
  if ((required && !result) || result.length > max || /[\x00-\x1f\x7f]/.test(result)) fail('Enter a valid ' + label + '.');
  return result;
}
function quantity(raw, label = 'quantity', min = 1, max = 100000) {
  if (raw == null || raw === '' || typeof raw === 'boolean') fail('Enter a valid ' + label + '.');
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) fail('Enter a valid ' + label + '.');
  return n;
}
function price(raw) {
  if (raw == null || raw === '') return null;
  const str = String(raw);
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(str)) fail('Enter a valid dollar price.');
  const [dollars, cents = ''] = str.split('.');
  return Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
}
function requireRecord(record, name) {
  if (!record) fail(name + ' could not be found.', 404);
  return record;
}

export function initInventory(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS inventory_items (
    sku TEXT PRIMARY KEY, name TEXT NOT NULL, bin TEXT NOT NULL, unitCents INTEGER,
    onHand INTEGER NOT NULL CHECK(onHand >= 0)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS inventory_adjustments (
    ref TEXT PRIMARY KEY, sku TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL,
    actor TEXT NOT NULL, at TEXT NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS inventory_reserves (
    id TEXT PRIMARY KEY, showId TEXT NOT NULL, sku TEXT NOT NULL, total INTEGER NOT NULL,
    released INTEGER NOT NULL DEFAULT 0, issued INTEGER NOT NULL DEFAULT 0,
    actor TEXT NOT NULL, at TEXT NOT NULL, UNIQUE(showId,sku)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS inventory_awards (
    id TEXT PRIMARY KEY, reserveId TEXT NOT NULL, showId TEXT NOT NULL,
    awardRef TEXT NOT NULL, winnerRef TEXT NOT NULL, qty INTEGER NOT NULL,
    status TEXT NOT NULL, orderId TEXT, actor TEXT NOT NULL, at TEXT NOT NULL,
    updatedBy TEXT, updatedAt TEXT, UNIQUE(showId,awardRef)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS inventory_offers (
    id TEXT PRIMARY KEY, orderId TEXT NOT NULL, offerRef TEXT NOT NULL UNIQUE,
    sku TEXT NOT NULL, qty INTEGER NOT NULL, unitCents INTEGER NOT NULL,
    permissionRef TEXT NOT NULL, cutoff TEXT NOT NULL, status TEXT NOT NULL,
    paymentRef TEXT UNIQUE, actor TEXT NOT NULL, at TEXT NOT NULL, updatedBy TEXT, updatedAt TEXT
  )`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS shipping_close_offers AFTER UPDATE OF status,settlement,buyerRef,due ON orders BEGIN
    UPDATE inventory_offers SET status='expired',updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
      updatedBy='Order update' WHERE orderId=NEW.id AND status='offered' AND
      (NEW.status<>'ready' OR NEW.settlement<>'paid' OR NEW.buyerRef<>OLD.buyerRef OR
      (NEW.due<>'' AND julianday(NEW.due)<julianday(cutoff))); END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS inventory_move_fulfillment AFTER UPDATE OF orderId ON lines
    WHEN NEW.orderId<>OLD.orderId BEGIN
      UPDATE inventory_awards SET orderId=NEW.orderId WHERE OLD.source='giveaway' AND OLD.orderId=orderId AND 'giveaway:' || id=OLD.lineRef;
      UPDATE inventory_offers SET orderId=NEW.orderId WHERE OLD.source='addon' AND OLD.orderId=orderId AND 'addon:' || id=OLD.lineRef;
    END`);
  sql.exec('CREATE INDEX IF NOT EXISTS stock_offers ON inventory_offers(sku,status,cutoff)');
}

const prizeStock = `SELECT r.*, (r.total-r.released-r.issued) held,
  (r.total-r.released-r.issued-COALESCE((SELECT SUM(a.qty) FROM inventory_awards a
  WHERE a.reserveId=r.id AND a.status='awarded'),0)) unassigned FROM (SELECT * FROM inventory_reserves WHERE showId NOT LIKE 'welcome:%') r`;
const stock = `SELECT i.*, i.onHand
  - COALESCE((SELECT SUM(r.total-r.released-r.issued) FROM inventory_reserves r WHERE r.sku=i.sku),0)
  - COALESCE((SELECT SUM(f.qty) FROM inventory_offers f JOIN orders o ON o.id=f.orderId
      WHERE f.sku=i.sku AND f.status='offered' AND f.cutoff>? AND o.status='ready' AND o.settlement='paid'),0) available
  FROM inventory_items i`;
const offerList = `SELECT f.*, CASE
  WHEN f.status='offered' AND (f.cutoff<=? OR o.status<>'ready' OR o.settlement<>'paid') THEN 'expired'
  ELSE f.status END displayStatus FROM inventory_offers f JOIN orders o ON o.id=f.orderId`;
export function inventoryState(sql, actor) {
  const ts = now();
  return {
    inventory: rows(sql, stock+' ORDER BY i.sku', ts),
    reserves: rows(sql, prizeStock+' ORDER BY r.at DESC'),
    awards: rows(sql, 'SELECT * FROM inventory_awards ORDER BY at DESC'),
    adjustments: warehouse.includes(actor.role) ? rows(sql, 'SELECT * FROM inventory_adjustments ORDER BY at DESC LIMIT 50') : [],
    offers: office.includes(actor.role) ? rows(sql, offerList+' ORDER BY f.at DESC', ts) : []
  };
}

export function findStock(sql, sku) {
  return requireRecord(first(sql, stock+' WHERE i.sku=?', now(), sku), 'Stock item');
}
function openOrder(sql, orderId) {
  const order = requireRecord(first(sql, 'SELECT * FROM orders WHERE id=?', orderId), 'Order');
  if (order.status !== 'ready') fail('This order has passed its packing cutoff.', 409);
  return order;
}
function stockSetup(sql, d, actor) {
  allow(actor, office);
  const sku = value(d.sku,'SKU',80), name = value(d.name,'item name'), bin = value(d.bin,'bin',80);
  const unitCents = price(d.price);
  sql.exec(`INSERT INTO inventory_items (sku,name,bin,unitCents,onHand) VALUES (?,?,?,?,0)
    ON CONFLICT(sku) DO UPDATE SET name=excluded.name, bin=excluded.bin, unitCents=excluded.unitCents`,
    sku,name,bin,unitCents);
  return {sku};
}
function adjust(sql, d, actor) {
  allow(actor, warehouse);
  const sku=value(d.sku,'SKU',80), ref=value(d.ref,'adjustment reference');
  const reason=value(d.reason,'reason',240), delta=quantity(d.delta,'signed quantity',-100000);
  if (!delta) fail('The adjustment must change stock.');
  const previous=first(sql,'SELECT * FROM inventory_adjustments WHERE ref=?',ref);
  if (previous) {
    if(previous.sku!==sku || previous.delta!==delta || previous.reason!==reason) fail('That adjustment reference is already in use.',409);
    return {ref};
  }
  const item=findStock(sql,sku);
  if(item.available+delta<0) fail('This adjustment would consume reserved stock.',409);
  sql.exec('INSERT INTO inventory_adjustments VALUES (?,?,?,?,?,?)',ref,sku,delta,reason,actor.name,now());
  sql.exec('UPDATE inventory_items SET onHand=onHand+? WHERE sku=?',delta,sku);
  return {ref};
}
function reserve(sql,d,actor) {
  allow(actor,warehouse);
  const sku=value(d.sku,'SKU',80), showId=value(d.showId,'show'), total=quantity(d.qty);
  requireRecord(first(sql,'SELECT id FROM shows WHERE id=?',showId),'Show');
  const prev=first(sql,'SELECT id,total FROM inventory_reserves WHERE showId=? AND sku=?',showId,sku);
  if(prev) {
    if(prev.total!==total) fail('This show already has a reservation for that SKU.',409);
    return {id:prev.id};
  }
  if(findStock(sql,sku).available<total) fail('Too few units available for that reservation.',409);
  const id=crypto.randomUUID();
  sql.exec('INSERT INTO inventory_reserves(id,showId,sku,total,actor,at) VALUES(?,?,?,?,?,?)',
    id,showId,sku,total,actor.name,now());
  return {id};
}
function recordAward(sql,d,actor) {
  allow(actor,staff);
  const reserveId=value(d.reserveId,'reservation'), awardRef=value(d.awardRef,'platform award reference'),
    winnerRef=value(d.winnerRef,'winner account reference',96), qty=quantity(d.qty,'quantity',1,9999);
  const r=requireRecord(first(sql,prizeStock+' WHERE r.id=?',reserveId),'Reservation');
  const prev=first(sql,'SELECT * FROM inventory_awards WHERE showId=? AND awardRef=?',r.showId,awardRef);
  if(prev) {
    if(prev.reserveId!==reserveId || prev.winnerRef!==winnerRef || prev.qty!==qty) fail('That award reference is already in use.',409);
    return {id:prev.id};
  }
  if(qty>r.unassigned) fail('There are too few unassigned prizes for this show.',409);
  const id=crypto.randomUUID();
  sql.exec(`INSERT INTO inventory_awards(id,reserveId,showId,awardRef,winnerRef,qty,status,actor,at)
    VALUES(?,?,?,?,?,?,'awarded',?,?)`,id,reserveId,r.showId,awardRef,winnerRef,qty,actor.name,now());
  return {id};
}
function awardAction(sql,d,actor,claim) {
  allow(actor,warehouse);
  const id=value(d.id,'award');
  const a=requireRecord(first(sql,'SELECT * FROM inventory_awards WHERE id=?',id),'Award');
  const status=claim?'issued':'unclaimed';
  if(a.status===status) return {id,orderId:a.orderId};
  if(a.status!=='awarded') fail('This award has already been closed.',409);
  const r=requireRecord(first(sql,prizeStock+' WHERE r.id=?',a.reserveId),'Reservation');
  let orderId=null;
  if(claim) {
    const show=requireRecord(first(sql,'SELECT * FROM shows WHERE id=?',r.showId),'Show');
    const item=findStock(sql,r.sku);
    if(d.orderId) {
      const o=openOrder(sql,value(d.orderId,'order'));
      if(!['prize','paid'].includes(o.settlement) || o.channel!==show.channel || o.showId!==show.id || o.buyerRef!==a.winnerRef) {
        fail('Select an eligible order for this show and the same winner.',409);
      }
      orderId=o.id;
    } else {
      orderId=createPrizeOrder(sql,{channel:show.channel,ref:a.id,buyerRef:a.winnerRef,showId:r.showId,due:''}).id;
    }
    appendFulfillmentLine(sql,{orderId,description:item.name,sku:item.sku,bin:item.bin,qty:a.qty,source:'giveaway',sourceKey:'giveaway:'+id},actor);
    sql.exec('UPDATE inventory_reserves SET issued=issued+? WHERE id=?',a.qty,r.id);
    sql.exec('UPDATE inventory_items SET onHand=onHand-? WHERE sku=?',a.qty,r.sku);
  }
  sql.exec('UPDATE inventory_awards SET status=?,orderId=?,updatedBy=?,updatedAt=? WHERE id=?',
    status,orderId,actor.name,now(),id);
  return {id,orderId};
}
// Sign up promotion: freebies given to new accounts. Stored as a promo "show" so the usual
// reserve, award and claim steps send each freebie to packing and take it out of stock.
function startPromo(sql,d,actor) {
  allow(actor,office);
  const name=value(d.name,'promotion name'), channel=value(d.channel,'sales channel',20);
  if(!['auction','whatnot','tiktok'].includes(channel)) fail('Choose a sales channel.');
  const sku=value(d.sku,'SKU',80), qty=quantity(d.qty,'freebie units');
  if(findStock(sql,sku).available<qty) fail('Too few units available for that promotion.',409);
  const id='signup-'+crypto.randomUUID().slice(0,8);
  sql.exec(`INSERT INTO shows(id,channel,name,host,cohosts,contact,kind) VALUES(?,?,?,?,'',?,'promo')`,
    id,channel,name,'New account sign ups',actor.name);
  const reserveId=crypto.randomUUID();
  sql.exec('INSERT INTO inventory_reserves(id,showId,sku,total,actor,at) VALUES(?,?,?,?,?,?)',reserveId,id,sku,qty,actor.name,now());
  return {id,reserveId};
}
function release(sql,d,actor) {
  allow(actor,warehouse);
  const id=value(d.id,'reservation'), r=requireRecord(first(sql,prizeStock+' WHERE r.id=?',id),'Reservation');
  sql.exec('UPDATE inventory_reserves SET released=released+? WHERE id=?',r.unassigned,id);
  return {id};
}
function offer(sql,d,actor) {
  allow(actor,office);
  const ref=value(d.offerRef,'offer reference'), orderId=value(d.orderId,'order'),
    sku=value(d.sku,'SKU',80), qty=quantity(d.qty,'quantity',1,9999), permissionRef=value(d.permissionRef,'contact permission reference');
  const cutoffDate=new Date(value(d.cutoff,'offer cutoff'));
  if(!Number.isFinite(+cutoffDate)) fail('Enter a valid cutoff.');
  const cutoff=cutoffDate.toISOString();
  const prev=first(sql,'SELECT * FROM inventory_offers WHERE offerRef=?',ref);
  if(prev) {
    if(prev.orderId!==orderId || prev.qty!==qty || prev.sku!==sku || prev.cutoff!==cutoff || prev.permissionRef!==permissionRef) fail('That offer reference is already in use.',409);
    return {id:prev.id};
  }
  const o=openOrder(sql,orderId);
  if(o.channel!=='auction' || o.settlement!=='paid' || !o.buyerRef) fail('Select a paid direct auction order with a verified buyer reference.',409);
  if(cutoff<=now() || (o.due && +cutoffDate>+new Date(o.due))) fail('Choose a future cutoff within the shipping deadline.');
  const item=findStock(sql,sku);
  if(item.unitCents==null || item.unitCents<1) fail('This SKU needs a catalog price.');
  if(item.available<qty) fail('Too few units available for this offer.',409);
  const id=crypto.randomUUID();
  sql.exec(`INSERT INTO inventory_offers(id,orderId,offerRef,sku,qty,unitCents,permissionRef,cutoff,status,actor,at)
    VALUES (?,?,?,?,?,?,?,?,'offered',?,?)`,id,orderId,ref,sku,qty,item.unitCents,permissionRef,cutoff,actor.name,now());
  return {id};
}
function finishOffer(sql,d,actor,paid) {
  allow(actor,office);
  const id=value(d.id,'offer'), f=requireRecord(first(sql,'SELECT * FROM inventory_offers WHERE id=?',id),'Offer');
  const receipt=paid?value(d.paymentRef,'paid receipt reference'):null;
  const status=paid?'paid':'declined';
  if(f.status===status && f.paymentRef===receipt) return {id};
  if(f.status!=='offered') fail('This offer has already been closed.',409);
  if(paid) {
    const o=openOrder(sql,f.orderId);
    if(o.channel!=='auction' || o.settlement!=='paid' || f.cutoff<=now() || (o.due && +new Date(o.due)<=Date.now())) {
      fail('The order or cutoff changed. Reconcile the receipt before arranging another shipment.',409);
    }
    if(first(sql,'SELECT id FROM inventory_offers WHERE paymentRef=?',receipt)) fail('This receipt already belongs to another offer.',409);
    const item=findStock(sql,f.sku);
    appendFulfillmentLine(sql,{orderId:f.orderId,description:item.name,sku:item.sku,bin:item.bin,qty:f.qty,source:'addon',sourceKey:'addon:'+id},actor);
    sql.exec('UPDATE inventory_items SET onHand=onHand-? WHERE sku=?',f.qty,item.sku);
  }
  sql.exec('UPDATE inventory_offers SET status=?,paymentRef=?,updatedBy=?,updatedAt=? WHERE id=?',status,receipt,actor.name,now(),id);
  return {id};
}
export function handleInventory(sql, action, data, actor) {
  switch(action) {
    case 'stock.save':return stockSetup(sql,data,actor);
    case 'stock.adjust':return adjust(sql,data,actor);
    case 'promo.start':return startPromo(sql,data,actor);
    case 'giveaway.reserve':return reserve(sql,data,actor);
    case 'giveaway.release':return release(sql,data,actor);
    case 'giveaway.award':return recordAward(sql,data,actor);
    case 'giveaway.claim':return awardAction(sql,data,actor,true);
    case 'giveaway.unclaimed':return awardAction(sql,data,actor,false);
    case 'addon.offer':return offer(sql,data,actor);
    case 'addon.paid':return finishOffer(sql,data,actor,true);
    case 'addon.decline':return finishOffer(sql,data,actor,false);
    default:return undefined;
  }
}
