// Shared navigation for every Fused dashboard: a department switcher (only the
// departments this person can open) and grouped section links for the current one.
// Phone: the switcher sits in the top bar; sections become the bottom tab bar, with
// the first three on the bar and the rest under "More" when there are more than four.
import {el} from './ui.client.js';

const departments=[
  {key:'shipping',desk:'shipping',href:'/shipping/',label:'Shipping',roles:['owner','admin','office','shipping','host','trader']},
  {key:'promotions',desk:'promotions',href:'/promotions/',label:'Promotions',roles:['owner','admin','office','stakeholder']},
  {key:'social',desk:'social',href:'/social/',label:'Social media',roles:['owner','admin','office','host','social']},
  {key:'service',desk:'service',href:'/customer-service/',label:'Customer Service',roles:['owner','admin','office','service']},
  {key:'traders',desk:'trader',href:'/traders/',label:'Traders',roles:['owner','admin','trader']},
  {key:'streamers',desk:'streamer',href:'/streamers/',label:'Streamers',roles:['owner','admin','host']},
  {key:'coindesk',desk:'coindesk',href:'/coin-review/',label:'Video review',roles:['owner','admin']}
];
export const departmentsFor=role=>departments.filter(d=>d.roles.includes(role));

// Build the switcher. With one department it is a plain label.
export function deptSwitcher(current,role){
  const labelFor=department=>department.key==='shipping'&&role==='office'?'Data entry':department.label;
  const list=departmentsFor(role);
  const here=departments.find(d=>d.key===current);
  if(list.length<2)return el('div',{class:'dept-switch single'},el('span',{class:'dept-label'},'Department'),el('span',{class:'dept-current'},labelFor(here)));
  const details=el('details',{class:'dept-switch'},
    el('summary',{'aria-label':'Switch department, current: '+labelFor(here)},el('span',{class:'dept-label'},'Department'),el('span',{class:'dept-current'},labelFor(here))),
    // Other departments open through this dashboard's session, so one link reaches them all.
    el('ul',{class:'dept-list'},list.map(d=>el('li',{},el('a',{href:d.key===current?d.href:here.href+'api/open/'+d.desk,'aria-current':d.key===current?'page':null},
      el('span',{},labelFor(d)))))));
  document.addEventListener('click',e=>{if(details.open&&!details.contains(e.target))details.open=false;});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&details.open){details.open=false;details.querySelector('summary').focus();}});
  return details;
}

// Mount the switcher once into the element with id "dept".
export function mountSwitcher(current,role){
  const slot=document.getElementById('dept');
  const logout=document.getElementById('logout')||document.getElementById('signout');
  if(logout&&!document.getElementById('my-account'))logout.before(el('a',{class:'plain',id:'my-account',href:departments.find(d=>d.key===current).href+'api/open/account'},'My account'));
  if(slot&&!slot.dataset.ready){slot.replaceChildren(deptSwitcher(current,role));slot.dataset.ready='1';}
}

// Section navigation. groups: [[heading|null,[key,...]],...]; labels/short: key -> text.
export function sectionNav(nav){
  const menu=el('button',{type:'button',class:'desk-menu','aria-controls':'nav-extra'},'More');
  const setOpen=open=>{menu.setAttribute('aria-expanded',String(open));nav.classList.toggle('menu-open',open);};
  menu.addEventListener('click',()=>setOpen(menu.getAttribute('aria-expanded')!=='true'));
  setOpen(false);
  nav.addEventListener('click',e=>{if(e.target.closest('a'))setOpen(false);});
  document.addEventListener('click',e=>{if(menu.getAttribute('aria-expanded')==='true'&&!nav.contains(e.target))setOpen(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.getAttribute('aria-expanded')==='true'){setOpen(false);menu.focus();}});
  function render({groups,labels,short,current}){
    const items=[];
    for(const [heading,keys] of groups){
      if(!keys.length)continue;
      keys.forEach((key,i)=>items.push({key,heading:i===0?heading:null}));
    }
    const split=items.length>4?3:items.length;
    const build=part=>part.flatMap(({key,heading})=>[
      heading?el('div',{class:'nav-heading','aria-hidden':'true'},heading):null,
      el('a',{class:'nav-link',href:'#'+key,'aria-label':labels[key],'aria-current':current===key?'page':null},
        el('span',{class:'nav-full','aria-hidden':'true'},labels[key]),el('span',{class:'nav-short','aria-hidden':'true'},short[key]||labels[key]))
    ].filter(Boolean));
    const primary=el('div',{class:'nav-group primary'},build(items.slice(0,split)));
    const extra=el('div',{class:'nav-group extra',id:'nav-extra'},build(items.slice(split)));
    menu.classList.toggle('current',items.slice(split).some(i=>i.key===current));
    nav.replaceChildren(primary,...(split<items.length?[menu,extra]:[]));
  }
  return {render,close:()=>setOpen(false)};
}
