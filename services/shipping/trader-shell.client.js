// Fused Trader Dashboard shell: own sign-in, own API namespace, same look as the Shipping Dashboard.
import {el} from './ui.client.js';
import {renderTrader} from './trader.client.js';

const $=id=>document.getElementById(id);
const base='/traders/api/';
const view=$('view'),dialog=$('dialog'),nav=$('nav');
const sections={quotes:'Quotes',calls:'Call list',stock:'Inventory',sales:'Sales'};
const titles={quotes:'Spot & quick quotes',calls:'Call list',stock:'Trader inventory',sales:'Add-on sales'};
let state,section='quotes',busy=false,retry=null,toastTimer;

function notify(msg){clearTimeout(toastTimer);$('toast').textContent=msg;toastTimer=setTimeout(()=>$('toast').textContent='',6000);}
function fail(error){const msg=error?.message||'The change could not be saved.';const target=dialog.open&&$('dialog-error');if(target)target.textContent=msg;else notify(msg);}
function button(text,fn,cls='button'){return el('button',{type:'button',class:cls,onclick:fn},text);}
function table(head,rows){
  return el('div',{class:'table-wrap desk-records'},el('table',{},
    el('thead',{},el('tr',{},head.map(h=>el('th',{scope:'col'},h)))),
    el('tbody',{},rows.map(row=>el('tr',{},row.map((v,i)=>el('td',{},el('span',{class:'mobile-label','aria-hidden':'true'},head[i]),el('div',{class:'cell-value'},v))))))));
}
function badge(text,tone=''){return el('span',{class:'badge '+tone},text);}
function empty(title,detail){return el('div',{class:'empty'},el('h3',{},title),detail?el('p',{},detail):null);}
function panel(title,...kids){return el('section',{class:'panel stack'},el('div',{class:'panel-head'},el('h2',{},title)),...kids);}
function input(type='text',attrs={}){return el('input',{type,...attrs});}
function select(opts,current='',attrs={}){const s=el('select',attrs,Object.entries(opts).map(([v,l])=>el('option',{value:v},l)));s.value=current;return s;}
function field(label,ctrl,name,wide=false){if(name)ctrl.name=name;return el('label',{class:'field'+(wide?' wide':'')},label,ctrl);}
function openDialog(title,...content){$('dialog-title').textContent=title;$('dialog-body').replaceChildren(el('p',{id:'dialog-error',role:'alert',class:'dialog-error'}),...content);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;}
function closeDialog(){if(dialog.open)dialog.close();}
$('close-dialog').onclick=closeDialog;

function signIn(){location.replace('/traders/login');}
async function load(){
  const res=await fetch(base+'state',{cache:'no-store'});
  if(res.status===401||res.status===403){signIn();throw Error('Please sign in.');}
  if(!res.ok)throw Error('Unable to load the Trader Dashboard. Refresh to try again.');
  state=await res.json();render();
}
async function act(action,data){
  if(busy)throw Error('Wait for the current change to finish.');
  busy=true;
  const signature=JSON.stringify([state.revision,action,data]);
  if(!retry||retry.signature!==signature)retry={signature,key:crypto.randomUUID()};
  try{
    const res=await fetch(base+'action',{method:'POST',headers:{'Content-Type':'application/json','If-Match':String(state.revision),'Idempotency-Key':retry.key},body:JSON.stringify({action,data})});
    if(res.status===401){signIn();throw Error('Your session expired.');}
    let result;try{result=await res.json();}catch{result={};}
    if(!res.ok){if(res.status<500)retry=null;if(res.status===409)await load();throw Error(result.error||'This change could not be saved.');}
    retry=null;await load();return result;
  }finally{busy=false;}
}
const api={el,act,notify,fail,render,openDialog,closeDialog,button,table,badge,empty,panel,field,input,select};

// Navigation: four sections on the phone tab bar; links to the other dashboards under More.
const menu=button('More',()=>setMenuOpen(menu.getAttribute('aria-expanded')!=='true'),'desk-menu');
menu.setAttribute('aria-controls','nav-extra');
function setMenuOpen(open){menu.setAttribute('aria-expanded',String(open));nav.classList.toggle('menu-open',open);}
setMenuOpen(false);
nav.addEventListener('click',e=>{if(e.target.closest('a'))setMenuOpen(false);});
document.addEventListener('click',e=>{if(menu.getAttribute('aria-expanded')==='true'&&!nav.contains(e.target))setMenuOpen(false);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.getAttribute('aria-expanded')==='true'){setMenuOpen(false);menu.focus();}});
function renderNav(){
  const primary=el('div',{class:'nav-group primary'},Object.entries(sections).map(([key,label])=>
    el('a',{class:'nav-link',href:'#'+key,'aria-label':titles[key],'aria-current':section===key?'page':null},
      el('span',{class:'nav-full','aria-hidden':'true'},titles[key]),el('span',{class:'nav-short','aria-hidden':'true'},label))));
  const out=[el('a',{class:'nav-link nav-out',href:'/shipping/'},el('span',{class:'nav-full'},'Shipping Dashboard'),el('span',{class:'nav-short','aria-hidden':'true'},'Shipping'))];
  if(state.actor.role==='owner')out.push(el('a',{class:'nav-link nav-out',href:'/customer-service/'},el('span',{class:'nav-full'},'Customer Service Dashboard'),el('span',{class:'nav-short','aria-hidden':'true'},'Service')));
  const extra=el('div',{class:'nav-group extra',id:'nav-extra'},out);
  nav.replaceChildren(primary,menu,extra);
}
window.addEventListener('hashchange',()=>{if(state){closeDialog();setMenuOpen(false);render();$('main').focus({preventScroll:true});window.scrollTo(0,0);}});
$('logout').onclick=async()=>{try{const r=await fetch(base+'session',{method:'DELETE'});if(!r.ok&&r.status!==401)throw Error('Sign out failed. Try again.');signIn();}catch(e){fail(e);}};

function render(){
  const key=location.hash.slice(1);section=sections[key]?key:'quotes';
  renderNav();
  $('identity').textContent=state.actor.role==='owner'?'Owner':state.actor.name+' · Trader';
  view.replaceChildren();view.setAttribute('aria-busy','false');
  view.append(el('div',{class:'page-head'},el('div',{},el('h1',{},titles[section]),
    section==='quotes'?el('p',{class:'muted compact'},new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}).format(new Date())):null)));
  const content=el('div',{class:'stack'});view.append(content);
  renderTrader(content,state,api,section);
  document.title=titles[section]+' | Fused Trader Dashboard';
}
load().catch(error=>{view.setAttribute('aria-busy','false');view.replaceChildren(el('h1',{},'Fused Trader Dashboard'),el('p',{role:'alert'},error.message),button('Try again',()=>load().catch(fail)));});
