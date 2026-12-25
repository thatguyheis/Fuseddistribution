import {initService,serviceState,handleService,canUseService} from '../customer-service/service.js';
import {initOrders, ordersState, handleOrders} from './orders.js';
import {initInventory, inventoryState, handleInventory} from './inventory.js';

import {lookupFedEx} from './fedex.js';
import {listSocialRequests,submitSocialRequest,listHighlightRequests,highlightPhoto,highlightArchive,stageHighlightPhoto,sendHighlightRequest} from './social-requests.js';
import {passCookie} from '../shared-pass.js';
import {initAccounts,activeActor,accessList,manage,recorded,accountRequest} from './accounts.js';
import {initTrader,traderState,handleTrader,bullion} from './trader.js';
import {initStreams,streamState,handleStreams} from './streams.js';
import {initEvidence,evidenceState,handleEvidence,readEvidence} from './evidence.js';

import {initPromotions,canUsePromotions,handlePromotions,promotionState,reconcilePromotions,recordVisit,enroll,limitRequests,qrResponse} from './promotions.js';

const encoder = new TextEncoder();
const roles = ['admin','office','shipping','host','service','trader','social','stakeholder'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tokenFormat = /^[a-zA-Z0-9_-]{43}$/;
export const sessionCookie = '__Secure-shipping_session';
const serviceCookie = '__Secure-customer_service_session';
const traderCookie = '__Secure-trader_session';
const streamerCookie = '__Secure-streamer_session';
const socialCookie = '__Secure-social_session';
// Staff dashboards share one store and session table. Each has its own path, cookie and API namespace.
const desks = {
  shipping:{api:'/shipping/api/',path:'/shipping/',cookie:sessionCookie},
  service:{api:'/customer-service/api/',path:'/customer-service/',cookie:serviceCookie},
  trader:{api:'/traders/api/',path:'/traders/',cookie:traderCookie},
  streamer:{api:'/streamers/api/',path:'/streamers/',cookie:streamerCookie},
  promotions:{api:'/promotions/api/',path:'/promotions/',cookie:'__Secure-promotions_session'},
  social:{api:'/social/api/',path:'/social/',cookie:socialCookie}
};
const leadership=actor=>['owner','admin'].includes(actor?.role);
export function canUseTrader(actor) {return leadership(actor) || actor?.role==='trader';}
// Streamers are the Live sales role (host).
export function canUseStreamer(actor) {return leadership(actor) || actor?.role==='host';}
// Social media dashboard: Data Entry, Streamers and Social media staff send requests with photos.
// Owner, Admin and Social media staff review every request and download its photos.
export function canUseSocial(actor) {return leadership(actor) || ['office','host','social'].includes(actor?.role);}
export function canReviewSocial(actor) {return leadership(actor) || actor?.role==='social';}
const canUse = {service:canUseService,trader:canUseTrader,streamer:canUseStreamer,social:canUseSocial,promotions:canUsePromotions};
// Where the department switcher may send each role.
const openTargets = {shipping:actor=>['owner','admin','office','host','shipping','trader'].includes(actor.role),...canUse};
const accountCookie='__Secure-fused_account';
const videoCookie='__Secure-fused_video';
const videoRole=actor=>leadership(actor)||actor?.role==='reviewer'?'reviewer':actor?.role==='production'?'worker':null;
function scoped(name,path,token){
  return name+'='+token+'; Path='+path+'; HttpOnly; Secure; SameSite=Strict; Max-Age='+(token?lifetime:0);
}
function companionCookies(headers,token,actor,clear=false){
  headers.append('Set-Cookie',scoped(accountCookie,'/login/',token));
  headers.append('Set-Cookie',scoped(videoCookie,'/coin-review/',videoRole(actor)?token:''));
  if(clear){
    for(const name of [passCookie,'__Secure-coin_review'])headers.append('Set-Cookie',scoped(name,'/coin-review/',''));
    headers.append('Set-Cookie',scoped('__Secure-coin_highlights','/coin-review/highlights/',''));
  }
}
function deskFor(path) {return Object.keys(desks).find(name=>name!=='shipping' && path.startsWith(desks[name].api)) || 'shipping';}
// Sessions slide: each visit renews them, so a saved bookmark keeps working until 30 days of disuse or revocation.
const lifetime = 30 * 24 * 60 * 60;
const renewAfter = 24 * 60 * 60 * 1000;
function problem(status,message) {return Object.assign(new Error(message),{status});}
export function digest(text) {
  return crypto.subtle.digest('SHA-256',encoder.encode(text)).then(bytes=>
    Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join(''));
}
function randomKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function cookie(value,age,desk='shipping') {
  return desks[desk].cookie+'='+value+'; Path='+desks[desk].path+'; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
}
function readCookie(request,key) {
  const pair=(request.headers.get('Cookie') || '').split(';').find(v=>v.trimStart().startsWith(key+'='));
  return pair?.trim().slice(key.length+1) || '';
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
      'CREATE TABLE IF NOT EXISTS staff_logins(staffId TEXT PRIMARY KEY,role TEXT NOT NULL,lastLogin TEXT NOT NULL,desk TEXT NOT NULL,signIns INTEGER NOT NULL)',
      'CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,at TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,note TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS requests(actorId TEXT NOT NULL,requestId TEXT NOT NULL,fingerprint TEXT NOT NULL,reply TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(actorId,requestId))',
      'CREATE INDEX IF NOT EXISTS requests_by_time ON requests(at)'
    ];
    for(const query of schema) this.sql.exec(query);
    initOrders(this.sql);initInventory(this.sql);initEvidence(this.sql);initService(this.sql);initTrader(this.sql);initStreams(this.sql);initPromotions(this.sql);initAccounts(this.sql);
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
    return actor&&actor.id===row.staffId ? activeActor(this,actor,hash) : null;
  }
  renew(hash,token,actor) {
    const row=this.one('SELECT expires FROM sessions WHERE hash=?',hash);
    if (!row || row.expires-Date.now()>lifetime*1000-renewAfter) return null;
    this.sql.exec('UPDATE sessions SET expires=? WHERE hash=?',Date.now()+lifetime*1000,hash);
    const headers=new Headers();
    if(actor.role!=='stakeholder')headers.append('Set-Cookie',cookie(token,lifetime));
    for (const [desk,allowed] of Object.entries(canUse)) if (allowed(actor)) headers.append('Set-Cookie',cookie(token,lifetime,desk));
    companionCookies(headers,token,actor);
    return headers;
  }
  state(desk,actor) {
    if (desk==='promotions') return Response.json({revision:this.revision(),actor,...promotionState(this.sql,actor)});
    if (desk==='streamer') {
      // Giveaway tracker: shows, prize stock, winners and where each prize parcel is. No buyer contact details.
      const {shows}=ordersState(this.sql), {inventory,reserves,awards}=inventoryState(this.sql,actor);
      const ids=new Set(awards.map(a=>a.orderId).filter(Boolean));
      const orders=this.sql.exec(`SELECT id,ref,carrier,tracking,
        CASE WHEN status IN ('ready','packed') AND (settlement NOT IN ('paid','prize')
          OR EXISTS (SELECT 1 FROM cases WHERE orderId=orders.id AND status='open' AND blocking=1))
          THEN 'hold' ELSE status END AS status FROM orders`).toArray().filter(o=>ids.has(o.id));
      return Response.json({revision:this.revision(),actor,shows,reserves,awards,orders,bullion,...streamState(this.sql,actor),
        inventory:inventory.map(({sku,name,unitCents,available})=>({sku,name,unitCents,available}))});
    }
    if (desk==='trader') {
      const {orders,lines,shows}=ordersState(this.sql);
      // Traders see buyer references (IDs only, never contact details) for the call list and add-ons.
      return Response.json({revision:this.revision(),actor,lines:lines.map(({id,orderId,source,description,qty})=>({id,orderId,source,description,qty})),shows,
        orders:orders.map(({id,channel,ref,showId,due,status,settlement,buyerRef})=>({id,channel,ref,showId,due,status,settlement,buyerRef})),
        ...traderState(this.sql,actor)});
    }
    if (desk==='social') return Response.json({revision:this.revision(),actor,canReview:canReviewSocial(actor)});
    if (desk==='service') {
      const orders=this.sql.exec('SELECT id,channel,ref,status,carrier,tracking FROM orders ORDER BY ref').toArray();
      return Response.json({revision:this.revision(),actor,orders,...serviceState(this.sql,actor)});
    }
    const directory=leadership(actor)?accessList(this):{staff:[]};
    if (actor.role==='trader') {
      const {orders,lines,shows,cases}=ordersState(this.sql);
      return Response.json({revision:this.revision(),actor,lines,shows,cases:cases.filter(item=>item.kind==='clarification'),
        // Traders see buyer references (IDs only, never contact details) for the call list and add-ons.
        orders:orders.map(({id,channel,ref,showId,due,status,settlement,buyerRef})=>({id,channel,ref,showId,due,status,settlement,buyerRef})),
        activity:[],trackingEvents:[],photos:[],staff:[],offers:[],inventory:[],reserves:[],awards:[],adjustments:[],integrations:{fedex:false},
        ...traderState(this.sql,actor)});
    }
    const activity=this.sql.exec("SELECT * FROM activity WHERE action NOT LIKE 'service.%' AND action NOT LIKE 'campaign.%' AND (?=1 OR action NOT LIKE 'access.%') ORDER BY id DESC LIMIT 100",Number(leadership(actor))).toArray();
    const offerShows=actor.role==='host'?[]:this.sql.exec("SELECT DISTINCT showId FROM campaigns WHERE status<>'closed'").toArray().map(row=>row.showId);
    return Response.json({revision:this.revision(),actor,...directory,activity,offerShows,...ordersState(this.sql),...inventoryState(this.sql,actor),...evidenceState(this.sql),...traderState(this.sql,actor),...streamState(this.sql,actor),integrations:{fedex:Boolean(this.env.FEDEX_CLIENT_ID && this.env.FEDEX_CLIENT_SECRET)}});
  }
  async login(request,desk) {
    const body=await readJSON(request,500);
    if (!tokenFormat.test(body?.key || '')) throw problem(403,'Invalid invitation.');
    const credential=await digest(body.key), token=randomKey(), hash=await digest(token);
    const actor=this.identity(credential);
    if (!actor || (desk!=='shipping' && !canUse[desk](actor))) throw problem(403,'Invalid link for this dashboard.');
    if(actor.role==='stakeholder'&&desk!=='promotions')throw problem(403,'Open your Promotions invitation.');
    return new Response(null,{status:204,headers:this.issue(actor,credential,token,hash,desk,'Personal link')});
  }
  issue(actor,credential,token,hash,desk,method) {
    recorded(this,actor,method);
    if(method!=='Switch role')this.sql.exec(`INSERT INTO staff_logins VALUES(?,?,?,?,1) ON CONFLICT(staffId) DO UPDATE SET
      role=excluded.role,lastLogin=excluded.lastLogin,desk=excluded.desk,signIns=signIns+1`,actor.id,actor.role,new Date().toISOString(),desk);
    this.sql.exec('DELETE FROM sessions WHERE expires<=?',Date.now());
    this.sql.exec('DELETE FROM named_sessions WHERE hash NOT IN (SELECT hash FROM sessions)');
    if(method!=='Personal link')this.sql.exec('INSERT INTO named_sessions VALUES(?,?)',hash,actor.role);
    this.sql.exec('INSERT INTO sessions VALUES(?,?,?,?)',hash,actor.id,credential,Date.now()+lifetime*1000);
    const headers=new Headers();
    headers.append('Set-Cookie',['stakeholder','production','reviewer'].includes(actor.role)?cookie('',0):cookie(token,lifetime));
    for (const [name,allowed] of Object.entries(canUse)) headers.append('Set-Cookie',allowed(actor) ? cookie(token,lifetime,name) : cookie('',0,name));
    companionCookies(headers,token,actor,true);
    return headers;
  }
  signOut(hash) {
    this.sql.exec('DELETE FROM sessions WHERE hash=?',hash);
    this.sql.exec('DELETE FROM named_sessions WHERE hash=?',hash);
    const headers=new Headers();
    for (const name of Object.keys(desks)) headers.append('Set-Cookie',cookie('',0,name));
    companionCookies(headers,'',null,true);
    return new Response(null,{status:204,headers});
  }
  access(action,data,actor) {
    if (!action.startsWith('access.')) return undefined;
    if (!leadership(actor)) throw problem(403,'Only the owner or an admin can manage staff access.');
    const managed=manage(this,action,data,actor);
    if(managed)return managed;
    // Leadership invitations remain the owner's recovery boundary. Admins
    // may manage operational staff, but cannot transfer or extend Admin access.
    const target=(action==='access.revoke'||action==='access.reissue') && typeof data.id==='string' && uuid.test(data.id)
      && this.one('SELECT role FROM staff WHERE id=? AND revoked=0',data.id);
    if (actor.role!=='owner' && (action==='access.create' && data.role==='admin' || target?.role==='admin')) {
      throw problem(403,'Only the owner can manage Admin access.');
    }
    if (action==='access.create') {
      if (typeof data.name!=='string' || !data.name.trim() || data.name.trim().toLowerCase()==='owner' || data.name.length>72 || /[\x00-\x1f]/.test(data.name) ||
        !roles.includes(data.role) || typeof data.digest!=='string' || !/^[a-f0-9]{64}$/.test(data.digest)) throw problem(400,'Enter a staff name and valid role.');
      if (data.digest===this.env.SHIPPING_OWNER_HASH || this.one('SELECT id FROM staff WHERE digest=? OR (lower(name)=lower(?) AND revoked=0)',data.digest,data.name.trim())) throw problem(409,'There is already an invitation for this staff member.');
      const id=crypto.randomUUID();
      this.sql.exec('INSERT INTO staff(id,name,role,digest) VALUES(?,?,?,?)',id,data.name.trim(),data.role,data.digest);
      return {id};
    }
    if (action==='access.revoke') {
      if (typeof data.id!=='string' || !uuid.test(data.id) || !this.one('SELECT id FROM staff WHERE id=? AND revoked=0',data.id)) throw problem(404,'Active staff invitation not found.');
      this.sql.exec('DELETE FROM staff_accounts WHERE staffId=?',data.id);
      this.sql.exec('DELETE FROM staff_passkeys WHERE staffId=?',data.id);
      this.sql.exec('DELETE FROM staff_roles WHERE staffId=?',data.id);
      this.sql.exec('UPDATE staff SET revoked=1 WHERE id=?',data.id);
      this.sql.exec('DELETE FROM sessions WHERE staffId=?',data.id);
      return {id:data.id};
    }
    if (action==='access.reissue') {
      if (typeof data.id!=='string' || !uuid.test(data.id) || typeof data.digest!=='string' || !/^[a-f0-9]{64}$/.test(data.digest)) throw problem(400,'Choose a staff member to reissue.');
      if (!this.one('SELECT id FROM staff WHERE id=? AND revoked=0',data.id)) throw problem(404,'Active staff invitation not found.');
      if (data.digest===this.env.SHIPPING_OWNER_HASH || this.one('SELECT id FROM staff WHERE digest=?',data.digest)) throw problem(409,'Generate a new link and try again.');
      if(!this.one('SELECT id FROM staff WHERE id=? AND length(digest)=64',data.id))throw problem(403,'Use a setup code for this account.');
      this.sql.exec('UPDATE staff SET digest=? WHERE id=?',data.digest,data.id);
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
      if (expected!==String(this.revision())) throw problem(409,'Another team member changed the dashboard. Review the latest data and retry.');
      const result=handlePromotions(this.sql,action,data,actor) ?? this.access(action,data,actor) ?? handleOrders(this.sql,action,data,actor) ?? handleInventory(this.sql,action,data,actor) ?? handleEvidence(this.sql,action,data,actor) ?? handleTrader(this.sql,action,data,actor) ?? handleStreams(this.sql,action,data,actor) ?? handleService(this.sql,action,data,actor);
      if (!result) throw problem(400,'Unknown shipping action.');
      if (action==='order.save'||action==='order.import') reconcilePromotions(this.sql,actor);
      const subject=String(data.orderId || data.ref || data.id || data.sku || result.orderId || result.id || '').slice(0,110);
      const note=String(action.startsWith('access.')&&data.name?data.name:action==='access.reissue'?'New link issued':action==='order.import'?'Settlement import':'').slice(0,110);
      this.sql.exec('INSERT INTO activity(at,actor,action,subject,note) VALUES(?,?,?,?,?)',new Date().toISOString(),actor.name,action,subject,note);
      const reply={...result,revision:this.revision()};
      this.sql.exec('DELETE FROM requests WHERE at<?',Date.now()-7*86400000);
      this.sql.exec('INSERT INTO requests VALUES(?,?,?,?,?)',actor.id,requestId,fingerprint,JSON.stringify(reply),Date.now());
      return reply;
    });
  }
  async social(request,url,path,method,actor) {
    const api=desks.social.api;
    if (path===api+'requests' && method==='GET') {
      if (!canReviewSocial(actor)) throw problem(403,'Owner, Admin or Social media access is required.');
      const before=url.searchParams.get('before');
      if (before!==null && (!/^[1-9][0-9]*$/.test(before) || !Number.isSafeInteger(Number(before)))) throw problem(400,'Invalid page.');
      return await listHighlightRequests(this.env.HIGHLIGHTS,before);
    }
    const archive=path.match(/^\/social\/api\/requests\/([a-f0-9-]{36})\/photos\.zip$/);
    if (archive && method==='GET') {
      if (!canReviewSocial(actor)) throw problem(403,'Owner, Admin or Social media access is required.');
      return await highlightArchive(this.env.HIGHLIGHTS,archive[1]);
    }
    const photo=path.match(/^\/social\/api\/requests\/([a-f0-9-]{36})\/photos\/(legacy|[a-f0-9-]{36})$/);
    if (photo && method==='GET') {
      if (!canReviewSocial(actor)) throw problem(403,'Owner, Admin or Social media access is required.');
      return await highlightPhoto(this.env.HIGHLIGHTS,photo[1],photo[2],url.searchParams.get('download')==='1');
    }
    if (photo && method==='PUT' && photo[2]!=='legacy') return await stageHighlightPhoto(this.env.HIGHLIGHTS,photo[1],photo[2],request);
    const send=path.match(/^\/social\/api\/requests\/([a-f0-9-]{36})$/);
    if (send && method==='POST') {
      if (!uuid.test(send[1])) throw problem(400,'Invalid request ID.');
      return await sendHighlightRequest(this.env.HIGHLIGHTS,actor,send[1],await readJSON(request,12000));
    }
    throw problem(404,'Unknown request.');
  }
  async fetch(request) {
    try {
      const url=new URL(request.url), path=url.pathname, method=request.method;
      if(path.startsWith('/login/api/')){
        const token=readCookie(request,accountCookie);
        return await accountRequest(this,request,url,tokenFormat.test(token)?await digest(token):'',readJSON,randomKey);
      }
      if(url.hostname==='staff.internal'&&path==='/video'&&method==='GET'){
        const token=readCookie(request,videoCookie);
        const actor=tokenFormat.test(token)&&this.resolveSession(await digest(token));
        const role=videoRole(actor);
        return role?Response.json({role,leadership:leadership(actor)}):new Response(null,{status:403});
      }
      const landing=path.match(/^\/welcome\/([a-z0-9-]{2,40})\/([a-z0-9-]{2,40})$/);
      if(landing){
        if(method!=='GET'&&method!=='POST')throw problem(405,'Invalid method.');
        const ip=request.headers.get('CF-Connecting-IP')||'local';
        const bucket=await digest([Math.floor(Date.now()/600000),method,ip].join(':'));
        limitRequests(this.sql,bucket,method==='GET'?120:8);
        const [,id,source]=landing;
        if(method==='GET')return Response.json(recordVisit(this.sql,id,source));
        if(request.headers.get('Origin')!==url.origin)throw problem(403,'Open the promotion page to enroll.');
        const data=await readJSON(request,1024);
        return Response.json(this.store.transactionSync(()=>enroll(this.sql,id,source,data)));
      }
      const desk=deskFor(path), isService=desk==='service', isTrader=desk==='trader', isStreamer=desk==='streamer', isSocial=desk==='social';
      const api=desks[desk].api;
      if(path===api+'session' && method==='POST') return await this.login(request,desk);
      const token=readCookie(request,desks[desk].cookie);
      const hash=tokenFormat.test(token) ? await digest(token) : '';
      if(path===api+'session' && method==='DELETE')return this.signOut(hash);
      let body, fingerprint;
      if (path===api+'action' && method==='POST') {
        if (!this.resolveSession(hash)) throw problem(401,'Sign in to your dashboard.');
        body=await readJSON(request,600000);
        if (!record(body) || typeof body.action!=='string' || body.action.length>50 || !record(body.data)) throw problem(400,'Invalid shipping action.');
        fingerprint=await digest(JSON.stringify([body.action,body.data]));
      }
      const actor=this.resolveSession(hash);
      if (!actor) throw problem(401,'Sign in to your dashboard.');
      if(['production','reviewer'].includes(actor.role))throw problem(403,'Open your video dashboard.');
      if (desk==='promotions'&&!canUsePromotions(actor))throw problem(403,'Promotion access is required.');
      if (actor.role==='stakeholder'&&desk!=='promotions')throw problem(403,'This link opens promotion reports only.');
      if (isService && !canUseService(actor)) throw problem(403,'Customer service access is required.');
      if (isTrader && !canUseTrader(actor)) throw problem(403,'Trader access is required.');
      if (isStreamer && !canUseStreamer(actor)) throw problem(403,'Streamer access is required.');
      if (isSocial && !canUseSocial(actor)) throw problem(403,'Social media dashboard access is required.');
      // Department switcher: carry this session to another dashboard, then open it.
      const open=path.startsWith(api+'open/') && method==='GET' && path.slice((api+'open/').length);
      if (open) {
        const headers=new Headers({'Cache-Control':'private, no-store'});
        if(open==='account'){
          headers.append('Set-Cookie',scoped(accountCookie,'/login/',token));
          headers.set('Location','/login/');
          return new Response(null,{status:302,headers});
        }
        if (open==='coindesk') {
          if (!leadership(actor)) throw problem(403,'Owner or Admin access is required.');
          headers.append('Set-Cookie',scoped(videoCookie,'/coin-review/',token));
          for(const name of [passCookie,'__Secure-coin_review'])headers.append('Set-Cookie',scoped(name,'/coin-review/',''));
          headers.set('Location','/coin-review/');
          return new Response(null,{status:302,headers});
        }
        if (!Object.hasOwn(openTargets,open) || !openTargets[open](actor)) throw problem(403,'This link does not include that dashboard.');
        headers.append('Set-Cookie',cookie(token,lifetime,open));
        headers.set('Location',desks[open].path);
        return new Response(null,{status:302,headers});
      }
      if (path==='/shipping/api/open-service' && method==='POST') {
        if (!canUseService(actor)) throw problem(403,'Customer service access is required.');
        return new Response(null,{status:204,headers:{'Set-Cookie':cookie(token,lifetime,'service')}});
      }
      if (path==='/shipping/api/open-trader' && method==='POST') {
        if (!canUseTrader(actor)) throw problem(403,'Trader access is required.');
        return new Response(null,{status:204,headers:{'Set-Cookie':cookie(token,lifetime,'trader')}});
      }
      if (path==='/shipping/api/open-streamer' && method==='POST') {
        if (!canUseStreamer(actor)) throw problem(403,'Streamer access is required.');
        return new Response(null,{status:204,headers:{'Set-Cookie':cookie(token,lifetime,'streamer')}});
      }
      if (path===api+'session' && method==='GET') return Response.json({actor});
      if (desk==='shipping' && actor.role==='service') throw problem(403,'Use the customer service dashboard.');
      if (desk==='shipping' && actor.role==='social') throw problem(403,'Use the social media dashboard.');
      if (path===api+'state' && method==='GET') {
        const response=this.state(desk,actor);
        const renewed=this.renew(hash,token,actor);
        if (renewed) for (const value of renewed.getSetCookie()) response.headers.append('Set-Cookie',value);
        return response;
      }
      if(desk==='promotions'){
        const qr=path.match(/^\/promotions\/api\/qr\/([a-z0-9-]{2,40})\/([a-z0-9-]{2,40})\.svg$/);
        if(qr&&method==='GET')return qrResponse(this.sql,qr[1],qr[2],actor,url.origin);
        if(!body||actor.role==='stakeholder')throw problem(403,'Campaign staff access is required.');
      }
      if (isSocial) return await this.social(request,url,path,method,actor);
      if (desk!=='shipping' && !body) throw problem(404,'Unknown request.');
      if (path===api+'social-requests' && method==='GET') {
        if (!leadership(actor)) throw problem(403,'Owner or Admin access is required.');
        const before=url.searchParams.get('before');
        if (before!==null && (!/^[1-9][0-9]*$/.test(before) || !Number.isSafeInteger(Number(before)))) {
          throw problem(400,'Invalid page.');
        }
        return await listSocialRequests(this.env.HIGHLIGHTS,before);
      }
      // Reviewer access for Owner and Admin: every highlight request plus its photos.
      if (path===api+'highlight-requests' && method==='GET') {
        if (!leadership(actor)) throw problem(403,'Owner or Admin access is required.');
        const before=url.searchParams.get('before');
        if (before!==null && (!/^[1-9][0-9]*$/.test(before) || !Number.isSafeInteger(Number(before)))) {
          throw problem(400,'Invalid page.');
        }
        return await listHighlightRequests(this.env.HIGHLIGHTS,before);
      }
      const reviewPhoto=path.match(/^\/shipping\/api\/highlight-requests\/([a-f0-9-]{36})\/photos\/(legacy|[a-f0-9-]{36})$/);
      if (reviewPhoto && method==='GET') {
        if (!leadership(actor)) throw problem(403,'Owner or Admin access is required.');
        return await highlightPhoto(this.env.HIGHLIGHTS,reviewPhoto[1],reviewPhoto[2],url.searchParams.get('download')==='1');
      }
      const social=path.match(/^\/shipping\/api\/social-requests\/([a-f0-9-]{36})$/);
      if (social && method==='POST') {
        if (!['owner','admin','office'].includes(actor.role)) throw problem(403,'Data Entry access is required.');
        if (!uuid.test(social[1])) throw problem(400,'Invalid request ID.');
        const data=await readJSON(request,12000);
        return await submitSocialRequest(this.env.HIGHLIGHTS,actor,social[1],data);
      }
      const evidence=path.match(/^\/shipping\/api\/evidence\/([a-f0-9-]{36})$/i);
      if (method==='GET' && evidence) return readEvidence(this.sql,evidence[1],actor);
      const carrier=path.match(/^\/shipping\/api\/orders\/([a-f0-9-]{36})\/carrier$/i);
      if (method==='GET' && carrier) {
        if (!['owner','admin','office','shipping'].includes(actor.role)) throw problem(403,'Shipping access is required.');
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
        // Each dashboard sends only its own actions. Payment confirmation for trader sales stays on shipping.
        if(body.action.startsWith('campaign.')!==(desk==='promotions'))throw problem(403,'Use the Promotions dashboard for campaign actions.');
        const own=isService ? body.action.startsWith('service.') : isStreamer ? ['giveaway.award','stream.report'].includes(body.action) : isTrader ? ['trader.sale','trader.stock','trader.decline'].includes(body.action) :
          !body.action.startsWith('service.') && !['trader.sale','trader.stock'].includes(body.action);
        if (!own) throw problem(403,'This action belongs to another dashboard.');
        const requestId=request.headers.get('Idempotency-Key'), expected=(request.headers.get('If-Match') || '').replace(/^"(\d+)"$/,'$1');
        if(!uuid.test(requestId || '') || !/^\d+$/.test(expected)) throw problem(400,'Missing change revision or request ID.');
        return Response.json(this.change(body.action,body.data,actor,expected,requestId,fingerprint));
      }
      throw problem(404,'Unknown request.');
    } catch (e) {
      if (!Number.isInteger(e.status) || e.status<400 || e.status>499) {
        console.error('Shipping desk operation failed',e.name);
        return Response.json({error:'The dashboard could not complete this operation.'},{status:500});
      }
      return Response.json({error:e.message},{status:e.status});
    }
  }
}
