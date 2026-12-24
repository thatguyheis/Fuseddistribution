function deskForms(api) {
  const {el}=api;
  const field=(name,label,type='text',options={}) => {
    const input=el('input',{name,type,...options});
    return el('label',{class:'field'},label,input);
  };
  const select=(name,label,options,required=true) => {
    const list=el('select',{name},el('option',{value:''},required?'Choose…':'Separate prize shipment'),
      options.map(([id,text])=>el('option',{value:id},text)));
    list.required=required;
    return el('label',{class:'field'},label,list);
  };
  const text=(name,label,maxlength=120,required=true)=>field(name,label,'text',{maxlength,...(required?{required:true}:{})});
  const amount=(name,label,options={})=>field(name,label,'number',{step:1,required:true,min:1,max:100000,...options});
  const form=(action, fields, button, transform=x=>x) => {
    const submit=el('button',{type:'submit',class:'button'},button);
    const node=el('form',{class:'form-grid'},fields,el('div',{class:'field'},submit));
    node.onsubmit=async event=>{
      event.preventDefault();
      submit.disabled=true;
      try {
        const data=transform(Object.fromEntries(new FormData(node)));
        await api.act(action,data);
      } catch(e){ api.fail(e); }
      finally {submit.disabled=false;}
    };
    return node;
  };
  const actButton=(text,action,data)=> {
    const btn=el('button',{type:'button',class:'secondary'},text);
    btn.onclick=async()=>{
      btn.disabled=true;
      try {await api.act(action,data);} catch(e){api.fail(e);} finally {btn.disabled=false;}
    };
    return btn;
  };
  const block=(name,...body)=>el('section',{class:'panel stack'},el('h2',{},name),body);
  const details=(name,...parts)=>el('details',{},el('summary',{},name),parts);
  const table=(columns,data,empty)=>data.length ?
    el('div',{class:'table-wrap'},el('table',{},el('thead',{},el('tr',{},columns.map(c=>el('th',{scope:'col'},c)))),
      el('tbody',{},data.map(row=>el('tr',{},row.map(c=>el('td',{},c))))))) :
    el('p',{class:'empty'},empty);
  return {el,field,select,text,amount,form,actButton,block,details,table};
}
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const date=s=>new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const sum=(node, content)=>node.append(...content.filter(Boolean));

export function renderInventory(container,state,api) {
  const {el,select,text,amount,form,actButton,block,details,table}=deskForms(api);
  const {inventory,reserves,awards,shows,orders,actor,adjustments}=state;
  const office=['owner','admin','office'].includes(actor.role), ship=office || actor.role==='shipping';
  const items=inventory.map(i=>[i.sku,i.sku+' · '+i.name]);
  const showName=id=>shows.find(s=>s.id===id)?.name || id;
  const skuSelect=()=>select('sku','Stock item',items);
  const showSelect=()=>select('showId','Show',shows.map(s=>[s.id,s.name+' · '+s.channel]));
  const approvedReserves=reserves.filter(r=>r.unassigned>0);
  const labels={awarded:'Awaiting claim',issued:'Issued to packing',unclaimed:'Unclaimed'};
  const stockPanel=block('Stock on hand',table(['SKU and product','Bin','On hand','Reserved','Available','Catalog price'],
    inventory.map(i=>[i.sku+' · '+i.name,i.bin,String(i.onHand),String(i.onHand-i.available),String(i.available),i.unitCents==null?'—':money(i.unitCents)]),
    'Stock items appear here after data entry adds a SKU and records an opening count.'));
  if(office) stockPanel.append(details('Add or edit a stock item', form('stock.save',[
    text('sku','SKU',80),text('name','Product name'),text('bin','Storage bin',80),
    el('label',{class:'field'},'Catalog price in USD (optional)',el('input',{type:'number',min:'0.01',max:'9999999.99',step:'0.01',name:'price'}))],'Save item')));
  if(ship && items.length) stockPanel.append(details('Receive or adjust stock',form('stock.adjust',[
    skuSelect(),amount('delta','Units to add or remove',{min:-100000}),text('ref','Receipt or count reference'),text('reason','Reason',240)
  ],'Record stock adjustment')));
  // Sign up promotion: a freebie for each new account, shipped like any other giveaway prize.
  const promos=shows.filter(s=>s.kind==='promo'), channelNames={auction:'Auction',whatnot:'Whatnot',tiktok:'TikTok'};
  const promoReserves=reserves.filter(r=>promos.some(p=>p.id===r.showId));
  const promoPanel=block('Signup only promotions',el('p',{class:'muted compact'},'These manual prizes do not require a purchase. For first purchase gifts, use the Promotions dashboard.',office?el('a',{href:'/shipping/api/open/promotions'},' Open Promotions'):null),
    table(['Promotion','Freebie','Set aside','Sign ups waiting','Sent to packing','Left'],promoReserves.map(r=>{
      const p=promos.find(x=>x.id===r.showId), list=awards.filter(a=>a.reserveId===r.id);
      const sum=st=>String(list.filter(a=>a.status===st).reduce((n,a)=>n+a.qty,0));
      return [el('div',{},el('strong',{},p.name),el('small',{},channelNames[p.channel]||p.channel)),
        (inventory.find(i=>i.sku===r.sku)?.name||r.sku),String(r.total),sum('awarded'),sum('issued'),String(r.unassigned)];
    }),'No sign up promotion running yet.'));
  if(office && items.length) promoPanel.append(details('Start a sign up promotion',form('promo.start',[
    text('name','Promotion name'),select('channel','Where accounts sign up',Object.entries(channelNames)),
    select('sku','Freebie from stock',inventory.filter(i=>i.available>0).map(i=>[i.sku,i.name+' · '+i.available+' available'])),
    amount('qty','Freebies to set aside')
  ],'Start promotion')));
  const openPromos=promoReserves.filter(r=>r.unassigned>0);
  if(openPromos.length) promoPanel.append(details('Record a new sign up',form('giveaway.award',[
    select('reserveId','Promotion',openPromos.map(r=>[r.id,(promos.find(p=>p.id===r.showId)?.name)+' · '+r.unassigned+' left'])),
    text('winnerRef','New account username or ID',96)
  ],'Record sign up',d=>({...d,awardRef:'signup:'+d.winnerRef.trim().toLowerCase(),qty:1}))));
  const reservations=block('Show reservations',table(['Show','SKU','Reserved at opening','Awaiting award','Issued','Released','Actions'],
    reserves.map(r=>[showName(r.showId),r.sku,String(r.total),String(r.unassigned),String(r.issued),String(r.released),
      ship&&r.unassigned ? actButton('Release unused','giveaway.release',{id:r.id}) : '—']),
    'Reserve prize stock against a show before recording its winners.'));
  if(ship && items.length && shows.length) reservations.append(details('Reserve prizes for a show',form('giveaway.reserve',[
    showSelect(),skuSelect(),amount('qty','Prize units')
  ],'Reserve stock')));
  const awardsPanel=block('Giveaway awards');
  if(approvedReserves.length) awardsPanel.append(details('Record a platform award',form('giveaway.award',[
    select('reserveId','Show and reserved SKU',approvedReserves.map(r=>[r.id,showName(r.showId)+' · '+r.sku+' · '+r.unassigned+' available'])),
    text('awardRef','Platform award reference'),text('winnerRef','Winner account reference',96),amount('qty','Units won',{max:9999})
  ],'Record award')));
  awardsPanel.append(table(['Show or promotion and award','Winner reference','Prize','Status','Shipment or action'],awards.map(a=>{
    const r=reserves.find(x=>x.id===a.reserveId);
    const o=orders.find(x=>x.id===a.orderId);
    let action=o?.ref || '—';
    if(a.status==='awarded' && ship) {
      const show=shows.find(s=>s.id===a.showId);
      const eligible=orders.filter(x=>x.showId===a.showId && x.channel===show?.channel && x.buyerRef===a.winnerRef && x.status==='ready' && ['paid','prize'].includes(x.settlement));
      const claim=form('giveaway.claim',[select('orderId','Approved shipment',eligible.map(x=>[x.id,x.ref]),false)],
        'Confirm claim and send to packing',d=>({...d,id:a.id}));
      action=details('Manage claim',claim,actButton('Mark unclaimed','giveaway.unclaimed',{id:a.id}));
    }
    return [showName(a.showId)+' · '+a.awardRef,a.winnerRef,a.qty+' × '+(r?.sku || ''),labels[a.status]||a.status,action];
  }),'Record each verified winner using the giveaway reference from the platform.'));
  const log=ship&&adjustments.length?details('Recent stock adjustments',table(['Reference','SKU','Quantity','Reason','Recorded by'],
    adjustments.map(a=>[a.ref,a.sku,String(a.delta),a.reason,a.actor+' · '+date(a.at)]),'')):null;
  sum(container,[stockPanel,promoPanel,reservations,awardsPanel,log]);
}

export function renderAddons(container,state,api) {
  const {el,field,select,text,amount,form,actButton,block,details,table}=deskForms(api);
  if(!['owner','admin','office'].includes(state.actor.role)) return;
  const catalog=state.inventory.filter(i=>i.unitCents>0 && i.available>0);
  const orders=state.orders.filter(o=>o.channel==='auction' && o.status==='ready' && o.settlement==='paid' && o.buyerRef);
  const offers=block('Direct auction add-ons',el('p',{},'Record offers made through your approved contact channel. Confirm an external payment to add the item to the packing list.'));
  if(catalog.length && orders.length) offers.append(details('Record a catalog offer',form('addon.offer',[
    select('orderId','Paid auction order',orders.map(o=>[o.id,o.ref])),
    select('sku','Catalog item',catalog.map(i=>[i.sku,i.name+' · '+money(i.unitCents)+' · '+i.available+' available'])),
    amount('qty','Quantity',{max:9999}),text('offerRef','Offer reference'),text('permissionRef','Contact permission record'),
    field('cutoff','Offer cutoff (local time)','datetime-local',{required:true})
  ],'Record offer and reserve stock',d=>({...d,cutoff:new Date(d.cutoff).toISOString()}))));
  else offers.append(el('p',{class:'empty'},'To record an offer, add a priced SKU with available units and import a paid direct-auction order with a buyer reference that is still open for packing.'));
  const status={offered:'Awaiting response',declined:'Declined',paid:'Paid · packing line added',expired:'Closed at cutoff'};
  offers.append(table(['Offer and order','Selection','Cutoff','Status','Action or receipt'],state.offers.map(f=>{
    const order=state.orders.find(o=>o.id===f.orderId);
    let action=f.paymentRef||'—';
    if(f.displayStatus==='offered') {
      action=details('Update offer',form('addon.paid',[text('paymentRef','Confirmed paid receipt reference')],
        'Add paid item to packing list',d=>({...d,id:f.id})),actButton('Record decline','addon.decline',{id:f.id}));
    }
    return [f.offerRef+' · '+(order?.ref || ''),f.qty+' × '+f.sku+' · '+money(f.qty*f.unitCents),date(f.cutoff),status[f.displayStatus],action];
  }),'Recorded offers and payment handoffs appear here.'));
  container.append(offers);
}
