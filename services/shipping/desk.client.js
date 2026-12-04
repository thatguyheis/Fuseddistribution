import {el} from './ui.client.js';
import {renderAccess} from './access.client.js';
import {casePhotos} from './evidence.client.js';
import {renderAddons,renderInventory} from './inventory.client.js';
import {renderTraderPayments,saleDisplayStatus,coinName} from './trader.client.js';
import {reportRows} from './streamer.client.js';

const $=id=>document.getElementById(id);
const view=$('view'),dialog=$('dialog');
const channels={auction:'General auction',whatnot:'Whatnot',tiktok:'TikTok LIVE'};
const roles={owner:'Owner',admin:'Admin',office:'Data entry',shipping:'Shipping',host:'Streamer',service:'Customer service',trader:'Trader'};
const statuses={ready:'Ready to pack',packed:'Packed',dispatched:'Dispatched',delivered:'Delivered'};
const kinds={clarification:'Lot clarification',packing:'Packing mistake',carrier:'Carrier exception',other:'Other issue'};
const tabs={today:'Today',orders:'Orders & parcels',cases:'Exceptions',inventory:'Giveaways & inventory',shows:'Shows & hosts',addons:'Buyer add-ons',social:'Social requests',access:'Team access',spot:'Spot & add-ons'};
// Short labels for the phone tab bar.
const shortTabs={today:'Today',orders:'Orders',cases:'Exceptions',inventory:'Inventory',shows:'Shows',addons:'Add-ons',social:'Social',access:'Team',spot:'Spot'};
const columns='channel,ref,lineRef,description,qty,settlement,showId,buyerRef,due,sku,lot,bin';
const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
const fmt=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const filters={orders:{text:'',channel:'',status:''},cases:{text:'',status:'open'}};
const leadership=actor=>['owner','admin'].includes(actor?.role);
const managementViews=['today','orders','cases','inventory','shows','addons','social','access'];
let state,tab='today',busy=false,toastTimer,activeOrderId=null,retry=null;
const canOffice=()=>leadership(state.actor)||state.actor.role==='office';
const canShip=()=>['owner','admin','office','shipping'].includes(state.actor.role);
const views={
  owner:managementViews,
  admin:managementViews,
  office:['today','orders','cases','inventory','shows','addons','social'],
  shipping:['today','orders','cases','inventory','shows'],
  host:['today','orders','cases','inventory','shows'],
  trader:['orders','cases','shows']
};
const allowed=key=>views[state.actor.role]?.includes(key);
function human(v){return v?String(v).replace(/^./,s=>s.toUpperCase()):'—';}
function when(v){return v&&Number.isFinite(Date.parse(v))?fmt.format(new Date(v)):'—';}
function dateValue(iso){
  if(!iso)return '';
  const d=new Date(iso);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function iso(s){return s?new Date(s).toISOString():'';}
function notify(msg){clearTimeout(toastTimer);$('toast').textContent=msg;toastTimer=setTimeout(()=>$('toast').textContent='',6000);}
function fail(error){const msg=error?.message||'The action could not be saved.';const target=dialog.open&&$('dialog-error');if(target)target.textContent=msg;else notify(msg);}
function button(text,fn,cls='button'){return el('button',{type:'button',class:cls,onclick:fn},text);}
function table(head,rows){
  const headers=el('thead',{role:'rowgroup'},el('tr',{role:'row'},head.map(label=>el('th',{scope:'col',role:'columnheader'},label))));
  const body=el('tbody',{role:'rowgroup'},rows.map(row=>el('tr',{role:'row'},row.map((value,index)=>
    el('td',{role:'cell'},el('span',{class:'mobile-label','aria-hidden':'true'},head[index]),el('div',{class:'cell-value'},value))))));
  return el('div',{class:'table-wrap desk-records'},el('table',{role:'table'},headers,body));
}
function badge(text,tone=''){return el('span',{class:'badge '+tone},text);}
function empty(title,detail){return el('div',{class:'empty'},el('h3',{},title),detail?el('p',{},detail):null);}
function head(title,actions){return el('div',{class:'page-head'},el('div',{},el('h1',{},title),el('p',{class:'muted compact'},tab==='today'?new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'}).format(new Date()):null)),actions);}
function panel(title,...kids){return el('section',{class:'panel'},el('div',{class:'panel-head'},el('h2',{},title)),...kids);}
function input(type='text',attrs={}){return el('input',{type,...attrs});}
function select(opts,current='',attrs={}){
  const entries=Array.isArray(opts)?opts.map(v=>[v,human(v)]):Object.entries(opts);
  const s=el('select',attrs,entries.map(([value,label])=>el('option',{value},label)));s.value=current;return s;
}
function field(label,ctrl,name,wide=false){if(name)ctrl.name=name;return el('label',{class:'field'+(wide?' wide':'')},label,ctrl);}
function dueField(label,value,required=false){return field(label+' ('+tz+')',input('datetime-local',{required,value:dateValue(value)}),'due');}
function dtList(items){return el('dl',{class:'detail-grid'},items.map(([label,value])=>el('div',{},el('dt',{},label),el('dd',{},value||'—'))));}
function openDialog(title,...content){$('dialog-title').textContent=title;$('dialog-body').replaceChildren(el('p',{id:'dialog-error',role:'alert',class:'dialog-error'}),...content);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;}
function closeDialog(){if(dialog.open)dialog.close();activeOrderId=null;}
$('close-dialog').onclick=closeDialog;
dialog.addEventListener('close',()=>{activeOrderId=null;});
function signIn(){location.replace('/shipping/login');}
async function load(){
  const res=await fetch('/shipping/api/state',{cache:'no-store'});
  if(res.status===401){signIn();throw Error('Please sign in.');}
  if(!res.ok)throw Error('Unable to load the Shipping Dashboard. Refresh to try again.');
  state=await res.json();render();
}
async function act(action,data){
  if(busy)throw Error('Wait for the current change to finish.');
  busy=true;
  const signature=JSON.stringify([state.revision,action,data]);
  if(!retry || retry.signature!==signature)retry={signature,key:crypto.randomUUID()};
  let result;
  try{
    const res=await fetch('/shipping/api/action',{method:'POST',headers:{'Content-Type':'application/json','If-Match':String(state.revision),'Idempotency-Key':retry.key},body:JSON.stringify({action,data})});
    if(res.status===401){signIn();throw Error('Your session expired.');}
    const raw=await res.text();try{result=JSON.parse(raw);}catch{result={error:raw};}
    if(!res.ok){
      if(res.status<500)retry=null;
      if(res.status===409){await load();if(activeOrderId&&dialog.open)openOrder(activeOrderId);}
      throw Error(result.error||result.message||'This change could not be saved.');
    }
    retry=null;
    await load();
    return result;
  }finally{busy=false;}
}
const api={el,act,notify,fail,render,openDialog,closeDialog,button,table,badge,empty,panel,field,input,select};
const nav=$('nav');
// Phone: the nav becomes a bottom tab bar. When a role has more than four views,
// the first three stay on the bar and the rest open from "More".
const menu=button('More',()=>setMenuOpen(menu.getAttribute('aria-expanded')!=='true'),'desk-menu');
menu.setAttribute('aria-controls','nav-extra');
function setMenuOpen(open){
  menu.setAttribute('aria-expanded',String(open));
  nav.classList.toggle('menu-open',open);
}
setMenuOpen(false);
nav.addEventListener('click',event=>{if(event.target.closest('a'))setMenuOpen(false);});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && menu.getAttribute('aria-expanded')==='true'){setMenuOpen(false);menu.focus();}
});
document.addEventListener('click',event=>{
  if(menu.getAttribute('aria-expanded')==='true' && !nav.contains(event.target))setMenuOpen(false);
});
function navLink(key){
  return el('a',{class:'nav-link',href:'#'+key,'aria-label':tabs[key],'aria-current':tab===key?'page':null},
    el('span',{class:'nav-full','aria-hidden':'true'},tabs[key]),el('span',{class:'nav-short','aria-hidden':'true'},shortTabs[key]));
}
function renderNav(){
  const keys=views[state.actor.role];
  const links=keys.map(navLink);
  if(['owner','admin','trader'].includes(state.actor.role))links.push(el('a',{class:'nav-link nav-out',href:'/traders/','aria-label':'Trader Dashboard'},el('span',{class:'nav-full','aria-hidden':'true'},'Trader Dashboard'),el('span',{class:'nav-short','aria-hidden':'true'},'Traders')));
  if(['owner','admin','host'].includes(state.actor.role))links.push(el('a',{class:'nav-link nav-out',href:'/streamers/','aria-label':'Streamer Dashboard'},el('span',{class:'nav-full','aria-hidden':'true'},'Streamer Dashboard'),el('span',{class:'nav-short','aria-hidden':'true'},'Streamers')));
  if(canOffice())links.push(el('a',{class:'nav-link nav-out',href:'/customer-service/','aria-label':'Customer service'},el('span',{class:'nav-full','aria-hidden':'true'},'Customer service'),el('span',{class:'nav-short','aria-hidden':'true'},'Service')));
  const split=links.length>4?3:links.length;
  const primary=el('div',{class:'nav-group primary'},links.slice(0,split));
  const extra=el('div',{class:'nav-group extra',id:'nav-extra'},links.slice(split));
  menu.classList.toggle('current',keys.slice(split).includes(tab));
  nav.replaceChildren(primary,...(split<links.length?[menu,extra]:[]));
}
function navigate(key){if(location.hash==='#'+key){render();return;}location.hash=key;}
window.addEventListener('hashchange',()=>{if(state){closeDialog();setMenuOpen(false);render();$('main').focus({preventScroll:true});}});
$('logout').onclick=async()=>{try{const r=await fetch('/shipping/api/session',{method:'DELETE'});if(!r.ok&&r.status!==401)throw Error('Sign out failed. Please try again.');signIn();}catch(e){fail(e);}};
function formDialog(title,fields,submitText,submit,after){
  activeOrderId=null;
  const save=el('button',{type:'submit',class:'button'},submitText);
  const form=el('form',{class:'stack'},el('div',{class:'form-grid'},fields),el('div',{class:'actions'},save,button('Cancel',closeDialog,'secondary')));
  form.onsubmit=async event=>{
    event.preventDefault();save.disabled=true;
    try{
      const obj=Object.fromEntries(new FormData(form));const message=await submit(obj);
      if(after)after();else closeDialog();
      if(message)notify(message);
    }catch(e){fail(e);}finally{save.disabled=false;}
  };
  openDialog(title,form);return form;
}
function currentOrders(){return state.orders||[];}
function openCases(){return state.cases.filter(c=>c.status==='open');}
function openHolds(id){return openCases().filter(c=>c.orderId===id&&c.blocking);}
function isReleased(o){return ['paid','prize'].includes(o.settlement);}
function orderLabel(o){if(o.status==='ready'&&(!isReleased(o)||openHolds(o.id).length))return 'On hold';return statuses[o.status]||human(o.status);}
function orderTone(o){return orderLabel(o)==='On hold'?'warn':o.status==='delivered'?'ok':'';}
function pendingAddons(id){return (state.traderSales||[]).filter(s=>s.orderId===id&&saleDisplayStatus(s,state)==='offered');}
function orderRow(o){
  const show=state.shows.find(s=>s.id===o.showId);
  const pending=pendingAddons(o.id).length;
  return [button(o.ref,()=>openOrder(o.id),'plain'),el('div',{},channels[o.channel],show?el('small',{},show.name+' · '+show.host):null),
    when(o.due),el('div',{},badge(orderLabel(o),orderTone(o)),pending?el('small',{},pending+' add-on'+(pending>1?'s':'')+' awaiting payment'):null),...(state.actor.role==='trader'?[]:[o.tracking||'—'])];
}
function issueRow(c){
  const order=state.orders.find(o=>o.id===c.orderId);
  return [button(kinds[c.kind]||human(c.kind),()=>caseDetail(c.id),'plain'),order?.ref||'—',el('div',{},c.nextAction,el('small',{},c.owner)),when(c.due),badge(c.status==='open'&&c.blocking?'Shipping hold':human(c.status),c.status==='open'&&c.blocking?'warn':'')];
}
function showToday(){
  view.append(head('Today’s shipping',el('div',{class:'actions'},canOffice()?button(leadership(state.actor)?'Social requests':'Request a coin',()=>navigate('social')):null,button('Refresh',()=>load().catch(fail),'secondary'))));
  const orders=currentOrders(),issues=openCases(),ready=orders.filter(o=>o.status==='ready'&&isReleased(o)&&!openHolds(o.id).length);
  const prizeIds=new Set(state.lines.filter(l=>l.source==='giveaway').map(l=>l.orderId));
  const counts=[['Ready to pack',ready.length],['Open exceptions',issues.length],['Prize parcels due',orders.filter(o=>prizeIds.has(o.id)&&['ready','packed'].includes(o.status)).length],['Awaiting handoff',orders.filter(o=>o.status==='packed').length]];
  view.append(el('div',{class:'stats'},counts.map(([label,count])=>el('div',{class:'stat'},el('span',{},label),el('strong',{},count)))));
  const work=orders.filter(o=>['ready','packed'].includes(o.status));
  const q=panel('Outbound queue',work.length?table(['Order','Source / show','Ship by','Packing status','Tracking'],work.slice(0,12).map(orderRow)):empty('No parcels waiting to ship',canOffice()?'Import a settled sale or enter a packing line to start the queue.':'Orders appear here when data entry imports a settlement.'));
  if(work.length>12)q.append(el('p',{class:'more-note'},'Showing 12 of '+work.length+' parcels waiting. View all orders to see the rest.'));
  q.append(el('div',{class:'actions'},canOffice()?button('Import settlement',importDialog):null,button('View all orders',()=>navigate('orders'),'secondary')));
  const e=panel('Exceptions to follow up',issues.length?table(['Case','Order','Next action / owner','Due','Status'],issues.slice(0,6).map(issueRow)):empty('No open exceptions','Report a problem from its order to assign follow-up.'));
  if(issues.length>6)e.append(el('p',{class:'more-note'},'Showing 6 of '+issues.length+' open exceptions.'),el('div',{class:'actions'},button('View all exceptions',()=>navigate('cases'),'secondary')));
  view.append(el('div',{class:'stack'},q,e));
}
function orderPage(){
  const actions=canOffice()?el('div',{class:'actions'},button('Add packing line',()=>orderForm(),'secondary'),button('Import settlement',importDialog)):null;
  view.append(head(tabs.orders,actions));
  const f=filters.orders,query=input('search',{value:f.text,placeholder:state.actor.role==='trader'?'Order, lot, host…':'Order, lot, tracking, host…'}),ch=select({'':'All channels',...channels},f.channel),st=select({'':'All statuses',ready:'Ready to pack',hold:'On hold',packed:'Packed',dispatched:'Dispatched',delivered:'Delivered'},f.status);
  const results=el('div',{});
  function fill(){
    const key=f.text.trim().toLowerCase(),list=state.orders.filter(o=>{
      if(f.channel&&o.channel!==f.channel)return false;
      if(f.status==='hold'&&orderLabel(o)!=='On hold')return false;
      if(f.status&&f.status!=='hold'&&(o.status!==f.status||(f.status==='ready'&&orderLabel(o)==='On hold')))return false;
      if(!key)return true;
      const show=state.shows.find(s=>s.id===o.showId);
      return [o.ref,...(state.actor.role==='trader'?[]:[o.tracking,o.buyerRef]),show?.name,show?.host,...state.lines.filter(l=>l.orderId===o.id).map(l=>[l.lot,l.sku,l.bin,l.description].join(' '))].join(' ').toLowerCase().includes(key);
    });
    results.replaceChildren(list.length?table(['Order','Source / show','Ship by','Packing status',...(state.actor.role==='trader'?[]:['Tracking'])],list.map(orderRow)):empty(state.orders.length?'No matching orders':'No orders yet',state.orders.length?'Change a filter or search term.':canOffice()?'Add the first packing line or import an authorized settlement.':'Data entry can add orders from an authorized settlement.'));
  }
  query.oninput=()=>{f.text=query.value;fill();};ch.onchange=()=>{f.channel=ch.value;fill();};st.onchange=()=>{f.status=st.value;fill();};
  view.append(el('section',{class:'panel'},el('div',{class:'toolbar'},field('Search orders',query),field('Channel',ch),field('Packing status',st)),results));fill();
}
function orderForm(order){
  const ch=select(channels,order?.channel||'auction'),shows=select({},'');
  function fillShows(){shows.replaceChildren(el('option',{value:''},'No show selected'));for(const s of state.shows.filter(x=>x.channel===ch.value))shows.append(el('option',{value:s.id},s.name+' · '+s.host));}
  fillShows();shows.value=order?.showId||'';ch.onchange=fillShows;
  formDialog('Add a packing line',[
    field('Channel',ch,'channel'),field('Show',shows,'showId'),field('Order / invoice reference',input('text',{required:true,value:order?.ref||''}),'ref'),
    field('Settlement',select({paid:'Paid',unpaid:'Unpaid',pickup:'Pickup',void:'Void',refunded:'Refunded'},order?.settlement||'paid'),'settlement'),
    field('Line reference',input('text',{required:true}),'lineRef'),field('Buyer reference (ID only)',input('text',{value:order?.buyerRef||''}),'buyerRef'),
    field('Item description',input('text',{required:true}),'description',true),field('Quantity',input('number',{min:1,max:9999,required:true,value:1}),'qty'),
    field('Lot number',input(),'lot'),field('SKU',input(),'sku'),field('Bin',input(),'bin'),dueField('Ship by',order?.due)
  ],'Save packing line',async d=>{await act('order.save',{...d,due:iso(d.due)});return 'Packing line saved.';},order?()=>openOrder(order.id):undefined);
}
function csvTemplate(){
  const url=URL.createObjectURL(new Blob([columns+'\r\n'],{type:'text/csv;charset=utf-8'}));
  const a=el('a',{href:url,download:'shipping-settlement-template.csv'});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function importDialog(){
  const upload=input('file',{accept:'.csv,text/csv',required:true});
  formDialog('Import a settlement',[
    el('div',{class:'wide'},el('p',{},'Map one paid, unpaid, pickup, void or refunded line per row. Match existing lines using the channel, order reference and line reference. Use buyer IDs only.'),
      el('p',{class:'muted compact'},'Channel values: auction, whatnot, tiktok. Required fields: channel, ref, lineRef, description, qty, settlement. Keep every template header. Use a date and time with a time zone for due. Maximum 500 rows.'),
      button('Download CSV template',csvTemplate,'secondary')),
    field('Settlement CSV',upload,'file',true)
  ],'Import lines',async()=>{
    const file=upload.files[0];if(!file||file.size>390000)throw Error('Choose a CSV under 390 KB.');
    const r=await act('order.import',{csv:await file.text()});return r.message||'Settlement imported. Check the orders and holds.';
  },()=>{closeDialog();navigate('orders');});
}
function actionButton(label,action,data,after,cls='button'){
  return button(label,async event=>{
    const btn=event.currentTarget;btn.disabled=true;
    try{await act(action,data);after();}catch(e){fail(e);}finally{btn.disabled=false;}
  },cls);
}
function catalogLinks(catalog){
  if(!catalog)return null;
  const links=[];
  for(const [name,url] of [['Catalog lot',catalog.url],['Reference photo',catalog.imageUrl]]){
    try{if(new URL(url).protocol==='https:')links.push(el('a',{href:url,target:'_blank',rel:'noreferrer noopener'},name));}catch{}
  }
  return links.length?el('small',{class:'inline'},links):null;
}
function openOrder(id){
  const o=state.orders.find(s=>s.id===id);if(!o){closeDialog();return;}
  activeOrderId=id;
  const lines=state.lines.filter(l=>l.orderId===id),issues=state.cases.filter(c=>c.orderId===id);
  const locked=['dispatched','delivered'].includes(o.status),holds=openHolds(id).length>0;
  const meta=dtList([['Channel',channels[o.channel]],['Show / host',state.shows.filter(s=>s.id===o.showId).map(s=>s.name+' · '+s.host).join('')],...(state.actor.role==='trader'?[]:[['Buyer reference',o.buyerRef],['Settlement',human(o.settlement)]]),['Ship by',when(o.due)],['Parcel status',badge(orderLabel(o),orderTone(o))]]);
  const rows=lines.map(l=>{
    const pick=input('checkbox',{checked:!!l.picked,disabled:locked||!isReleased(o),'aria-label':'Picked '+l.description});
    pick.onchange=async()=>{
      pick.disabled=true;
      try{await act('line.pick',{id:l.id,picked:pick.checked});if(activeOrderId===id&&dialog.open)openOrder(id);}catch(e){pick.checked=!!l.picked;pick.disabled=false;fail(e);}
    };
    return [canShip()?el('label',{class:'pick-target'},pick):(l.picked?'Yes':'No'),el('div',{},el('strong',{},l.description),el('small',{},[l.sku,l.lot&&'Lot '+l.lot,human(l.source)].filter(Boolean).join(' · ')),catalogLinks(l.catalog)),l.qty,l.bin||'—'];
  });
  const tools=el('div',{class:'actions'});
  tools.append(button(state.actor.role==='trader'?'Request lot clarification':'Report a problem',()=>caseForm(o),'secondary'));
  if(canOffice()&&o.status==='ready'&&o.settlement!=='prize')tools.append(button('Add packing line',()=>orderForm(o),'secondary'));
  if(canShip()&&o.status==='ready'){
    const pack=actionButton('Mark packed','order.advance',{id,status:'packed'},()=>openOrder(id));
    pack.disabled=holds||!isReleased(o)||!lines.length||lines.some(l=>!l.picked);tools.prepend(pack);
  }
  if(canShip()&&o.status==='packed'){
    const hand=button('Hand to carrier',()=>trackingForm(o,true));hand.disabled=holds||!isReleased(o);tools.prepend(hand);
  }
  const events=(state.trackingEvents||[]).filter(t=>t.orderId===id),tracker=el('section',{class:'stack unit'},el('h3',{},'Carrier tracking'),dtList([['Carrier',o.carrier],['Tracking number',o.tracking]]));
  if(canShip())tracker.append(button(locked?'Record carrier event':'Record shipping label',()=>trackingForm(o,false),'secondary'));
  if(state.integrations?.fedex && canShip() && /fed\s*ex/i.test(o.carrier||'') && o.tracking){
    const carrierResult=el('p',{class:'muted','aria-live':'polite'});
    const lookup=button('Check FedEx tracking',async()=>{
      lookup.disabled=true;
      try{
        const res=await fetch('/shipping/api/orders/'+encodeURIComponent(o.id)+'/carrier',{cache:'no-store'});
        if(res.status===401){signIn();return;}
        const info=await res.json();if(!res.ok)throw Error(info.error||'FedEx tracking is unavailable.');
        carrierResult.textContent=[info.status,info.scanDescription,info.scanAt&&when(info.scanAt)].filter(Boolean).join(' · ')||'FedEx has no tracking update.';
      }catch(e){carrierResult.textContent=e.message||'Could not reach FedEx.';}finally{lookup.disabled=false;}
    },'secondary');tracker.append(lookup,carrierResult);
  }else tracker.append(el('small',{},'Carrier events are entered manually.'));
  if(events.length)tracker.append(table(['Event','Carrier note','Recorded'],events.map(t=>[human(t.event),t.detail||'—',when(t.createdAt)])));
  const content=el('div',{class:'stack'},meta,holds?el('p',{class:'message'},'Shipping hold. Resolve the blocking exception before dispatch.'):null,
    !isReleased(o)&&state.actor.role!=='trader'?el('p',{class:'message'},'Shipping is held for settlement: '+human(o.settlement)+'.'):null,
    pendingAddons(id).length?el('div',{class:'message'},el('strong',{},'Add-on sold, awaiting payment. '),pendingAddons(id).map(s=>s.qty+' × '+coinName(state,s.coinKey)+' (sold by '+s.actor+')').join('; ')+'. It joins the packing list once payment is confirmed. Hold the parcel if it is about to ship.'):null,
    el('section',{class:'stack unit'},el('h3',{},'Packing list'),rows.length?table(['Picked','Item','Qty','Bin'],rows):empty('No packing lines'),tools),
    issues.length?el('section',{class:'stack unit'},el('h3',{},'Order exceptions'),table(['Case','Order','Next action / owner','Due','Status'],issues.map(issueRow))):null,state.actor.role==='trader'?null:tracker);
  const subjects=new Set([id,o.ref,...lines.map(l=>l.id),...issues.map(c=>c.id)]),recent=(state.activity||[]).filter(a=>subjects.has(a.subject));
  if(recent.length&&state.actor.role!=='trader')content.append(el('section',{class:'stack unit'},el('h3',{},'Recent activity'),timeline(recent)));
  openDialog('Order '+o.ref,content);
}
function trackingForm(o,handoff){
  const locked=['dispatched','delivered'].includes(o.status);
  const options=o.status==='delivered'?['exception','returned']:locked?['in transit','exception','delivered','returned']:['label created'];
  formDialog(handoff?'Hand parcel to carrier':'Record carrier event',[
    field('Carrier',input('text',{required:true,value:o.carrier||'',readOnly:locked}),'carrier'),field('Tracking number',input('text',{required:true,value:o.tracking||'',readOnly:locked}),'tracking'),
    !handoff?field('Event',select(options,options[0]),'event'):null,
    !handoff?field('Carrier note',el('textarea',{rows:2,maxLength:600}),'detail',true):null
  ],handoff?'Confirm handoff':'Save event',async d=>{await act(handoff?'order.advance':'order.tracking',{id:o.id,...(handoff?{status:'dispatched'}:{}),...d});return handoff?'Handoff recorded.':'Tracking event saved.';},()=>openOrder(o.id));
}
function caseForm(o){
  const pre=['ready','packed'].includes(o.status),show=state.shows.find(s=>s.id===o.showId);
  const trader=state.actor.role==='trader';
  const hold=input('checkbox',{checked:pre&&!trader,disabled:!pre});
  formDialog(trader?'Request lot clarification':'Report an order problem',[
    trader?null:field('Case type',select(kinds,'clarification'),'kind'),field('Assign to',input('text',{required:true,maxLength:100,value:show?.host||state.actor.name}),'owner'),
    field('What happened?',el('textarea',{required:true,rows:3,maxLength:600}),'detail',true),
    field('Next action',input('text',{required:true,maxLength:320}),'nextAction',true),dueField('Follow up by','',true),
    trader?null:el('label',{class:'field'},hold,'Hold parcel at packing bench')
  ],trader?'Request clarification':'Open exception',async d=>{await act('case.open',{orderId:o.id,kind:'clarification',...d,due:iso(d.due),blocking:!trader&&hold.checked});return 'Exception opened.';},()=>openOrder(o.id));
}
function caseDetail(id){
  const c=state.cases.find(x=>x.id===id);if(!c)return;activeOrderId=null;
  const o=state.orders.find(x=>x.id===c.orderId),edit=c.status==='open'&&(canShip()||state.actor.role==='host'&&c.kind==='clarification'&&c.owner===state.actor.name);
  const content=el('div',{class:'stack'},dtList([['Order',o?.ref],['Status',c.status==='open'&&c.blocking?'Open · shipping hold':human(c.status)],['Assigned to',c.owner],['Follow up by',when(c.due)],['Reported by',c.createdBy],['Opened',when(c.createdAt)]]),
    el('div',{},el('h3',{},'Reported problem'),el('p',{},c.detail)),el('div',{},el('h3',{},'Next action'),el('p',{},c.nextAction)));
  if(state.actor.role!=='trader')content.append(casePhotos(c,state,{...api,act:async(action,data)=>{const result=await act(action,data);caseDetail(id);return result;}}));
  if(c.resolution)content.append(el('div',{},el('h3',{},'Resolution'),el('p',{},c.resolution),el('small',{},[c.resolvedBy,when(c.resolvedAt)].join(' · '))));
  content.append(el('div',{class:'actions'},edit?button('Resolve exception',()=>formDialog('Resolve exception',[field('Resolution',el('textarea',{rows:3,required:true,maxLength:600}),'resolution',true)],'Save resolution',async d=>{await act('case.resolve',{id,...d});return 'Exception resolved.';},()=>caseDetail(id))):null,
    edit?button('Edit follow-up',()=>formDialog('Edit exception follow-up',[field('Assigned to',input('text',{value:c.owner,required:true}),'owner'),dueField('Follow up by',c.due,true),field('Next action',input('text',{value:c.nextAction,required:true,maxLength:320}),'nextAction',true)],'Save follow-up',async d=>{await act('case.update',{id,...d,due:iso(d.due)});return 'Follow-up updated.';},()=>caseDetail(id)),'secondary'):null,
    o?button('View order',()=>openOrder(o.id),'secondary'):null));
  openDialog(kinds[c.kind]||'Order exception',content);
}
function casesPage(){
  view.append(head(tabs.cases,button('Refresh exceptions',()=>load().catch(fail),'secondary')));
  const results=el('div',{}),f=filters.cases,q=input('search',{value:f.text,placeholder:'Order, owner or action'}),s=select({'':'All cases',open:'Open',resolved:'Resolved'},f.status);
  function fill(){
    const k=f.text.trim().toLowerCase(),items=state.cases.filter(c=>(!f.status||f.status===c.status)&&[c.owner,c.detail,c.nextAction,c.kind,state.orders.find(o=>o.id===c.orderId)?.ref].join(' ').toLowerCase().includes(k));
    results.replaceChildren(items.length?table(['Case','Order','Next action / owner','Due','Status'],items.map(issueRow)):empty('No matching exceptions',state.actor.role==='trader'?'Open an order and request lot clarification.':'Use “Report a problem” on an order to open a case.'));
  }
  q.oninput=()=>{f.text=q.value;fill();};s.onchange=()=>{f.status=s.value;fill();};
  view.append(el('section',{class:'panel'},el('div',{class:'toolbar'},field('Find a case',q),field('Status',s)),results));fill();
}
function showForm(s){
  formDialog(s?'Edit show':'Add a show',[
    el('small',{class:'wide'},'For general auctions, enter the auction platform’s sale ID to match catalog lots and reference photos.'),field('Show reference',input('text',{required:true,value:s?.id||'',readOnly:!!s}),'id'),
    field('Channel',select(channels,s?.channel||'auction'),'channel'),field('Show name',input('text',{required:true,value:s?.name||''}),'name',true),
    field('Host',input('text',{required:true,value:s?.host||''}),'host'),field('Cohosts',input('text',{value:s?.cohosts||''}),'cohosts'),
    field('Internal fulfillment contact',input('text',{value:s?.contact||''}),'contact',true)
  ],'Save show',async d=>{await act('show.save',d);return 'Show roster saved.';});
}
function showsPage(){
  view.append(head(tabs.shows,canOffice()?button('Add a show',()=>showForm()):null),panel('Show roster',state.shows.length?table(['Show','Channel','Host / cohosts','Fulfillment contact',''],state.shows.map(s=>[el('div',{},el('strong',{},s.name),el('small',{},s.kind==='promo'?'Sign up promotion · '+s.id:s.id)),channels[s.channel],el('div',{},s.host,el('small',{},s.cohosts||'')),s.contact||'—',canOffice()?button('Edit',()=>showForm(s),'plain'):null])):empty('No shows in the roster',canOffice()?'Add the show reference and the host who can clarify lots.':'Show hosts and contacts appear here once entered by data entry.')));
}
const actionLabels={'line.pick':'Packing line updated','order.save':'Packing line saved','order.advance':'Parcel status updated','order.tracking':'Carrier event recorded','case.open':'Exception opened','case.update':'Exception updated','case.resolve':'Exception resolved','order.import':'Settlement imported'};
function timeline(items){return el('ul',{class:'scroll-list compact'},items.slice(0,12).map(a=>el('li',{},[when(a.at),a.actor,actionLabels[a.action]||human(a.action.replaceAll('.',' '))].join(' · '))));}
function socialInbox(){
  const body=el('div',{class:'stack','aria-busy':'true'});
  const message=el('p',{role:'status',class:'muted compact'},'Loading incoming requests…');
  const results=el('div');
  const more=button('Load older requests',()=>loadInbox(false),'secondary');
  const refresh=button('Refresh inbox',()=>loadInbox(true),'secondary');
  more.hidden=true;
  body.append(message,results,el('div',{class:'actions'},refresh,more));
  let before=null,rows=[],loading=false;
  async function loadInbox(reset){
    if(loading)return;
    loading=true;refresh.disabled=more.disabled=true;body.setAttribute('aria-busy','true');
    message.textContent='Loading incoming requests…';
    try{
      const res=await fetch('/shipping/api/social-requests'+(reset||before===null?'':'?before='+before),{cache:'no-store'});
      if(res.status===401){signIn();return;}
      const reply=await res.json();
      if(!res.ok)throw Error(reply.error||'Could not load incoming requests.');
      before=reply.next;
      rows=reset?reply.items:[...rows,...reply.items];
      more.hidden=before===null;
      results.replaceChildren(rows.length?table(['Requested coin','Sent by','Platform','Needed by','Received'],rows.map(r=>[
        el('div',{class:'social-request-text'},r.highlight||'No written description',el('small',{},'Ref: '+r.id.slice(0,8))),
        r.name||'—',r.platform||'—',r.deadline?[r.deadline,r.deadlineTime].filter(Boolean).join(' '):'—',when(r.submitted)
      ])):empty(before===null?'No social requests yet':'No social requests in the latest entries',
        before===null?'Requests submitted by your team will appear here.':'Load older requests to keep looking.'));
      message.textContent=rows.length?rows.length+' request'+(rows.length===1?'':'s')+' shown.':'';
    }catch(error){
      message.textContent=(error.message||'Could not load incoming requests.')+' Use Refresh inbox to try again.';
    }finally{
      loading=false;refresh.disabled=more.disabled=false;body.setAttribute('aria-busy','false');
    }
  }
  loadInbox(true);
  return {element:panel('Incoming social requests',body),refresh:()=>loadInbox(true)};
}
function socialRequestsPage(){
  view.append(head(tabs.social));
  const inbox=leadership(state.actor)?socialInbox():null;
  if(inbox)view.append(inbox.element);
  let pending=null;
  let sending=false;
  const status=el('p',{role:'status','aria-live':'polite',class:'muted compact'});
  const save=el('button',{type:'submit',class:'button'},'Send to social team');
  const coin=el('textarea',{required:true,maxLength:2400,rows:4,placeholder:'Example: 1881-S Morgan dollar. Show both sides if one is available.'});
  const fields=[
    field('Requested coin',coin,'highlight',true),
    field('Social platform (optional)',input('text',{maxLength:100,placeholder:'Facebook, Instagram, TikTok…'}),'platform'),
    field('Needed by (optional)',input('date'),'deadline')
  ];
  const form=el('form',{class:'stack'},el('div',{class:'form-grid'},fields),el('div',{class:'actions'},save),status);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(sending)return;
    const data=Object.fromEntries(new FormData(form));
    if(!data.highlight.trim()){status.textContent='Enter the coin someone asked for.';coin.focus();return;}
    const signature=JSON.stringify(data);
    if(!pending || pending.signature!==signature)pending={id:crypto.randomUUID(),signature};
    sending=true;save.disabled=true;status.textContent='Sending…';
    try {
      const res=await fetch('/shipping/api/social-requests/'+pending.id,{method:'POST',headers:{'Content-Type':'application/json'},body:signature});
      if(res.status===401){signIn();return;}
      const reply=await res.json();
      if(!res.ok || reply.id!==pending.id)throw Error(reply.error||'Could not confirm the request. Try sending again.');
      status.textContent='Sent to the social team. Reference: '+reply.id.slice(0,8)+'.';
      form.reset();pending=null;coin.focus();inbox?.refresh();
    } catch(error){status.textContent=error.message||'Could not send the request. Try again.';}
    finally{sending=false;save.disabled=false;}
  });
  view.append(panel('Submit a coin request',el('p',{class:'muted compact'},'Log the coin someone asked to see. Include the year, mint mark, denomination, or any details they gave you. No customer contact information is needed.'),form));
}

function render(){
  if(state.actor.role==='service'){location.replace('/customer-service/');return;}
  const key=location.hash.slice(1);tab=allowed(key)?key:views[state.actor.role][0];
  renderNav();
  const roleName=roles[state.actor.role]||state.actor.role;
  $('identity').textContent=state.actor.name===roleName?roleName:state.actor.name+' · '+roleName;
  view.replaceChildren();view.setAttribute('aria-busy','false');
  if(tab==='today')showToday();else if(tab==='orders')orderPage();else if(tab==='cases')casesPage();else if(tab==='shows')showsPage();else if(tab==='social')socialRequestsPage();
  else{
    view.append(head(tabs[tab]));const content=el('div',{class:'stack'});view.append(content);
    ({inventory:(c,st,a)=>{renderInventory(c,st,a);streamReportsPanel(c);},addons:(c,st,a)=>{renderTraderPayments(c,st,a);renderAddons(c,st,a);},access:renderAccess})[tab](content,state,api);
  }
  document.title=tabs[tab]+' | Fused Shipping Dashboard';
}
// Owner and data entry: stream reports from the Streamer Dashboard, with the freebies they took from stock.
function streamReportsPanel(container){
  const reports=state.streamReports||[];
  if(!['owner','admin','office'].includes(state.actor.role)||!reports.length)return;
  const showName=id=>state.shows.find(s=>s.id===id)?.name||id;
  container.append(panel('Stream reports',el('p',{class:'muted compact'},'Posted by streamers on the Streamer Dashboard. Freebies used are already taken out of stock above.'),
    table(['Stream','Streamer','Sales','Freebies used','Note'],reportRows(reports.slice(0,30),api,showName,true))));
}
load().catch(error=>{
  view.setAttribute('aria-busy','false');view.replaceChildren(el('h1',{},'Fused Shipping Dashboard'),el('p',{role:'alert'},error.message),button('Try again',()=>load().catch(fail)));
});
