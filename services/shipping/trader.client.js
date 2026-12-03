// Fused Trader Dashboard: spot calculator, call list, trader inventory and add-on sales.
const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money = cents => usd.format(cents/100);
const ship = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'});
const saleStatus = {offered:'Awaiting payment',paid:'Paid · on packing list',declined:'Declined',expired:'Parcel shipped first'};
let spotOverride = {silver:null,gold:null};
let spotFeed = null; // {silver,gold,prev}

function prefsKey(actor){return 'fused-trader-prefs:'+actor.id;}
function loadPrefs(actor){
  try {const p=JSON.parse(localStorage.getItem(prefsKey(actor))||'{}');return {premium:Number.isFinite(p.premium)?p.premium:10,rows:p.rows&&typeof p.rows==='object'?p.rows:{}};}
  catch {return {premium:10,rows:{}};}
}
function savePrefs(actor,prefs){try{localStorage.setItem(prefsKey(actor),JSON.stringify(prefs));}catch{}}

async function loadSpot(){
  try {
    const res=await fetch('/api/spot',{cache:'no-store'});
    if(!res.ok)throw Error();
    const data=await res.json();
    if(!(data.silver>0&&data.gold>0))throw Error();
    spotFeed=data;
  } catch {spotFeed=spotFeed||{error:true};}
  return spotFeed;
}
function spotFor(metal){return spotOverride[metal] ?? spotFeed?.[metal] ?? null;}

export function eligibleOrders(state){
  return (state.orders||[]).filter(o=>o.channel==='auction'&&o.settlement==='paid'&&o.buyerRef&&['ready','packed'].includes(o.status));
}
export function saleDisplayStatus(sale,state){
  if(sale.status!=='offered')return sale.status;
  const order=(state.orders||[]).find(o=>o.id===sale.orderId);
  return order&&!['ready','packed'].includes(order.status)?'expired':'offered';
}
export function coinName(state,key){return (state.bullion||[]).find(c=>c.key===key)?.name||key;}

export function renderTrader(container,state,api,section='quotes'){
  const {el,act,notify,fail,openDialog,closeDialog,button,table,badge,empty,panel,field,input,select}=api;
  const prefs=loadPrefs(state.actor);
  const stock=new Map((state.traderStock||[]).map(s=>[s.coinKey,s]));
  const orders=eligibleOrders(state);
  // Streamers use the same estimator without trader stock or add-on sales.
  const canSell=api.sell!==false;

  // Spot prices
  const spotBox=el('div',{class:'spot-grid'});
  function renderSpot(){
    spotBox.replaceChildren();
    for(const metal of ['silver','gold']){
      const price=spotFor(metal), prev=spotFeed?.prev?.[metal];
      const change=price&&prev?((price-prev)/prev*100):null;
      const manual=spotOverride[metal]!=null;
      const box=input('number',{min:0,step:'0.01',value:price?price.toFixed(2):'','aria-label':(metal==='silver'?'Silver':'Gold')+' spot per ounce'});
      box.onchange=()=>{const v=Number(box.value);spotOverride[metal]=v>0?v:null;renderSpot();recalc();};
      spotBox.append(el('div',{class:'spot-card '+metal},
        el('span',{class:'spot-label'},metal==='silver'?'Silver':'Gold',el('small',{},' per troy oz')),
        el('label',{class:'spot-input'},el('span',{'aria-hidden':'true'},'$'),box),
        el('small',{},manual?'Your own price':change==null?'Daily spot':(change>=0?'Up ':'Down ')+Math.abs(change).toFixed(2)+'% since '+spotFeed.prev.date),
        manual?button('Use daily spot',()=>{spotOverride[metal]=null;renderSpot();recalc();},'plain'):null));
    }
    if(spotFeed?.error&&!spotOverride.silver&&!spotOverride.gold)spotBox.append(el('p',{class:'message wide'},'Daily spot is unavailable right now. Type today\'s silver and gold prices to quote.'));
  }

  // Calculator
  const premium=input('number',{step:'0.5',value:String(prefs.premium),'aria-label':'My percent over spot'});
  premium.oninput=()=>{const v=Number(premium.value);if(Number.isFinite(v)){prefs.premium=v;savePrefs(state.actor,prefs);recalc();}};
  const rows=[];
  const calcHeads=['Coin','Melt each','% over spot',canSell?'Sale each':'Value each','Qty','Total',...(canSell?['In stock','']:[])];
  const tbody=el('tbody',{});
  for(const c of state.bullion||[]){
    const own=input('number',{step:'0.5',placeholder:'',value:prefs.rows[c.key]??'','aria-label':'Percent over spot for '+c.name,class:'pct'});
    const qty=input('number',{min:1,max:9999,value:'1','aria-label':'Quantity of '+c.name,class:'qty'});
    const melt=el('span',{}),each=el('strong',{}),total=el('span',{});
    own.oninput=()=>{if(own.value==='')delete prefs.rows[c.key];else prefs.rows[c.key]=Number(own.value);savePrefs(state.actor,prefs);recalc();};
    qty.oninput=recalc;
    const s=stock.get(c.key);
    const sell=button('Sell as add-on',()=>saleForm(c),'secondary');
    const cells=[
      el('div',{},el('strong',{},c.name),el('small',{},c.ozt+' oz '+c.metal)),
      melt,el('div',{class:'pct-cell'},own,el('span',{'aria-hidden':'true'},'%')),each,qty,total,
      ...(canSell?[el('span',{},s?String(s.available):'0'),sell]:[])
    ];
    const heads=calcHeads;
    tbody.append(el('tr',{},cells.map((v,i)=>el('td',{},el('span',{class:'mobile-label','aria-hidden':'true'},heads[i]),el('div',{class:'cell-value'},v)))));
    rows.push({c,own,qty,melt,each,total,sell});
  }
  function quote(row){
    const spot=spotFor(row.c.metal);
    if(!spot)return null;
    const pct=row.own.value===''?Number(premium.value)||0:Number(row.own.value);
    const meltCents=Math.round(spot*row.c.ozt*100);
    const unitCents=Math.round(meltCents*(1+pct/100));
    return {spotCents:Math.round(spot*100),meltCents,unitCents,premiumBp:Math.round(pct*100)};
  }
  function recalc(){
    for(const row of rows){
      row.own.placeholder=String(Number(premium.value)||0);
      const q=quote(row), n=Math.max(1,Math.floor(Number(row.qty.value)||1));
      row.melt.textContent=q?money(q.meltCents):'—';
      row.each.textContent=q?money(q.unitCents):'—';
      row.total.textContent=q?money(q.unitCents*n):'—';
      row.sell.disabled=!q;
    }
  }
  const calc=el('div',{class:'table-wrap desk-records calc'},el('table',{},
    el('thead',{},el('tr',{},calcHeads.map(h=>el('th',{scope:'col'},h)))),tbody));

  function saleForm(c,orderId=''){
    const row=rows.find(r=>r.c.key===c.key), q=quote(row);
    if(!q){notify('Enter a spot price first.');return;}
    if(!orders.length){notify('No paid live auction parcels are open for add-ons right now.');return;}
    const qty=Math.max(1,Math.floor(Number(row.qty.value)||1));
    const orderSel=select(Object.fromEntries(orders.map(o=>[o.id,o.buyerRef+' · '+o.ref+(o.due?' · ships '+ship.format(new Date(o.due)):'')])),orderId||orders[0].id);
    const price=input('number',{min:0.01,step:'0.01',required:true,value:(q.unitCents/100).toFixed(2)});
    const count=input('number',{min:1,max:9999,required:true,value:String(qty)});
    const note=el('textarea',{rows:2,maxLength:300});
    const totalNote=el('p',{class:'muted compact wide'});
    const update=()=>{totalNote.textContent='Total '+money(Math.round(Number(price.value)*100)*(Math.floor(Number(count.value))||0))+'. Melt '+money(q.meltCents)+' each at '+(q.premiumBp/100)+'% over spot.';};
    price.oninput=update;count.oninput=update;update();
    const save=el('button',{type:'submit',class:'button'},'Record add-on sale');
    const form=el('form',{class:'stack'},el('div',{class:'form-grid'},
      el('p',{class:'wide'},el('strong',{},c.name)),
      field('Buyer and open parcel',orderSel,'orderId',true),
      field('Quantity',count,'qty'),field('Sale price each ($)',price,'unitPrice'),totalNote,
      field('Note for the team (optional)',note,'note',true),
      el('p',{class:'callout wide'},'Shipping sees this on the order right away as awaiting payment. It goes on the packing list once the owner or Data entry confirms payment.')),
      el('div',{class:'actions'},save,button('Cancel',closeDialog,'secondary')));
    form.onsubmit=async event=>{
      event.preventDefault();save.disabled=true;
      try{
        await act('trader.sale',{coinKey:c.key,orderId:orderSel.value,qty:Math.floor(Number(count.value)),unitCents:Math.round(Number(price.value)*100),spotCents:q.spotCents,premiumBp:q.premiumBp,note:note.value});
        closeDialog();notify('Add-on recorded. Shipping can see it on the order.');
      }catch(e){fail(e);}finally{save.disabled=false;}
    };
    openDialog('Sell as add-on',form);
  }

  // Call list: live auction buyers whose parcel is still open
  const lines=state.lines||[], shows=state.shows||[], sales=state.traderSales||[];
  const callRows=orders.map(o=>{
    const won=lines.filter(l=>l.orderId===o.id&&l.source==='sale').map(l=>l.description);
    const pending=sales.filter(s=>s.orderId===o.id&&saleDisplayStatus(s,state)==='offered').length;
    const show=shows.find(s=>s.id===o.showId);
    return [el('div',{},el('strong',{},o.buyerRef),el('small',{},o.ref)),show?show.name:'—',
      el('small',{},won.slice(0,3).join(', ')+(won.length>3?' +'+(won.length-3)+' more':'')||'—'),
      o.due?ship.format(new Date(o.due)):'—',pending?badge(pending+' pending','warn'):'—',
      button('Sell add-on',()=>{const r=rows[0];if(r)pickCoin(o.id);},'secondary')];
  });
  function pickCoin(orderId){
    const coinSel=select(Object.fromEntries((state.bullion||[]).map(c=>[c.key,c.name])),'ag-1oz');
    const go=button('Next',()=>{const c=(state.bullion||[]).find(x=>x.key===coinSel.value);closeDialog();saleForm(c,orderId);});
    openDialog('Choose a coin',el('div',{class:'stack'},field('Coin',coinSel),el('div',{class:'actions'},go,button('Cancel',closeDialog,'secondary'))));
  }
  const pastMap=new Map();
  for(const o of state.orders||[]){
    if(o.channel!=='auction'||!o.buyerRef||!['dispatched','delivered'].includes(o.status))continue;
    const p=pastMap.get(o.buyerRef)||{buyer:o.buyerRef,orders:[],items:[]};
    p.orders.push(o.ref);p.items.push(...lines.filter(l=>l.orderId===o.id&&l.source==='sale').map(l=>l.description));
    pastMap.set(o.buyerRef,p);
  }
  const past=[...pastMap.values()];

  // Trader inventory
  const stockRows=(state.bullion||[]).map(c=>{
    const s=stock.get(c.key)||{onHand:0,available:0,bin:''};
    return [c.name,String(s.onHand),String(s.onHand-s.available),String(s.available),s.bin||'—',button('Update',()=>stockForm(c,s),'plain')];
  });
  function stockForm(c,s){
    const onHand=input('number',{min:0,max:1000000,required:true,value:String(s.onHand)}), bin=input('text',{maxLength:80,value:s.bin||''});
    const save=el('button',{type:'submit',class:'button'},'Save');
    const form=el('form',{class:'stack'},el('div',{class:'form-grid'},el('p',{class:'wide'},el('strong',{},c.name)),field('On hand',onHand,'onHand'),field('Bin or location',bin,'bin')),
      el('div',{class:'actions'},save,button('Cancel',closeDialog,'secondary')));
    form.onsubmit=async event=>{
      event.preventDefault();save.disabled=true;
      try{await act('trader.stock',{coinKey:c.key,onHand:Number(onHand.value),bin:bin.value});closeDialog();notify('Trader inventory updated.');}
      catch(e){fail(e);}finally{save.disabled=false;}
    };
    openDialog('Trader inventory',form);
  }

  const recent=sales.slice(0,40).map(s=>{
    const order=(state.orders||[]).find(o=>o.id===s.orderId), st=saleDisplayStatus(s,state);
    return [el('div',{},el('strong',{},order?.buyerRef||'—'),el('small',{},order?.ref||'')),
      s.qty+' × '+coinName(state,s.coinKey),money(s.unitCents)+' each',money(s.unitCents*s.qty),
      badge(saleStatus[st]||st,st==='paid'?'ok':st==='offered'?'warn':''),
      st==='offered'?button('Cancel sale',async ev=>{ev.currentTarget.disabled=true;try{await act('trader.decline',{id:s.id});notify('Sale cancelled. Stock released.');}catch(e){fail(e);}},'plain'):(s.actor||'')];
  });

  const sections={
    quotes:()=>[
      el('section',{class:'panel stack'},
        el('div',{class:'panel-head'},el('h2',{},'Spot price'),button('Refresh spot',async()=>{spotFeed=null;await loadSpot();renderSpot();recalc();},'secondary')),
        el('p',{class:'muted compact'},'Daily silver and gold spot from fuseddistribution.com. Type a price to quote from your own number instead.'),
        spotBox),
      el('section',{class:'panel stack'},
        el('div',{class:'panel-head'},el('h2',{},canSell?'Quick quotes':'Value estimator'),
          el('label',{class:'field premium-field'},'My % over spot',el('div',{class:'pct-cell'},premium,el('span',{'aria-hidden':'true'},'%')))),
        el('p',{class:'muted compact'},canSell?'Your % covers fees and commission. It is saved on this device just for you. Set a different % on any coin to override it.':'Estimate what a coin is worth on air or as a giveaway. Your % is saved on this device just for you. Set a different % on any coin to override it.'),
        calc)],
    calls:()=>[panel('Open live auction parcels',
      el('p',{class:'muted compact'},'Paid live auction buyers whose parcel has not shipped. An add-on goes in the same box. Look up their contact details on the auction platform.'),
      callRows.length?table(['Buyer','Show','Won','Ships','Add-ons',''],callRows):empty('No open live auction parcels','Buyers appear here when a paid live auction sale is imported.')),
      panel('Past live auction buyers',
        el('p',{class:'muted compact'},'Parcels already shipped. Kept for catalogue offers by email later.'),
        past.length?table(['Buyer','Orders','Items won'],past.map(p=>[p.buyer,p.orders.join(', '),el('small',{},p.items.slice(0,4).join(', ')+(p.items.length>4?' +'+(p.items.length-4)+' more':''))])):empty('No past buyers yet'))],
    stock:()=>[panel('Trader inventory',
      el('p',{class:'muted compact'},'Separate from giveaway inventory. Units in an unpaid add-on are held until payment or cancellation.'),
      table(['Coin','On hand','Held','Available','Bin',''],stockRows))],
    sales:()=>[panel('Add-on sales',
      el('p',{class:'muted compact'},'Shipping sees each sale on the order. The owner or Data entry confirms payment on the Shipping Dashboard, which puts it on the packing list.'),
      recent.length?table(['Buyer','Coin','Price','Total','Status',''],recent):empty('No add-on sales yet','Use Sell as add-on on any coin in Quotes.'))]
  };
  container.append(...(sections[section]||sections.quotes)());
  // Quotes need the calculator rows even when another section is shown (Sell add-on from the call list).
  renderSpot();recalc();
  if(!spotFeed)loadSpot().then(()=>{renderSpot();recalc();});
}

// Data entry and owner: confirm payment for trader add-ons (shown on Buyer add-ons).
export function renderTraderPayments(container,state,api){
  const {el,act,notify,fail,openDialog,closeDialog,button,table,badge,empty,panel,field,input}=api;
  const pending=(state.traderSales||[]).filter(s=>saleDisplayStatus(s,state)==='offered');
  const rows=pending.map(s=>{
    const order=(state.orders||[]).find(o=>o.id===s.orderId);
    return [el('div',{},el('strong',{},order?.buyerRef||'—'),el('small',{},order?.ref||'')),s.qty+' × '+coinName(state,s.coinKey),money(s.unitCents*s.qty),s.actor,
      el('div',{class:'actions'},button('Confirm payment',()=>{
        const ref=input('text',{required:true,maxLength:120});
        const save=el('button',{type:'submit',class:'button'},'Confirm and add to packing list');
        const form=el('form',{class:'stack'},field('Payment receipt reference',ref),el('div',{class:'actions'},save,button('Cancel',closeDialog,'secondary')));
        form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await act('trader.paid',{id:s.id,paymentRef:ref.value});closeDialog();notify('Paid. Added to the packing list for '+(order?.ref||'the order')+'.');}catch(err){fail(err);}finally{save.disabled=false;}};
        openDialog('Confirm add-on payment',form);
      }),button('Decline',async ev=>{ev.currentTarget.disabled=true;try{await act('trader.decline',{id:s.id});notify('Add-on declined.');}catch(err){fail(err);}},'plain'))];
  });
  container.append(panel('Trader add-ons awaiting payment',
    el('p',{class:'muted compact'},'Sales recorded by traders from the spot calculator. Confirm payment to put the coin on that order\'s packing list.'),
    rows.length?table(['Buyer','Coin','Total','Trader',''],rows):empty('Nothing awaiting payment')));
}
