// Stream reports: each streamer posts sales for a stream and the free giveaways used.
// Freebies draw down shipping's stock (inventory_items) through the stock adjustment ledger.
const streamers = ['owner','admin','host'];
const now = () => new Date().toISOString();
const rows = (sql,query,...args) => sql.exec(query,...args).toArray();
const first = (sql,query,...args) => rows(sql,query,...args)[0];

function fail(message,status=400) {throw Object.assign(new Error(message),{status});}
function text(value,label,max,required=false) {
  if (value==null) value='';
  if (typeof value!=='string') fail('Enter a valid '+label+'.');
  const result=value.trim();
  if ((required && !result) || result.length>max || /[\x00-\x1f\x7f]/.test(result)) fail('Enter a valid '+label+'.');
  return result;
}
function whole(value,label,min,max) {
  const n=Number(value);
  if (value==='' || value==null || !Number.isSafeInteger(n) || n<min || n>max) fail('Enter a valid '+label+'.');
  return n;
}

export function initStreams(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS stream_reports(
    id TEXT PRIMARY KEY, actorId TEXT NOT NULL, streamer TEXT NOT NULL, showId TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '', streamDate TEXT NOT NULL, salesCents INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '', at TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stream_freebies(
    reportId TEXT NOT NULL, sku TEXT NOT NULL, name TEXT NOT NULL, qty INTEGER NOT NULL, PRIMARY KEY(reportId,sku))`);
}

// Owner and data entry see every report; a streamer sees their own.
export function streamState(sql,actor) {
  const all=['owner','admin','office'].includes(actor.role);
  if (!all && actor.role!=='host') return {streamReports:[]};
  const reports=all ? rows(sql,'SELECT * FROM stream_reports ORDER BY streamDate DESC,at DESC LIMIT 500')
    : rows(sql,'SELECT * FROM stream_reports WHERE actorId=? ORDER BY streamDate DESC,at DESC LIMIT 500',actor.id);
  const freebies=rows(sql,'SELECT * FROM stream_freebies');
  for (const r of reports) r.freebies=freebies.filter(f=>f.reportId===r.id).map(({sku,name,qty})=>({sku,name,qty}));
  return {streamReports:reports};
}

export function handleStreams(sql,action,data,actor) {
  if (action!=='stream.report') return undefined;
  if (!streamers.includes(actor.role)) fail('Only streamers can post a stream report.',403);
  const showId=text(data.showId,'show',96), title=text(data.title,'stream name',120);
  if (showId && !first(sql,"SELECT id FROM shows WHERE id=? AND kind<>'promo'",showId)) fail('Show not found.',404);
  if (!showId && !title) fail('Choose a show or enter the stream name.');
  const streamDate=text(data.streamDate,'stream date',10,true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(streamDate) || !Number.isFinite(Date.parse(streamDate+'T00:00:00Z'))) fail('Enter a valid stream date.');
  const salesCents=whole(data.salesCents,'sales total',0,100000000), note=text(data.note,'note',300);
  if (!Array.isArray(data.freebies) || data.freebies.length>20) fail('List up to 20 freebies.');
  const used=new Map();
  for (const f of data.freebies) {
    const sku=text(f?.sku,'freebie',80,true), qty=whole(f?.qty,'freebie quantity',1,9999);
    used.set(sku,(used.get(sku)||0)+qty);
  }
  const at=now(), id=crypto.randomUUID();
  // Check every freebie before taking any stock, so a short item leaves nothing half recorded.
  const items=[...used].map(([sku,qty])=>{
    const item=first(sql,`SELECT i.sku,i.name,i.onHand - COALESCE((SELECT SUM(r.total-r.released-r.issued) FROM inventory_reserves r WHERE r.sku=i.sku),0)
      - COALESCE((SELECT SUM(f.qty) FROM inventory_offers f JOIN orders o ON o.id=f.orderId
        WHERE f.sku=i.sku AND f.status='offered' AND f.cutoff>? AND o.status='ready' AND o.settlement='paid'),0) available
      FROM inventory_items i WHERE i.sku=?`,at,sku) || fail('Freebie '+sku+' is not in shipping stock.',404);
    if (item.available<qty) fail('Only '+Math.max(0,item.available)+' of '+item.name+' are available. Ask shipping to check the count.',409);
    return {...item,qty};
  });
  const show=showId ? first(sql,'SELECT name FROM shows WHERE id=?',showId).name : title;
  sql.exec('INSERT INTO stream_reports(id,actorId,streamer,showId,title,streamDate,salesCents,note,at) VALUES(?,?,?,?,?,?,?,?,?)',
    id,actor.id,actor.name,showId,title,streamDate,salesCents,note,at);
  for (const item of items) {
    sql.exec('INSERT INTO stream_freebies(reportId,sku,name,qty) VALUES(?,?,?,?)',id,item.sku,item.name,item.qty);
    sql.exec('INSERT INTO inventory_adjustments VALUES (?,?,?,?,?,?)','stream:'+id+':'+item.sku,item.sku,-item.qty,
      ('Stream freebies · '+show+' · '+streamDate).slice(0,240),actor.name,at);
    sql.exec('UPDATE inventory_items SET onHand=onHand-? WHERE sku=?',item.qty,item.sku);
  }
  return {id};
}
