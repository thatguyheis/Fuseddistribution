// Fused Streamer Dashboard: giveaway tracker for live shows. Winners recorded here go to the
// Shipping Dashboard, which confirms each claim and puts the prize on a packing list.
import {renderTrader} from './trader.client.js';

const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money=c=>usd.format(c/100);
const when=s=>new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const channels={auction:'Live auction',whatnot:'Whatnot',tiktok:'TikTok'};
let showFilter='';

// Where a prize is between the stream and the buyer's door.
export function giveawayStage(award,orders){
  if(award.status==='unclaimed')return ['Unclaimed',''];
  if(award.status==='awarded')return ['Waiting for shipping','warn'];
  const o=orders.find(x=>x.id===award.orderId);
  if(!o)return ['Sent to shipping','ok'];
  if(o.status==='delivered')return ['Delivered','ok'];
  if(o.status==='dispatched')return ['Shipped','ok'];
  if(o.status==='hold')return ['On hold at shipping','warn'];
  if(o.status==='packed')return ['Packed','ok'];
  return ['In packing','ok'];
}

export function renderStreamer(container,state,api,section='giveaways'){
  const {el,act,notify,fail,openDialog,closeDialog,button,table,badge,empty,panel,field,input,select}=api;
  if(section==='estimate'){renderTrader(container,state,{...api,sell:false},'quotes');return;}
  const shows=state.shows||[],reserves=state.reserves||[],awards=state.awards||[],orders=state.orders||[],items=state.inventory||[];
  const showName=id=>shows.find(s=>s.id===id)?.name||id;
  const item=sku=>items.find(i=>i.sku===sku);
  const prizeName=r=>r?(item(r.sku)?.name||r.sku):'—';
  const open=reserves.filter(r=>r.unassigned>0);

  function winnerForm(reserveId){
    if(!open.length){notify('No prizes are reserved for a show yet. Ask shipping to reserve giveaway stock.');return;}
    const pick=select(Object.fromEntries(open.map(r=>[r.id,showName(r.showId)+' · '+prizeName(r)+' · '+r.unassigned+' left'])),reserveId||open[0].id);
    const winner=input('text',{required:true,maxLength:96,autocomplete:'off',placeholder:'Their username on the platform'});
    const ref=input('text',{required:true,maxLength:120,autocomplete:'off'});
    const qty=input('number',{required:true,min:1,max:9999,value:'1'});
    const suggest=()=>{const r=reserves.find(x=>x.id===pick.value);ref.value='GA-'+(awards.filter(a=>a.showId===r?.showId).length+1);};
    pick.onchange=suggest;suggest();
    const save=el('button',{type:'submit',class:'button'},'Record winner');
    const form=el('form',{class:'stack'},el('div',{class:'form-grid'},
      field('Show and prize',pick,'reserveId',true),
      field('Winner',winner,'winnerRef'),field('Giveaway number',ref,'awardRef'),field('Prizes won',qty,'qty'),
      el('p',{class:'callout wide'},'Shipping sees the winner right away, confirms the claim and packs the prize, in the winner\'s parcel if they also bought something.')),
      el('div',{class:'actions'},save,button('Cancel',closeDialog,'secondary')));
    form.onsubmit=async e=>{
      e.preventDefault();save.disabled=true;
      try{await act('giveaway.award',{reserveId:pick.value,winnerRef:winner.value,awardRef:ref.value,qty:Math.floor(Number(qty.value))});closeDialog();notify('Winner recorded. Shipping can see it.');}
      catch(err){fail(err);}finally{save.disabled=false;}
    };
    openDialog('Record a giveaway winner',form);
    winner.focus();
  }

  if(section==='prizes'){
    const rows=reserves.map(r=>{
      const i=item(r.sku);
      return [el('div',{},el('strong',{},showName(r.showId)),el('small',{},channels[shows.find(s=>s.id===r.showId)?.channel]||'')),
        el('div',{},prizeName(r),el('small',{},r.sku)),String(r.total),String(r.total-r.released-r.unassigned),String(r.unassigned),
        i?.unitCents?money(i.unitCents):'—',r.unassigned>0?button('Record winner',()=>winnerForm(r.id),'secondary'):'—'];
    });
    container.append(panel('Prize stock by show',
      el('p',{class:'muted compact'},'Shipping reserves giveaway stock for each show. Prizes left can still be given away on air.'),
      rows.length?table(['Show','Prize','Reserved','Given away','Left','Value each',''],rows):empty('No prizes reserved yet','Shipping reserves giveaway stock for a show under Giveaways & inventory. It shows up here.')));
    return;
  }

  // Giveaways: tracker from winner to delivery
  const staged=awards.map(a=>({a,stage:giveawayStage(a,orders)}));
  const count=label=>staged.filter(x=>x.stage[0]===label).length;
  const stats=[['Prizes left to give',open.reduce((n,r)=>n+r.unassigned,0)],['Waiting for shipping',count('Waiting for shipping')],
    ['In packing',staged.filter(x=>['In packing','Packed','Sent to shipping','On hold at shipping'].includes(x.stage[0])).length],['Shipped',count('Shipped')+count('Delivered')]];
  const showOpts={'':'All shows',...Object.fromEntries(shows.filter(s=>awards.some(a=>a.showId===s.id)||reserves.some(r=>r.showId===s.id)).map(s=>[s.id,s.name]))};
  if(!(showFilter in showOpts))showFilter='';
  const filter=select(showOpts,showFilter,{'aria-label':'Show'});
  const list=el('div',{});
  function draw(){
    const shown=staged.filter(x=>!showFilter||x.a.showId===showFilter);
    const rows=shown.map(({a,stage})=>{
      const r=reserves.find(x=>x.id===a.reserveId),i=r&&item(r.sku),o=orders.find(x=>x.id===a.orderId);
      return [el('div',{},el('strong',{},a.winnerRef),el('small',{},a.awardRef)),
        el('div',{},a.qty+' × '+prizeName(r),i?.unitCents?el('small',{},money(i.unitCents*a.qty)):null),
        showName(a.showId),badge(stage[0],stage[1]),o?.tracking?el('small',{},(o.carrier?o.carrier+' ':'')+o.tracking):el('small',{},when(a.at)+' · '+a.actor)];
    });
    const value=shown.reduce((n,{a})=>{const r=reserves.find(x=>x.id===a.reserveId),i=r&&item(r.sku);return n+(i?.unitCents||0)*a.qty;},0);
    list.replaceChildren(rows.length?table(['Winner','Prize','Show','Status','Tracking or recorded'],rows):empty('No winners yet','Use Record winner when you call a giveaway on air.'),
      value?el('p',{class:'muted compact'},'Prize value shown: '+money(value)+' at catalog price.'):null);
  }
  filter.onchange=()=>{showFilter=filter.value;draw();};
  draw();
  container.append(
    el('div',{class:'sc-stats giveaway-stats'},stats.map(([label,n])=>el('div',{class:'sc-stat'},el('span',{},label),el('strong',{},String(n))))),
    el('section',{class:'panel stack'},
      el('div',{class:'panel-head'},el('h2',{},'Giveaway winners'),button('Record winner',()=>winnerForm())),
      el('p',{class:'muted compact'},'Every winner goes to the Shipping Dashboard. Status follows the prize from the stream to the winner\'s door.'),
      el('label',{class:'field'},'Show',filter),list));
}
