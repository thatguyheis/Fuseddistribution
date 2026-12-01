import desk from './desk.html';
import css from './desk.css';
import client from './desk.client.js';
import inventory from './inventory.client.js';
import access from './access.client.js';
import evidence from './evidence.client.js';
import login from './login.html';
import loginClient from './login.client.js';
import loginCss from './login.css';
export {ShippingDesk} from './shipping-desk.js';

const base='/shipping/';
const assets=new Map([
  ['desk.css',[css,'text/css']],['desk.client.js',[client,'text/javascript']],
  ['access.client.js',[access,'text/javascript']],['inventory.client.js',[inventory,'text/javascript']],
  ['evidence.client.js',[evidence,'text/javascript']],['login.css',[loginCss,'text/css']],['login.client.js',[loginClient,'text/javascript']]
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
  return new Response(body,{status,headers:{'Content-Type':type+'; charset=utf-8'}});
}
async function route(request,env) {
  const url=new URL(request.url), path=url.pathname,method=request.method;
  if (path==='/shipping') return Response.redirect(new URL(base,url),308);
  if (!path.startsWith(base)) return page('Not found','text/plain',404);
  const name=path.slice(base.length);
  const asset=assets.get(name);
  if (asset && (method==='GET' || method==='HEAD')) return page(method==='HEAD'?null:asset[0],asset[1]);
  if(name==='login' && method==='GET') return page(login);
  const store=env.SHIPPING.get(env.SHIPPING.idFromName('coins-shipping'));
  if (!name && (method==='GET' || method==='HEAD')) {
    const session=await store.fetch(new Request(new URL('api/session',url),{headers:{Cookie:request.headers.get('Cookie') || ''}}));
    if(session.status!==200 && session.status!==401) return page('Shipping desk temporarily unavailable.','text/plain',503);
    return page(method==='HEAD'?null:(session.ok ? desk : login));
  }
  if(name.startsWith('api/')) {
    if(method!=='GET' && request.headers.get('Origin')!==url.origin) return Response.json({error:'Open the shipping desk to make a change.'},{status:403});
    return store.fetch(request);
  }
  return page('Not found','text/plain',404);
}
export default {
  async fetch(request,env) {
    try {return secure(await route(request,env));}
    catch(error) {
      console.error('Shipping service unavailable',error.name);
      return secure(Response.json({error:'Shipping desk temporarily unavailable.'},{status:503}));
    }
  }
};
