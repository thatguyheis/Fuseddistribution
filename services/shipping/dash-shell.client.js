// Shared shell for the standalone Fused dashboards (Traders, Streamers): own sign-in, own API
// namespace, same look as the Shipping Dashboard. Each dashboard supplies its sections and renderer.
import {el} from './ui.client.js';
import {mountSwitcher,sectionNav} from './nav.client.js';

export function startDashboard({base,dept,name,roleLabel,sections,titles,renderSection,dated=[],visible=null}){
  const $=id=>document.getElementById(id);
  const api_=base+'api/';
  const view=$('view'),dialog=$('dialog'),nav=$('nav');
  const first=Object.keys(sections)[0];
  let state,section=first,busy=false,retry=null,toastTimer;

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
  function field(label,ctrl,fieldName,wide=false){if(fieldName)ctrl.name=fieldName;return el('label',{class:'field'+(wide?' wide':'')},label,ctrl);}
  function openDialog(title,...content){$('dialog-title').textContent=title;$('dialog-body').replaceChildren(el('p',{id:'dialog-error',role:'alert',class:'dialog-error'}),...content);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;}
  function closeDialog(){if(dialog.open)dialog.close();}
  $('close-dialog').onclick=closeDialog;

  function signIn(){location.replace(base+'login');}
  async function load(){
    const res=await fetch(api_+'state',{cache:'no-store'});
    if(res.status===401||res.status===403){signIn();throw Error('Please sign in.');}
    if(!res.ok)throw Error('Unable to load the '+name+'. Refresh to try again.');
    state=await res.json();render();
  }
  async function act(action,data){
    if(busy)throw Error('Wait for the current change to finish.');
    busy=true;
    const signature=JSON.stringify([state.revision,action,data]);
    if(!retry||retry.signature!==signature)retry={signature,key:crypto.randomUUID()};
    try{
      const res=await fetch(api_+'action',{method:'POST',headers:{'Content-Type':'application/json','If-Match':String(state.revision),'Idempotency-Key':retry.key},body:JSON.stringify({action,data})});
      if(res.status===401){signIn();throw Error('Your session expired.');}
      let result;try{result=await res.json();}catch{result={};}
      if(!res.ok){if(res.status<500)retry=null;if(res.status===409)await load();throw Error(result.error||'This change could not be saved.');}
      retry=null;await load();return result;
    }finally{busy=false;}
  }
  const api={el,act,notify,fail,render,openDialog,closeDialog,button,table,badge,empty,panel,field,input,select};

  // Navigation: department switcher plus this dashboard's sections (shared with Shipping).
  const sectionLinks=sectionNav(nav);
  // Sections this person may open (all by default).
  const keys=()=>visible?visible(state):Object.keys(sections);
  function renderNav(){
    mountSwitcher(dept,state.actor.role);
    sectionLinks.render({groups:[[null,keys()]],labels:titles,short:sections,current:section});
  }
  window.addEventListener('hashchange',()=>{if(state){closeDialog();sectionLinks.close();render();$('main').focus({preventScroll:true});window.scrollTo(0,0);}});
  $('logout').onclick=async()=>{try{const r=await fetch(api_+'session',{method:'DELETE'});if(!r.ok&&r.status!==401)throw Error('Sign out failed. Try again.');signIn();}catch(e){fail(e);}};

  function render(){
    const key=location.hash.slice(1),allowed=keys();section=allowed.includes(key)?key:allowed[0];
    renderNav();
    $('identity').textContent=state.actor.role==='owner'?'Owner':state.actor.name+' · '+(state.actor.role==='admin'?'Admin':typeof roleLabel==='object'?roleLabel[state.actor.role]||'':roleLabel);
    view.replaceChildren();view.setAttribute('aria-busy','false');
    view.append(el('div',{class:'page-head'},el('div',{},el('h2',{class:'section-title'},titles[section]),
      dated.includes(section)?el('p',{class:'muted compact'},new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}).format(new Date())):null)));
    const content=el('div',{class:'stack'});view.append(content);
    renderSection(content,state,api,section);
    document.title=name+' | '+titles[section];
  }
  load().catch(error=>{view.setAttribute('aria-busy','false');view.replaceChildren(el('p',{role:'alert'},error.message),button('Try again',()=>load().catch(fail)));});
}
