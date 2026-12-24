import catalog from './catalog.json' with {type:'json'};

// Packing references from reviewed auction manifests. Each key occurs exactly once in its sale.
const packingReferences = new Map(catalog.map(({saleId,lotNumber,title,url,imageUrl}) => [saleId+'/'+lotNumber,{title,url,imageUrl}]));

export const CSV_HEADER = 'channel,ref,lineRef,description,qty,settlement,showId,buyerRef,due,sku,lot,bin';
const columns = CSV_HEADER.split(',');
const channels = ['auction', 'whatnot', 'tiktok'];
const settlements = ['paid', 'unpaid', 'pickup', 'void', 'refunded'];
const fulfillment = ['owner', 'admin', 'office', 'shipping'];
const administration = ['owner', 'admin', 'office'];

function fail(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}
function text(value, name, max = 140, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') fail(name + ' must be text.');
  const result = value.trim();
  if ((required && !result) || result.length > max || /[\x00-\x1f\x7f]/.test(result)) fail('Check ' + name + '.');
  return result;
}
function choice(value, allowed, field) {
  if (!allowed.includes(value)) fail('Choose a valid ' + field + '.');
  return value;
}
function permitted(actor, roles) {
  if (!roles.includes(actor?.role)) fail('Your role cannot perform this action.', 403);
}
function count(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 9999) fail('Quantity must be 1 to 9999.');
  return Number(value);
}
function date(value, required = false) {
  const result = text(value, 'deadline', 40, required);
  if (!result) return '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(result) || !Number.isFinite(Date.parse(result))) fail('Use a deadline with a time zone.');
  return new Date(result).toISOString();
}
function first(sql, query, ...args) {
  return sql.exec(query, ...args).toArray()[0];
}
function getOrder(sql, id) {
  const order = first(sql, 'SELECT * FROM orders WHERE id=?', text(id, 'order ID', 120, true));
  if (!order) fail('Order not found.', 404);
  return order;
}
function getShow(sql, showId, channel) {
  if (!showId) return;
  const show = first(sql, 'SELECT channel FROM shows WHERE id=?', showId);
  if (show?.channel !== channel) fail('Create or select a show for this sales channel first.');
}
function handedOff(order) {
  return ['dispatched','delivered'].includes(order.status);
}
function eligible(order) {
  if (!['paid','prize'].includes(order.settlement)) fail('Shipping requires a paid order or verified prize.', 409);
}
function noHolds(sql, order) {
  if (first(sql, "SELECT id FROM cases WHERE orderId=? AND status='open' AND blocking=1 LIMIT 1", order.id)) fail('Resolve the blocking case before releasing this parcel.', 409);
}
function readyToRelease(sql, order) {
  eligible(order);
  noHolds(sql, order);
  const result = first(sql, 'SELECT COUNT(*) AS total, COALESCE(SUM(picked),0) AS picked FROM lines WHERE orderId=?',order.id);
  if (!result.total || result.total !== result.picked) fail('Confirm every packing line before release.', 409);
}

export function initOrders(sql) {
  const schemas = [
    `CREATE TABLE IF NOT EXISTS shows(id TEXT PRIMARY KEY, channel TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, cohosts TEXT NOT NULL, contact TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, channel TEXT NOT NULL, ref TEXT NOT NULL, showId TEXT NOT NULL DEFAULT '', buyerRef TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '', settlement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready', carrier TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL DEFAULT '', UNIQUE(channel,ref))`,
    `CREATE TABLE IF NOT EXISTS lines(id TEXT PRIMARY KEY, orderId TEXT NOT NULL, source TEXT NOT NULL, lineRef TEXT NOT NULL, description TEXT NOT NULL, qty INTEGER NOT NULL, sku TEXT NOT NULL, lot TEXT NOT NULL DEFAULT '', bin TEXT NOT NULL DEFAULT '', picked INTEGER NOT NULL DEFAULT 0, UNIQUE(orderId,source,lineRef))`,
    `CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, orderId TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT NOT NULL, detail TEXT NOT NULL, nextAction TEXT NOT NULL, due TEXT NOT NULL, blocking INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolution TEXT NOT NULL DEFAULT '', createdBy TEXT NOT NULL, createdAt TEXT NOT NULL, resolvedBy TEXT NOT NULL DEFAULT '', resolvedAt TEXT NOT NULL DEFAULT '', caseKey TEXT)`,
    "CREATE UNIQUE INDEX IF NOT EXISTS open_source_case ON cases(orderId,caseKey) WHERE status='open' AND caseKey IS NOT NULL",
    'CREATE INDEX IF NOT EXISTS cases_by_order ON cases(orderId,status)',
    `CREATE TABLE IF NOT EXISTS buyer_reviews(caseId TEXT PRIMARY KEY REFERENCES cases(id), previousBuyer TEXT NOT NULL,
      previousShow TEXT NOT NULL, previousDue TEXT NOT NULL, splitOrderId TEXT REFERENCES orders(id))`,
    `CREATE TABLE IF NOT EXISTS trackingEvents(id TEXT PRIMARY KEY, orderId TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL, carrier TEXT NOT NULL, tracking TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy TEXT NOT NULL)`
  ];
  for (const schema of schemas) sql.exec(schema);
  // Sign up promotions are giveaway campaigns stored beside shows (kind 'promo').
  if (!sql.exec('PRAGMA table_info(shows)').toArray().some(c => c.name === 'kind')) sql.exec("ALTER TABLE shows ADD COLUMN kind TEXT NOT NULL DEFAULT 'show'");
}

export function ordersState(sql) {
  const orders = sql.exec("SELECT * FROM orders ORDER BY (due=''),due,ref").toArray();
  const sourceSales = new Map(orders.filter(o => o.channel === 'auction').map(o => [o.id,o.showId]));
  const lines = sql.exec('SELECT * FROM lines ORDER BY orderId,rowid').toArray();
  for (const line of lines) {
    if (line.source !== 'sale') continue;
    const reference = packingReferences.get(sourceSales.get(line.orderId)+'/'+line.lot);
    if (reference) line.catalog = reference;
  }
  return {
    shows: sql.exec('SELECT * FROM shows ORDER BY name,id').toArray(),
    orders, lines,
    cases: sql.exec(`SELECT c.*,b.previousBuyer,b.splitOrderId FROM cases c LEFT JOIN buyer_reviews b ON b.caseId=c.id
      ORDER BY c.status,c.due,c.createdAt`).toArray(),
    trackingEvents: sql.exec('SELECT * FROM trackingEvents ORDER BY createdAt DESC,rowid DESC').toArray()
  };
}

// Parse a bounded, normalized settlement CSV. Commas and escaped quotes are valid inside quoted fields.
function parseCSV(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 390000) fail('Upload a CSV up to 390,000 characters.');
  const input = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [], field = '', quoted = false, closedQuote = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closedQuote = true; }
    } else if (char === ',') {
      row.push(field); field = ''; closedQuote = false;
    } else if (char === '\n') {
      row.push(field);
      if (row.some(v => v.trim())) rows.push(row);
      row = []; field = ''; closedQuote = false;
    } else if (char === '"' && !field && !closedQuote) quoted = true;
    else if (closedQuote || char === '"') fail('Malformed quoted CSV field.');
    else field += char;
    if (rows.length > 501 || row.length > columns.length || field.length > 1000) fail('CSV exceeds the row, column or cell limit.');
  }
  if (quoted) fail('The CSV contains an unclosed quote.');
  row.push(field);
  if (row.some(v => v.trim())) rows.push(row);
  const headers = (rows.shift() || []).map(k => k.trim());
  if (rows.length < 1 || rows.length > 500) fail('Import 1 to 500 settlement lines at a time.');
  if (headers.length !== columns.length || !columns.every(k => headers.includes(k))) fail('Use the column names from the settlement template.');
  return rows.map((cells, index) => {
    if (cells.length !== headers.length) fail('Check the number of columns on row ' + (index+2) + '.');
    return Object.fromEntries(headers.map((header,j) => [header,cells[j]]));
  });
}

function parseSale(data) {
  const result = {
    channel: choice(data.channel,channels,'sales channel'), ref: text(data.ref,'order reference',96,true),
    settlement: choice(data.settlement,settlements,'settlement'), showId: text(data.showId,'show ID',96),
    buyerRef: text(data.buyerRef,'buyer reference',96), due: date(data.due), lineRef: text(data.lineRef,'source line reference',96,true),
    description: text(data.description,'item description',240,true), qty: count(data.qty), sku: text(data.sku,'SKU',96),
    lot: text(data.lot,'lot',80), bin: text(data.bin,'bin',80)
  };
  if (result.ref.toLowerCase().startsWith('prize:')) fail('The prize reference prefix is reserved.');
  return result;
}
function createOrder(sql, order) {
  const id = crypto.randomUUID();
  sql.exec('INSERT INTO orders(id,channel,ref,showId,buyerRef,due,settlement) VALUES(?,?,?,?,?,?,?)',
    id,order.channel,order.ref,order.showId,order.buyerRef,order.due,order.settlement);
  return id;
}
function changed(a,b,keys) {
  return keys.some(key => a[key] !== b[key]);
}
function caseRecord(sql, orderId, data, actor, caseKey = null) {
  if (caseKey) {
    const existing = first(sql,"SELECT id FROM cases WHERE orderId=? AND caseKey=? AND status='open'",orderId,caseKey);
    if (existing) return existing.id;
  }
  const id = crypto.randomUUID();
  sql.exec('INSERT INTO cases(id,orderId,kind,owner,detail,nextAction,due,blocking,createdBy,createdAt,caseKey) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    id,orderId,data.kind,data.owner,data.detail,data.nextAction,data.due,data.blocking?1:0,actor.name,new Date().toISOString(),caseKey);
  return id;
}
const orderFields = ['showId','buyerRef','due','settlement'];
const itemFields = ['description','qty','sku','lot','bin'];
function applySale(sql,row,actor) {
  getShow(sql,row.showId,row.channel);
  const order = first(sql,'SELECT * FROM orders WHERE channel=? AND ref=?',row.channel,row.ref);
  const id = order?.id || createOrder(sql,row);
  const line = first(sql,"SELECT * FROM lines WHERE orderId=? AND source='sale' AND lineRef=?",id,row.lineRef);
  const orderChanged = order && changed(order,row,orderFields);
  const lineChanged = !line || changed(line,row,itemFields);
  if (order && handedOff(order) && (orderChanged || lineChanged)) {
    // Physical packing history is immutable after handoff. Resolve differences from the source invoice.
    const mismatch = [row.lineRef,row.description,'qty '+row.qty,'lot '+row.lot,'SKU '+row.sku,'bin '+row.bin,'buyer '+row.buyerRef,'show '+row.showId,'due '+row.due,row.settlement].join(' · ');
    const correctionKey = 'settlement:'+row.lineRef;
    const existing = first(sql,"SELECT detail FROM cases WHERE orderId=? AND caseKey=? ORDER BY rowid DESC LIMIT 1",id,correctionKey);
    if (existing?.detail !== mismatch) {
      const caseId = caseRecord(sql,id,{kind:'packing',owner:'Data entry',detail:mismatch,nextAction:'Reconcile the corrected invoice with the dispatched parcel.',due:new Date().toISOString(),blocking:false},actor,correctionKey);
      sql.exec('UPDATE cases SET detail=? WHERE id=?',mismatch,caseId);
    }
    return id;
  }
  if (order && order.buyerRef!==row.buyerRef && first(sql,"SELECT id FROM lines WHERE orderId=? AND source IN ('addon','giveaway') LIMIT 1",id)) {
    const reviewId=caseRecord(sql,id,{
      kind:'packing',owner:'Data entry',blocking:true,due:new Date().toISOString(),
      detail:'The settlement changed the buyer on a parcel with a paid add-on or claimed prize.',
      nextAction:'Verify the original recipient and separate their items before releasing the corrected order.'
    },actor,'buyer-correction');
    // A second settlement correction must preserve the original recipient of the held items.
    sql.exec('INSERT INTO buyer_reviews(caseId,previousBuyer,previousShow,previousDue) VALUES(?,?,?,?) ON CONFLICT(caseId) DO NOTHING',
      reviewId,order.buyerRef,order.showId,order.due);
  }
  if (orderChanged) {
    sql.exec('UPDATE orders SET showId=?,buyerRef=?,due=?,settlement=? WHERE id=?',row.showId,row.buyerRef,row.due,row.settlement,id);
  }
  if (lineChanged) {
    const args = [row.description,row.qty,row.sku,row.lot,row.bin];
    if (line) sql.exec('UPDATE lines SET description=?,qty=?,sku=?,lot=?,bin=?,picked=0 WHERE id=?',...args,line.id);
    else sql.exec("INSERT INTO lines(id,orderId,source,lineRef,description,qty,sku,lot,bin) VALUES(?,?,'sale',?,?,?,?,?,?)",crypto.randomUUID(),id,row.lineRef,...args);
  }
  if (order && orderChanged && changed(order,row,['buyerRef','settlement','showId'])) sql.exec('UPDATE lines SET picked=0 WHERE orderId=?',id);
  if (order && (lineChanged || orderChanged)) sql.exec("UPDATE orders SET status='ready',carrier='',tracking='' WHERE id=?",id);
  return id;
}

export function createPrizeOrder(sql, data) {
  const channel = choice(data.channel,channels,'sales channel');
  const ref = 'prize:' + text(data.ref,'prize reference',120,true).replace(/^prize:/,'');
  const showId = text(data.showId,'show ID',96), buyerRef = text(data.buyerRef,'winner reference',96,true), due = date(data.due);
  getShow(sql,showId,channel);
  const existing = first(sql,'SELECT * FROM orders WHERE ref=? AND channel=?',ref,channel);
  if (existing) {
    if (existing.settlement !== 'prize' || existing.buyerRef !== buyerRef || existing.showId !== showId) fail('That prize reference is already in use.',409);
    return existing;
  }
  return getOrder(sql,createOrder(sql,{ref,channel,showId,buyerRef,due,settlement:'prize'}));
}

export function appendFulfillmentLine(sql, data, actor) {
  const order = getOrder(sql,data.orderId);
  const source = choice(data.source,['giveaway','addon','welcome'],'fulfillment source');
  const key = text(data.sourceKey,'source key',160,true);
  const description = text(data.description,'item description',240,true), qty=count(data.qty),sku=text(data.sku,'SKU',96),bin=text(data.bin,'bin',80);
  const existing = first(sql,'SELECT * FROM lines WHERE orderId=? AND source=? AND lineRef=?',order.id,source,key);
  if (existing) {
    if (changed(existing,{description,qty,sku,bin},['description','qty','sku','bin'])) fail('A different item already uses that fulfillment reference.',409);
    return existing.id;
  }
  eligible(order);
  if (handedOff(order)) fail('The parcel has already been dispatched.',409);
  if (first(sql,"SELECT id FROM cases WHERE orderId=? AND caseKey='buyer-correction' AND status='open'",order.id)) {
    fail('Resolve the buyer correction before adding more items to this parcel.',409);
  }
  const id = crypto.randomUUID();
  sql.exec('INSERT INTO lines(id,orderId,source,lineRef,description,qty,sku,bin) VALUES(?,?,?,?,?,?,?,?)',id,order.id,source,key,description,qty,sku,bin);
  sql.exec("UPDATE orders SET status='ready',carrier='',tracking='' WHERE id=?",order.id);
  return id;
}

function resolveBuyerReview(sql,item,review,data,actor) {
  permitted(actor,administration);
  if (data.confirmBuyerReview!==true) fail('Confirm the item and recipient check to release this hold.',409);
  const buyer=text(data.verifiedBuyer,'verified original buyer reference',96,true);
  if (review.previousBuyer && buyer!==review.previousBuyer) fail('The original buyer reference does not match.',409);
  const order=getOrder(sql,item.orderId);
  if (handedOff(order)) fail('This parcel has already been dispatched.',409);
  sql.exec('UPDATE lines SET picked=0 WHERE orderId=?',order.id);
  if (order.buyerRef===buyer) return;
  const extras=sql.exec("SELECT source FROM lines WHERE orderId=? AND source IN ('addon','giveaway')",order.id).toArray();
  if (!extras.length) fail('No supplemental items are available to separate.',409);
  const ref='Repack-'+order.ref.slice(0,46)+'-'+crypto.randomUUID();
  const splitOrderId=createOrder(sql,{ref,channel:order.channel,buyerRef:buyer,showId:review.previousShow,due:review.previousDue,
    settlement:extras.some(line=>line.source==='addon')?'paid':'prize'});
  // Move existing issued lines. The owning ledgers follow those lines, preserving every original receipt and stock movement.
  sql.exec("UPDATE lines SET orderId=?,picked=0 WHERE orderId=? AND source IN ('addon','giveaway')",splitOrderId,order.id);
  sql.exec('UPDATE buyer_reviews SET splitOrderId=? WHERE caseId=?',splitOrderId,item.id);
}

function saveShow(sql, data) {
  const id = text(data.id,'show ID',96,true), channel=choice(data.channel,channels,'sales channel');
  const name=text(data.name,'show name',120,true), host=text(data.host,'host',100,true), cohosts=text(data.cohosts,'cohosts',160), contact=text(data.contact,'staff contact',120);
  const current = first(sql,'SELECT channel FROM shows WHERE id=?',id);
  if (current && current.channel !== channel) fail('A show ID is already in use for another channel.',409);
  sql.exec(`INSERT INTO shows(id,channel,name,host,cohosts,contact) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,host=excluded.host,cohosts=excluded.cohosts,contact=excluded.contact`,id,channel,name,host,cohosts,contact);
  return {id};
}
function recordTracking(sql, order, event, carrier, tracking, detail, actor) {
  // The latest identical carrier event can arrive more than once.
  const last = first(sql,'SELECT * FROM trackingEvents WHERE orderId=? ORDER BY rowid DESC LIMIT 1', order.id);
  const data={event,carrier,tracking,detail};
  if (last && !changed(last,data,['event','carrier','tracking','detail'])) return last.id;
  const id=crypto.randomUUID(), now=new Date().toISOString();
  sql.exec('INSERT INTO trackingEvents VALUES(?,?,?,?,?,?,?,?)',id,order.id,event,detail,carrier,tracking,now,actor.name);
  sql.exec('UPDATE orders SET carrier=?,tracking=? WHERE id=?',carrier,tracking,order.id);
  if (event==='delivered') sql.exec("UPDATE orders SET status='delivered' WHERE id=?",order.id);
  if (['exception','returned'].includes(event)) caseRecord(sql,order.id,{kind:'carrier',owner:'Shipping lead',detail:detail||'Carrier reported '+event+'.',nextAction:'Review the carrier event and update the recipient through the original sales channel.',due:now,blocking:false},actor,'tracking:'+event+':'+tracking);
  return id;
}

export function createShippingCase(sql,data,actor) {
  const order=getOrder(sql,data.orderId);
  const kind=choice(data.kind,['clarification','packing','carrier','other'],'case type');
  if (typeof data.blocking!=='boolean') fail('Choose whether this case blocks dispatch.');
  if (data.blocking && handedOff(order)) fail('A dispatched parcel requires a follow-up case without a packing hold.',409);
  const item={kind,owner:text(data.owner,'assignee',100,true), detail:text(data.detail,'case details',600,true),
    nextAction:text(data.nextAction,'next action',320,true),due:date(data.due,true),blocking:data.blocking};
  return {id:caseRecord(sql,order.id,item,actor)};
}

export function handleOrders(sql, action, data, actor) {
  switch (action) {
    case 'show.save':
      permitted(actor,administration); return saveShow(sql,data);
    case 'order.save':
      permitted(actor,administration); return {id:applySale(sql,parseSale(data),actor)};
    case 'order.import': {
      permitted(actor,administration);
      const rows=parseCSV(data.csv).map(parseSale);
      const orders=new Map(), seen=new Set();
      // Invoice-level metadata must agree for every line before any records are persisted.
      for (const row of rows) {
        const key=JSON.stringify([row.channel,row.ref]), lineKey=JSON.stringify([row.channel,row.ref,row.lineRef]);
        if (seen.has(lineKey)) fail('The file contains a duplicate source line.');
        seen.add(lineKey);
        if (orders.has(key) && changed(orders.get(key),row,orderFields)) fail('Lines in one order must agree on buyer, settlement, show and deadline.');
        orders.set(key,row);
      }
      for (const row of rows) applySale(sql,row,actor);
      return {orders:orders.size,lines:rows.length};
    }
    case 'line.pick': {
      permitted(actor,fulfillment);
      if (typeof data.picked !== 'boolean') fail('Specify whether the item was picked.');
      const line=first(sql,'SELECT * FROM lines WHERE id=?',text(data.id,'line ID',100,true));
      if (!line) fail('Packing line not found.',404);
      const order=getOrder(sql,line.orderId);
      if (handedOff(order)) fail('Dispatched packing lists are locked.',409);
      eligible(order);
      if (Boolean(line.picked)===data.picked) return {id:line.id};
      sql.exec('UPDATE lines SET picked=? WHERE id=?',data.picked?1:0,line.id);
      if (!data.picked) sql.exec("UPDATE orders SET status='ready' WHERE id=?",order.id);
      return {id:line.id};
    }
    case 'order.advance': {
      permitted(actor,fulfillment);
      const order=getOrder(sql,data.id), target=choice(data.status,['packed','dispatched','delivered'],'parcel status');
      if (target===order.status) return {id:order.id};
      if (target==='packed' && order.status==='ready') {
        readyToRelease(sql,order); sql.exec("UPDATE orders SET status='packed' WHERE id=?",order.id);
      } else if (target==='dispatched' && order.status==='packed') {
        readyToRelease(sql,order);
        const carrier=text(data.carrier||order.carrier,'carrier',80,true), tracking=text(data.tracking||order.tracking,'tracking number',100,true);
        recordTracking(sql,order,'handed to carrier',carrier,tracking,'',actor);
        sql.exec("UPDATE orders SET status='dispatched' WHERE id=?",order.id);
      } else if (target==='delivered' && order.status==='dispatched') {
        recordTracking(sql,order,'delivered',order.carrier,order.tracking,'',actor);
      } else fail('Complete the preceding packing or handoff step first.',409);
      return {id:order.id};
    }
    case 'order.tracking': {
      permitted(actor,fulfillment);
      const order=getOrder(sql,data.id), event=choice(data.event,['label created','handed to carrier','in transit','exception','delivered','returned'],'tracking event');
      if (!handedOff(order) && event!=='label created') fail('Record the parcel handoff before adding this event.',409);
      if (handedOff(order) && event==='label created') fail('This parcel already left the bench.',409);
      if (order.status==='delivered' && !['delivered','returned','exception'].includes(event)) fail('This parcel was already delivered.',409);
      if (event==='label created') {eligible(order); noHolds(sql,order);}
      const carrier=text(data.carrier||order.carrier,'carrier',80,true), tracking=text(data.tracking||order.tracking,'tracking number',100,true);
      if (handedOff(order) && (carrier!==order.carrier || tracking!==order.tracking)) fail('Use the carrier and tracking number recorded at handoff.',409);
      return {id:recordTracking(sql,order,event,carrier,tracking,text(data.detail,'tracking note',600),actor)};
    }
    case 'case.open': {
      permitted(actor,[...fulfillment,'host','trader']);
      if (actor.role==='trader' && (data.kind!=='clarification' || data.blocking!==false)) {
        fail('Traders can request a lot clarification without placing a shipping hold.',403);
      }
      return createShippingCase(sql,data,actor);
    }
    case 'case.update':
    case 'case.resolve': {
      const item=first(sql,'SELECT * FROM cases WHERE id=?',text(data.id,'case ID',100,true));
      if (!item) fail('Case not found.',404);
      if (actor.role==='host') {
        if (item.kind!=='clarification' || item.owner!==actor.name) fail('Only the assigned host can update this clarification.',403);
      } else permitted(actor,fulfillment);
      if (action==='case.resolve') {
        const resolution=text(data.resolution,'resolution',600,true);
        if (item.status!=='open' && item.resolution===resolution) return {id:item.id};
        if (item.status!=='open') fail('The case is already resolved.',409);
        if (item.caseKey==='buyer-correction') {
          const review=first(sql,'SELECT * FROM buyer_reviews WHERE caseId=?',item.id);
          if (!review) fail('The original buyer record is unavailable. Keep the parcel on hold.',409);
          resolveBuyerReview(sql,item,review,data,actor);
        }
        sql.exec("UPDATE cases SET status='resolved',resolution=?,resolvedBy=?,resolvedAt=? WHERE id=?",resolution,actor.name,new Date().toISOString(),item.id);
      } else {
        if (item.status!=='open') fail('The case is already resolved.',409);
        sql.exec('UPDATE cases SET owner=?,nextAction=?,due=? WHERE id=?',text(data.owner,'assignee',100,true),text(data.nextAction,'next action',320,true),date(data.due,true),item.id);
      }
      return {id:item.id};
    }
  }
}
