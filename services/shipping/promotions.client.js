import {startDashboard} from './dash-shell.client.js';

const leadership=role=>role==='owner'||role==='admin';
const displayDate=value=>new Date(value).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});
const percent=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—';
const stages={pending:'Match winner',bid:'Check payment',issued:'In packing',declined:'Declined',reversed:'Reversed'};
const placementLabel=source=>source==='reel-qr'?'Video QR code':source==='reel-link'?'Clickable link':source;
let selected='';
function render(target,state,api,section){
  const {el,button,badge,table,panel,field,input,select,empty,openDialog,closeDialog,act,notify,fail}=api;
  const manager=leadership(state.actor.role);
  const note=s=>el('p',{class:'muted compact'},s);
  const text=(name,label,attrs={})=>field(label,input('text',{required:true,maxLength:96,...attrs}),name);
  const date=(name,label)=>field(label,input('datetime-local',{required:true,step:1}),name);
  const check=(name,label)=>field(label,input('checkbox',{required:true}),name,true);
  const c=state.campaigns.find(x=>x.id===selected)||state.campaigns[0];
  function form(action,label,fields,build){
    const submit=el('button',{type:'submit',class:'button'},label);
    const f=el('form',{class:'form-grid'},fields,el('div',{class:'actions wide'},submit));
    f.oninput=()=>{
      const message=document.getElementById('dialog-error');
      if(message)message.textContent='';
    };
    f.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        const data=build(Object.fromEntries(new FormData(f)));
        const result=await act(action,data);
        if(action==='campaign.create'){
          selected=result.id;
          if(location.hash==='#share')api.render();
          else location.hash='share';
        }
        closeDialog();notify('Saved. The dashboard is up to date.');
      }catch(error){
        fail(error);
        document.getElementById('dialog-error')?.scrollIntoView({block:'nearest'});
      }finally{submit.disabled=false;}
    };
    return f;
  }
  function create(){
    const items=state.stock.filter(s=>s.available>0);
    if(!items.length||!state.shows.length){
      openDialog('Prepare the auction',note('Create a direct auction in Shows & hosts and record stock in Giveaways & inventory.'),
        el('a',{class:'button',href:'/promotions/api/open/shipping'},'Go to Shipping'));return;
    }
    openDialog('New first purchase offer',el('div',{class:'stack'},
      note('Fused creates a QR code and a clickable link. Customers sign up here with their name and email. After the auction, compare those details with paid winners. No referral code is needed on the auction site.'),
      note('Use the exact product name customers should see. For gold, include the weight and purity. For a Goldback, specify the denomination.'),
      form('campaign.create','Reserve stock and open offer',[
        text('name','Public offer name',{maxLength:80}),
        field('Auction',select(Object.fromEntries(state.shows.map(s=>[s.id,s.name+' · '+s.id])),state.shows[0].id),'showId'),
        [1,2,3].flatMap(i=>[
          field('Gift '+i+(i===1?'':' (optional)'),select({'':'Choose stock',...Object.fromEntries(items.map(x=>[x.sku,x.name+' · '+x.available+' available']))},'',{required:i===1}),'sku'+i),
          field('Units for gift '+i,input('number',{min:1,max:1000,required:i===1}),'qty'+i)
        ]),
        date('deadline','Payment deadline (local time)'),
        field('Official auction link',input('url',{required:true,value:'https://auctions.coinssince1994.com/',maxLength:350}),'auctionUrl'),
        field('Additional terms, shipping region and exclusions',el('textarea',{required:true,rows:3,maxLength:600}),'terms',true),
        field('Extra link names (optional, separate with commas)',input('text',{placeholder:'Facebook Live, Printed flyer',maxLength:800}),'extraLinks',true),
        check('approved','The auction team approved the offer, dates, product, link and terms. Each eligible buyer gets one item.')
      ],d=>({
        name:d.name,showId:d.showId,approved:d.approved==='on',terms:d.terms,auctionUrl:d.auctionUrl,
        gifts:[1,2,3].filter(i=>d['sku'+i]||d['qty'+i]).map(i=>({sku:d['sku'+i],qty:Number(d['qty'+i])})),
        deadline:new Date(d.deadline).toISOString(),extraLinks:d.extraLinks.trim()
      }))));
  }
  const tools=el('div',{class:'toolbar'});
  if(c){
    selected=c.id;
    const picker=select(Object.fromEntries(state.campaigns.map(x=>[x.id,x.name+' · '+x.showId])),c.id);
    picker.onchange=()=>{selected=picker.value;api.render();};
    tools.append(field('Campaign',picker));
  }
  tools.append(button('Refresh',()=>location.reload(),'secondary'));
  if(manager)tools.append(button('New campaign',create));
  target.append(tools);
  if(!c){target.append(empty('No first purchase campaigns yet',manager?'Choose New campaign to set aside one item per enrollment.':'Leadership will open the first offer.'));return;}
  const sources=state.sources.filter(x=>x.campaign===c.id);
  const sum=key=>sources.reduce((n,s)=>n+s[key],0);
  const open=c.status==='open'&&c.deadline>=state.asOf,full=sum('waiting')+c.issued>=c.capacity;
  const status=c.status==='closed'?'Closed':c.deadline<state.asOf?'Review only':!open?'Paused':full?'Full':'Open';
  target.append(el('div',{class:'campaign-strip'},el('div',{},el('strong',{},c.name),el('p',{},'Auction '+c.showId+' · Pay by '+displayDate(c.deadline)+' local time')),badge(status,open&&!full?'ok':'warn')));
  if(section==='results'){
    const joined=sum('joined'),paid=sum('paid');
    const steps=[['Enrollments',joined],['Matched bidders',sum('bidders')],['First paid buyers',paid],['Gifts picked',sum('picked')],['Gifts shipped',sum('shipped')]];
    target.append(el('div',{class:'stats'},[['Page loads',sum('visits')],['Awaiting review',sum('waiting')],['Spots left',c.gifts.reduce((n,g)=>n+g.remaining,0)],['Signup to paid',percent(paid,joined)]].map(([label,n])=>
      el('div',{class:'stat'},el('span',{},label),el('strong',{},n)))),
      panel('From signup to shipment',el('div',{class:'funnel'},steps.map(([label,n])=>
        el('div',{},el('span',{},label),el('progress',{value:n,max:Math.max(1,joined),'aria-label':label}),el('strong',{},n)))),
        note('Each entry counts under its first signup link, including entries later declined. Only verified matches count as bidders. With a paid winners list alone, other bidders are unknown. Reversals reduce paid totals.')),
      panel('Giveaway stock',table(['Item','Set aside','Spots left','Held','Issued'],c.gifts.map(g=>[g.name,g.total,g.remaining,g.held,g.issued]))),
      panel('Where signups came from',table(['Placement','Page loads','Signups','Bidders','Paid','Shipped','Paid / signups'],sources.map(s=>[placementLabel(s.source),s.visits,s.joined,s.bidders,s.paid,s.shipped,percent(s.paid,s.joined)])),
        note('Page loads can include repeat visits and shared links. They do not measure unique viewers or prove a video caused a purchase.')),
      note('Updated '+displayDate(state.asOf)+' · '+c.capacity+' reserved at launch · '+sum('reversed')+' reversals'));
    if(state.queue&&sum('waiting'))target.prepend(el('a',{href:'#review',class:'callout'},'Review '+sum('waiting')+' pending entries before packing →'));
    return;
  }
  const offer=state.offers.find(o=>o.id===c.id);
  if(section==='share'){
    const controls=el('div',{class:'actions'});
    function control(action,label,detail){
      controls.append(button(label,()=>openDialog(label,note(detail),form('campaign.'+action,label,[],()=>({campaign:c.id}))), 'secondary'));
    }
    if(manager&&c.status!=='closed'){
      if(c.deadline<state.asOf)control('close','Close and release stock','Finish reviews first. This removes names and emails and releases all unused units.');
      else if(open)control('pause','Pause enrollment','Existing entries still qualify and can be reviewed.');
      else control('resume','Resume enrollment','Public links will accept entries again.');
    }
    target.append(panel('Offer details',note(offer.terms),el('a',{href:offer.auctionUrl,rel:'noreferrer',target:'_blank'},'Check auction destination ↗'),controls));
    if(!open||full){target.append(note('Links are available when enrollment is open and spots remain.'));return;}
    target.append(note('Show the video QR code on screen and put the clickable link in the caption. Both open the Fused signup form. Match signups to paid winners in Review.'));
    for(const s of sources){
      const path=c.id+'/'+s.source,link=location.origin+'/welcome/'+path,qr='/promotions/api/qr/'+path+'.svg';
      const copy=button('Copy link',async()=>{try{await navigator.clipboard.writeText(link);notify('Link copied.');}catch{openDialog('Copy link',input('text',{readOnly:true,value:link}));}});
      target.append(el('section',{class:'panel qr-card'},el('img',{src:qr,alt:'QR code for '+s.source,width:150,height:150}),
        el('div',{class:'stack'},el('h3',{},placementLabel(s.source)),el('a',{href:link,target:'_blank',rel:'noreferrer'},link),
          el('div',{class:'actions'},copy,el('a',{href:qr,download:c.id+'-'+s.source+'.svg',class:'secondary'},'Download QR')))));
    }
    return;
  }
  if(section==='history'){
    const events=state.events.filter(event=>event.campaign===c.id);
    target.append(panel('Recent decisions',note('Showing this campaign’s actions from the latest 300 promotion events.'),
      table(['When','Team member','Role','Action','Entry'],events.map(e=>[displayDate(e.at),e.actor,e.role==='office'?'Data entry':e.role,e.action,e.lead.slice(0,8)||'Campaign']))));
    return;
  }
  function review(entry){
    const id={id:entry.id,campaign:c.id};
    const match=entry.stage==='pending';
    const identity=()=>[
      field('Email from winner record',input('email',{required:true,maxLength:254,autocomplete:'off'}),'email'),
      text('buyer','Stable buyer ID'),
      check('matched','I matched the auction name and email and confirmed a bid in this auction after signup.')
    ];
    const editor=form(match?'campaign.winner':'campaign.issue','Add gift to paid order',[
      ...(match?identity():[]),text('ref','Paid order reference',{maxLength:120}),date('paidAt','First payment time (local)'),
      text('evidence','History report reference',{maxLength:120}),
      check('historyChecked','I verified the first paid purchase across the full account history and confirmed the winning invoice.')
    ],d=>({...id,...d,matched:d.matched==='on',historyChecked:d.historyChecked==='on',paidAt:new Date(d.paidAt).toISOString()}));
    const bidOnly=match?el('details',{},el('summary',{},'Record a bid without payment'),form('campaign.bid','Confirm registered bidder',[
      ...identity(),text('bidRef','Bid or lot reference'),date('bidAt','Bid time (local)')
    ],d=>({...id,...d,matched:d.matched==='on',bidAt:new Date(d.bidAt).toISOString()}))):null;
    const reasons=['Prior purchase','Duplicate account','No qualifying bid or payment','Withdrawn','Identity mismatch','Invalid signup'];
    openDialog(match?'Match paid winner':'Verify first purchase',el('div',{class:'stack'},
      el('strong',{},entry.fullName+' · '+entry.email),note(entry.gift),note('Auction '+c.showId+' · Joined '+displayDate(entry.joined)+(match?'':' · Buyer '+entry.buyer+' · Bid '+entry.bidRef)),
      note('Check that the shipping address meets the offer terms. Use references only. Leave this entry pending if any check is uncertain.'),editor,bidOnly,
      el('details',{},el('summary',{},'Decline entry'),form('campaign.decline','Decline and remove contact',[
        field('Reason',select(Object.fromEntries(reasons.map(s=>[s,s])), '',{required:true}),'reason')
      ],d=>({...id,...d})))));
  }
  const search=input('search',{placeholder:'Email, buyer, order or entry',autocomplete:'off'});
  const filter=select({waiting:'Awaiting review',all:'All entries',...stages},'waiting');
  const list=el('div',{});
  function show(){
    const key=search.value.trim().toLowerCase();
    const entries=state.queue.filter(e=>e.campaign===c.id&&(filter.value==='all'||filter.value===e.stage||
      (filter.value==='waiting'&&['pending','bid'].includes(e.stage)))&&[e.fullName,e.email,e.buyer,e.ref,e.id].some(v=>v?.toLowerCase().includes(key)));
    list.replaceChildren(entries.length?table(['Entry','Joined / source','Buyer / order','Status','Action'],entries.map(e=>[
      el('div',{},el('strong',{},e.fullName||'Contact removed'),el('small',{},e.email),el('small',{},e.gift+' · '+e.id.slice(0,8))),el('div',{},displayDate(e.joined),el('small',{},e.source)),
      [e.buyer,e.ref].filter(Boolean).join(' · ')||'—',badge(e.stage==='issued'?(e.parcel==='ready'?(e.picked?'Gift picked':'In packing'):e.parcel):stages[e.stage],e.stage==='issued'?'ok':'warn'),
      ['pending','bid'].includes(e.stage)?button(stages[e.stage],()=>review(e),'secondary'):e.reason||'—'
    ])):empty('No matching entries',c.status==='closed'?'This campaign has closed.':'Refresh after signups or choose another status.'));
  }
  search.oninput=show;filter.onchange=show;show();
  target.append(panel('Match auction records',note('Search by the email on the paid winner list. Confirm the account history and settlement before Shipping packs. No referral code is required.'),note(offer.terms),
    el('div',{class:'toolbar'},field('Search',search),field('Status',filter)),list));
}

startDashboard({
  base:'/promotions/',dept:'promotions',name:'Fused Promotions Dashboard',
  roleLabel:{office:'Data entry',stakeholder:'Stakeholder · View only'},
  sections:{results:'Results',review:'Review',share:'Links',history:'Activity'},
  titles:{results:'Campaign results',review:'Review entries',share:'Links and QR codes',history:'Activity'},
  visible:state=>state.actor.role==='stakeholder'?['results']:['results','review','share','history'],
  renderSection:render
});
