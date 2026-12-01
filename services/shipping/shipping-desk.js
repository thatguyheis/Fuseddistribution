import {initOrders, ordersState, handleOrders} from './orders.js';
import {initInventory, inventoryState, handleInventory} from './inventory.js';

import {lookupFedEx} from './fedex.js';
import {initEvidence,evidenceState,handleEvidence,readEvidence} from './evidence.js';

const encoder = new TextEncoder();
const roles = ['office','shipping','host'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tokenFormat = /^[a-zA-Z0-9_-]{43}$/;
export const sessionCookie = '__Secure-shipping_session';
const lifetime = 12 * 60 * 60;
function problem(status,message) {return Object.assign(new Error(message),{status});}
export function digest(text) {
  return crypto.subtle.digest('SHA-256',encoder.encode(text)).then(bytes=>
    Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join(''));
}
function randomKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function cookie(value,age) {
  return sessionCookie+'='+value+'; Path=/shipping/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
}
function readCookie(request) {
  const pair=(request.headers.get('Cookie') || '').split(';').find(v=>v.trimStart().startsWith(sessionCookie+'='));
  return pair?.trim().slice(sessionCookie.length+1) || '';
}
async function readJSON(request,max) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw problem(415,'Send a JSON request.');
  if (Number(request.headers.get('content-length')) > max) throw problem(413,'File is too large.');
  if (!request.body) throw problem(400,'A request body is required.');
  const reader=request.body.getReader(), decoder=new TextDecoder();let total=0,text='';
  for (;;) {
    const {value,done}=await reader.read();
    if (done) break;
    total+=value.byteLength;
    if (total>max) {await reader.cancel();throw problem(413,'File is too large.');}
    text+=decoder.decode(value,{stream:true});
  }
  try {return JSON.parse(text+decoder.decode());} catch {throw problem(400,'Invalid JSON request.');}
}
function record(value) {return value !== null && typeof value==='object' && !Array.isArray(value);}
export class ShippingDesk {
  constructor(ctx, env) {
    this.env=env; this.store=ctx.storage; this.sql=ctx.storage.sql;
    const schema=[
      'CREATE TABLE IF NOT EXISTS staff(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,digest TEXT NOT NULL UNIQUE,revoked INTEGER NOT NULL DEFAULT 0)',
      'CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,staffId TEXT NOT NULL,credential TEXT NOT NULL,expires INTEGER NOT NULL)',
      'CREATE INDEX IF NOT EXISTS sessions_expire ON sessions(expires)',
      'CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,at TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,note TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS requests(actorId TEXT NOT NULL,requestId TEXT NOT NULL,fingerprint TEXT NOT NULL,reply TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(actorId,requestId))',
      'CREATE INDEX IF NOT EXISTS requests_by_time ON requests(at)'
    ];
    for(const query of schema) this.sql.exec(query);
    initOrders(this.sql);initInventory(this.sql);initEvidence(this.sql);
  }
  one(query,...args) {return this.sql.exec(query,...args).toArray()[0];}
  revision() {return this.one('SELECT coalesce(max(id),0) AS n FROM activity').n;}
  identity(hash) {
    if (!hash) return null;
    if (hash===this.env.SHIPPING_OWNER_HASH) return {id:'owner',name:'Owner',role:'owner'};
    return this.one('SELECT id,name,role FROM staff WHERE digest=? AND revoked=0',hash);
  }
  resolveSession(hash) {
    const row=this.one('SELECT staffId,credential FROM sessions WHERE hash=? AND expires>?',hash,Date.now());
    const actor=row && this.identity(row.credential);
    return actor?.id===row?.staffId ? actor : null;
  }
  async login(request) {
    const body=await readJSON(request,500);
    if (!tokenFormat.test(body?.key || '')) throw problem(403,'Invalid invitation.');
    const credential=await digest(body.key), token=randomKey(), hash=await digest(token);
    const actor=this.identity(credential);
    if (!actor) throw problem(403,'Invalid invitation.');
    this.sql.exec('DELETE FROM sessions WHERE expires<=?',Date.now());
    this.sql.exec('INSERT INTO sessions VALUES(?,?,?,?)',hash,actor.id,credential,Date.now()+lifetime*1000);
    return new Response(null,{status:204,headers:{'Set-Cookie':cookie(token,lifetime)}});
  }
  access(action,data,actor) {
    if (!action.startsWith('access.')) return undefined;
    if (actor.role!=='owner') throw problem(403,'Only the owner can manage staff access.');
    if (action==='access.create') {
      if (typeof data.name!=='string' || !data.name.trim() || data.name.length>72 || /[\x00-\x1f]/.test(data.name) ||
        !roles.includes(data.role) || !/^[a-f0-9]{64}$/.test(data.digest || '')) throw problem(400,'Enter a staff name and valid role.');
      if (this.one('SELECT id FROM staff WHERE digest=? OR (lower(name)=lower(?) AND revoked=0)',data.digest,data.name.trim())) throw problem(409,'There is already an invitation for this staff member.');
      const id=crypto.randomUUID();
      this.sql.exec('INSERT INTO staff(id,name,role,digest) VALUES(?,?,?,?)',id,data.name.trim(),data.role,data.digest);
      return {id};
    }
    if (action==='access.revoke') {
      if (!uuid.test(data.id || '') || !this.one('SELECT id FROM staff WHERE id=? AND revoked=0',data.id)) throw problem(404,'Active staff invitation not found.');
      this.sql.exec('UPDATE staff SET revoked=1 WHERE id=?',data.id);
      this.sql.exec('DELETE FROM sessions WHERE staffId=?',data.id);
      return {id:data.id};
    }
  }
  change(action,data,actor,expected,requestId,fingerprint) {
    return this.store.transactionSync(()=>{
      const receipt=this.one('SELECT fingerprint,reply FROM requests WHERE actorId=? AND requestId=?',actor.id,requestId);
      if (receipt) {
        if(receipt.fingerprint!==fingerprint) throw problem(409,'This request ID was used for a different change.');
        return JSON.parse(receipt.reply);
      }
      if (expected!==String(this.revision())) throw problem(409,'Another team member changed the desk. Review the latest data and retry.');
      const result=this.access(action,data,actor) ?? handleOrders(this.sql,action,data,actor) ?? handleInventory(this.sql,action,data,actor) ?? handleEvidence(this.sql,action,data,actor);
      if (!result) throw problem(400,'Unknown shipping action.');
      const subject=String(data.orderId || data.ref || data.id || data.sku || result.orderId || result.id || '').slice(0,110);
      const note=String(action==='access.create'?data.name:action==='order.import'?'Settlement import':'').slice(0,110);
      this.sql.exec('INSERT INTO activity(at,actor,action,subject,note) VALUES(?,?,?,?,?)',new Date().toISOString(),actor.name,action,subject,note);
      const reply={...result,revision:this.revision()};
      this.sql.exec('DELETE FROM requests WHERE at<?',Date.now()-7*86400000);
      this.sql.exec('INSERT INTO requests VALUES(?,?,?,?,?)',actor.id,requestId,fingerprint,JSON.stringify(reply),Date.now());
      return reply;
    });
  }
  async fetch(request) {
    try {
      const path=new URL(request.url).pathname, method=request.method;
      if(path==='/shipping/api/session' && method==='POST') return await this.login(request);
      const token=readCookie(request);
      const hash=tokenFormat.test(token) ? await digest(token) : '';
      if(path==='/shipping/api/session' && method==='DELETE') {
        this.sql.exec('DELETE FROM sessions WHERE hash=?',hash);
        return new Response(null,{status:204,headers:{'Set-Cookie':cookie('',0)}});
      }
      let body, fingerprint;
      if (path==='/shipping/api/action' && method==='POST') {
        if (!this.resolveSession(hash)) throw problem(401,'Open your shipping invitation to sign in.');
        body=await readJSON(request,600000);
        if (!record(body) || typeof body.action!=='string' || body.action.length>50 || !record(body.data)) throw problem(400,'Invalid shipping action.');
        fingerprint=await digest(JSON.stringify([body.action,body.data]));
      }
      const actor=this.resolveSession(hash);
      if (!actor) throw problem(401,'Open your shipping invitation to sign in.');
      if (path==='/shipping/api/session' && method==='GET') return Response.json({actor});
      if (path==='/shipping/api/state' && method==='GET') {
        const staff=actor.role==='owner' ? this.sql.exec('SELECT id,name,role,revoked FROM staff ORDER BY revoked,name').toArray() : [];
        const activity=this.sql.exec('SELECT * FROM activity ORDER BY id DESC LIMIT 100').toArray().filter(item=>actor.role==='owner' || !item.action.startsWith('access.'));
        return Response.json({revision:this.revision(),actor,staff,activity,...ordersState(this.sql),...inventoryState(this.sql,actor),...evidenceState(this.sql),integrations:{fedex:Boolean(this.env.FEDEX_CLIENT_ID && this.env.FEDEX_CLIENT_SECRET)}});
      }
      const evidence=path.match(/^\/shipping\/api\/evidence\/([a-f0-9-]{36})$/i);
      if (method==='GET' && evidence) return readEvidence(this.sql,evidence[1],actor);
      const carrier=path.match(/^\/shipping\/api\/orders\/([a-f0-9-]{36})\/carrier$/i);
      if (method==='GET' && carrier) {
        if (actor.role==='host') throw problem(403,'Shipping access is required.');
        const parcel=this.one('SELECT carrier,tracking FROM orders WHERE id=?',carrier[1]);
        if (!parcel || !/^fed\s*ex\b/i.test(parcel.carrier) || !parcel.tracking) throw problem(404,'No FedEx shipment recorded for this order.');
        if (!this.env.FEDEX_CLIENT_ID || !this.env.FEDEX_CLIENT_SECRET) throw problem(409,'FedEx tracking is not connected.');
        try {return Response.json(await lookupFedEx(this.env,parcel.tracking));}
        catch(error) {
          if ([502,503,504].includes(error.status)) return Response.json({error:'FedEx tracking is unavailable. Try again later.'},{status:error.status});
          throw error;
        }
      }
      if (body) {
        const requestId=request.headers.get('Idempotency-Key'), expected=(request.headers.get('If-Match') || '').replace(/^"(\d+)"$/,'$1');
        if(!uuid.test(requestId || '') || !/^\d+$/.test(expected)) throw problem(400,'Missing change revision or request ID.');
        return Response.json(this.change(body.action,body.data,actor,expected,requestId,fingerprint));
      }
      throw problem(404,'Unknown request.');
    } catch (e) {
      if (!Number.isInteger(e.status) || e.status<400 || e.status>499) {
        console.error('Shipping desk operation failed',e.name);
        return Response.json({error:'The desk could not complete this operation.'},{status:500});
      }
      return Response.json({error:e.message},{status:e.status});
    }
  }
}
