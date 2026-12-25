import servicePage from '../customer-service/service-shell.html';
import serviceLogin from '../customer-service/service-login.html';
import serviceApp from '../customer-service/service-shell.client.js';
import serviceClient from '../customer-service/service.client.js';
import serviceCss from '../customer-service/service.css';
import ui from './ui.client.js';
import navClient from './nav.client.js';
import desk from './desk.html';
import css from './desk.css';
import client from './desk.client.js';
import inventory from './inventory.client.js';
import access from './access.client.js';
import evidence from './evidence.client.js';
import trader from './trader.client.js';
import traderPage from './trader-shell.html';
import traderLogin from './trader-login.html';
import traderApp from './trader-shell.client.js';
import dashShell from './dash-shell.client.js';
import streamerPage from './streamer-shell.html';
import streamerLogin from './streamer-login.html';
import streamerApp from './streamer-shell.client.js';
import streamer from './streamer.client.js';
import socialPage from './social-shell.html';
import socialLogin from './social-login.html';
import socialApp from './social-shell.client.js';
import social from './social.client.js';
import accountPage from './account.html';
import accountClient from './account.client.js';
import accountCss from './account.css';
import login from './login.html';
import loginClient from './login.client.js';
import loginCss from './login.css';
import caLogo from './ca-logo.png';
import promotionsPage from './promotions-shell.html';
import promotionsLogin from './promotions-login.html';
import promotionsApp from './promotions.client.js';
import promotionsCss from './promotions.css';
import welcome from './welcome.html';
import welcomeApp from './welcome.client.js';
import welcomeCss from './welcome.css';
export {ShippingDesk} from './shipping-desk.js';

const commonAssets=[
  ['ui.client.js',[ui,'text/javascript']],['nav.client.js',[navClient,'text/javascript']],['desk.css',[css,'text/css']],
  ['login.css',[loginCss,'text/css']],['ca-logo.png',[caLogo,'image/png']],['login.client.js',[loginClient,'text/javascript']]
];
const serviceAssets=new Map([...commonAssets,['service.css',[serviceCss,'text/css']],
  ['app.client.js',[serviceApp,'text/javascript']],['service.client.js',[serviceClient,'text/javascript']]]);
const traderAssets=new Map([...commonAssets,['dash-shell.client.js',[dashShell,'text/javascript']],['trader-shell.client.js',[traderApp,'text/javascript']],['trader.client.js',[trader,'text/javascript']]]);
const streamerAssets=new Map([...commonAssets,['dash-shell.client.js',[dashShell,'text/javascript']],['streamer-shell.client.js',[streamerApp,'text/javascript']],
  ['streamer.client.js',[streamer,'text/javascript']],['trader.client.js',[trader,'text/javascript']]]);
const socialAssets=new Map([...commonAssets,['dash-shell.client.js',[dashShell,'text/javascript']],['social-shell.client.js',[socialApp,'text/javascript']],['social.client.js',[social,'text/javascript']]]);
const promotionAssets=new Map([...commonAssets,['dash-shell.client.js',[dashShell,'text/javascript']],
  ['promotions.client.js',[promotionsApp,'text/javascript']],['promotions.css',[promotionsCss,'text/css']]]);
const landingAssets=new Map([['/welcome/offer.js',[welcomeApp,'text/javascript']],['/welcome/offer.css',[welcomeCss,'text/css']],['/welcome/ca-logo.png',[caLogo,'image/png']]]);
const shippingAssets=new Map([...commonAssets,
  ['desk.client.js',[client,'text/javascript']],
  ['access.client.js',[access,'text/javascript']],['inventory.client.js',[inventory,'text/javascript']],
  ['evidence.client.js',[evidence,'text/javascript']],
  ['trader.client.js',[trader,'text/javascript']],['streamer.client.js',[streamer,'text/javascript']]
]);
const policy={
  'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
};
function secure(response) {
  const out=new Response(response.body,response);
  for(const [k,v] of Object.entries(policy)) {
    if (!out.headers.has(k)) out.headers.set(k,v);
  }
  return out;
}
function page(body,type='text/html',status=200) {
  return new Response(body,{status,headers:{'Content-Type':type.startsWith('image/')?type:type+'; charset=utf-8'}});
}
function shippingPageFor(role) {
  if (role!=='office') return desk;
  return desk.replaceAll('Fused Shipping Dashboard','Fused Data Entry Dashboard')
    .replaceAll('>Shipping</div>','>Data entry</div>').replace('>Shipping</span>','>Data entry</span>');
}
async function route(request,env) {
  const url=new URL(request.url), path=url.pathname,method=request.method;
  if(path==='/login')return Response.redirect(new URL('/login/',url),308);
  if(path.startsWith('/login/')){
    if(path.startsWith('/login/api/'))return env.SHIPPING.get(env.SHIPPING.idFromName('coins-shipping')).fetch(request);
    if(method!=='GET'&&method!=='HEAD')return page('Method not allowed','text/plain',405);
    const asset=new Map([['/login/',[accountPage,'text/html']],['/login/account.js',[accountClient,'text/javascript']],
      ['/login/account.css',[loginCss+'\n'+accountCss,'text/css']],['/login/ui.client.js',[ui,'text/javascript']]]).get(path);
    return asset?page(method==='HEAD'?null:asset[0],asset[1]):page('Not found','text/plain',404);
  }
  const promotions=path==='/promotions'||path.startsWith('/promotions/');
  if(path.startsWith('/welcome/')){
    const asset=landingAssets.get(path);
    if(asset&&method==='GET')return page(...asset);
    if(!/^\/welcome\/[a-z0-9-]{2,40}\/[a-z0-9-]{2,40}$/.test(path))return page('Offer not found.','text/plain',404);
    if(method==='GET'&&!url.searchParams.has('offer'))return page(welcome);
    if(method!=='GET'&&method!=='POST')return page('Method not allowed','text/plain',405);
    if(method==='POST'&&request.headers.get('Origin')!==url.origin)return Response.json({error:'Open this offer to enroll.'},{status:403});
    return env.SHIPPING.get(env.SHIPPING.idFromName('coins-shipping')).fetch(request);
  }
  const service=path==='/customer-service' || path.startsWith('/customer-service/');
  const traders=path==='/traders' || path.startsWith('/traders/');
  const streamers=path==='/streamers' || path.startsWith('/streamers/');
  const socials=path==='/social' || path.startsWith('/social/');
  const base=promotions ? '/promotions/' : service ? '/customer-service/' : traders ? '/traders/' : streamers ? '/streamers/' : socials ? '/social/' : '/shipping/';
  if (path===base.slice(0,-1)) return Response.redirect(new URL(base,url),308);
  if (!path.startsWith(base)) return page('Not found','text/plain',404);
  const name=path.slice(base.length);
  const asset=(promotions ? promotionAssets : service ? serviceAssets : traders ? traderAssets : streamers ? streamerAssets : socials ? socialAssets : shippingAssets).get(name);
  if (asset && (method==='GET' || method==='HEAD')) return page(method==='HEAD'?null:asset[0],asset[1]);
  if(name==='login' && method==='GET') return page(promotions ? promotionsLogin : service ? serviceLogin : traders ? traderLogin : streamers ? streamerLogin : socials ? socialLogin : login);
  const store=env.SHIPPING.get(env.SHIPPING.idFromName('coins-shipping'));
  if (!name && (method==='GET' || method==='HEAD')) {
    const session=await store.fetch(new Request(new URL('api/session',url),{headers:{Cookie:request.headers.get('Cookie') || ''}}));
    if(session.status!==200 && session.status!==401 && session.status!==403) return page('The Fused Dashboard is temporarily unavailable.','text/plain',503);
    const role=session.ok ? (await session.json()).actor.role : '';
    if (!service && role==='service') return Response.redirect(new URL('/customer-service/',url),302);
    if (!service && !socials && role==='social') return Response.redirect(new URL('/social/',url),302);
    const html=promotions ? (session.ok ? promotionsPage : promotionsLogin) : service ? (session.ok ? servicePage : serviceLogin) : traders ? (session.ok ? traderPage : traderLogin) : streamers ? (session.ok ? streamerPage : streamerLogin) : socials ? (session.ok ? socialPage : socialLogin) : (session.ok ? shippingPageFor(role) : login);
    return page(method==='HEAD'?null:html);
  }
  if(name.startsWith('api/')) {
    if(method!=='GET' && request.headers.get('Origin')!==url.origin) return Response.json({error:'Open the Fused Dashboard to make a change.'},{status:403});
    return store.fetch(request);
  }
  return page('Not found','text/plain',404);
}
export default {
  async fetch(request,env) {
    try {return secure(await route(request,env));}
    catch(error) {
      console.error('Shipping service unavailable',error.name);
      return secure(Response.json({error:'The Fused Dashboard is temporarily unavailable.'},{status:503}));
    }
  }
};
