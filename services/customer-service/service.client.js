const channelNames = {phone:'Phone', email:'Email', chat:'Chat', other:'Other'};
const statusNames = {open:'Open', waiting:'Waiting', closed:'Closed'};
const directionNames = {inbound:'Inbound', outbound:'Outbound'};
const salesChannels = {auction:'Auction', whatnot:'Whatnot', tiktok:'TikTok LIVE'};
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const formatDate = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
let selectedId = '';
let searchText = '';
let statusFilter = 'active';
const phone = matchMedia('(max-width: 760px)');
let renderCurrentView;

function focusQueueRow() {
  const row = document.querySelector('.sc-ticket[aria-current="true"]') || document.querySelector('.sc-index h2');
  row?.focus({preventScroll:true});
  window.scrollTo(0,history.state?.serviceQueueScroll || 0);
}
function focusTicketHeading() {
  document.querySelector('.sc-detail h2')?.focus({preventScroll:true});
  window.scrollTo(0,0);
}
window.addEventListener('popstate',()=>{
  document.querySelector('.sc-dialog[open]')?.close();
  if (!renderCurrentView || !phone.matches) return;
  renderCurrentView();
  requestAnimationFrame(history.state?.serviceTicketId ? focusTicketHeading : focusQueueRow);
});
phone.addEventListener('change',()=>renderCurrentView?.());

function callbackHref(contact) {
  const value=(contact || '').trim();
  if (/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(value)) {
    const split=value.lastIndexOf('@');
    return 'mailto:'+encodeURIComponent(value.slice(0,split))+'@'+value.slice(split+1);
  }
  if (/^\+?[0-9 ()-]+$/.test(value)) {
    const number=value.replace(/[^+0-9]/g,'');
    if (/^\+?\d{7,15}$/.test(number)) return 'tel:'+number;
  }
  return '';
}
function when(value) {
  return value && Number.isFinite(Date.parse(value)) ? formatDate.format(new Date(value)) : '—';
}
function localDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function utc(value) { return value ? new Date(value).toISOString() : ''; }
function overdue(ticket) { return ticket.status!=='closed' && ticket.followUp && Date.parse(ticket.followUp)<=Date.now(); }
function caseLabel(ticket) { return ticket.caseNumber ? 'Case '+ticket.caseNumber : 'Case'; }
function orderLabel(order) { return [salesChannels[order.channel] || order.channel,order.ref].filter(Boolean).join(' · '); }

export function renderService(container,state,api) {
  const {el,act,notify} = api;
  renderCurrentView = api.render;
  function goToTicket(id) {
    selectedId=id;
    if (!phone.matches || history.state?.serviceTicketId===id) return;
    const entry={...(history.state || {})};
    if (!entry.serviceTicketId) {
      history.replaceState({...entry,serviceQueueScroll:window.scrollY},'');
      history.pushState({...entry,serviceTicketId:id},'');
    } else history.replaceState({...entry,serviceTicketId:id},'');
  }
  const tickets = state.serviceTickets || [];
  const notes = state.serviceNotes || [];
  const orders = new Map((state.orders || []).map(order=>[order.id,order]));
  const btn = (label,handler,style='secondary')=>el('button',{type:'button',class:style,onclick:handler},label);
  const field = (label,control,wide=false)=>el('label',{class:'field'+(wide?' wide':'')},label,control);
  const input = (name,value='',props={})=>el('input',{name,value,...props});
  const area = (name,props={})=>el('textarea',{name,rows:3,...props});
  function select(name,options,value) {
    const element = el('select',{name},Object.entries(options).map(([key,label])=>el('option',{value:key},label)));
    element.value=value;
    return element;
  }
  function modal(title,fields,actionLabel,onSubmit) {
    const opener=document.activeElement;
    const dialog=el('dialog',{class:'sc-dialog','aria-label':title});
    const save=el('button',{class:'button',type:'submit'},actionLabel);
    const error=el('p',{class:'dialog-error',role:'alert'});
    const close=btn('Close',()=>dialog.close(),'plain');
    const form=el('form',{class:'stack',autocomplete:'off'},error,
      el('div',{class:'form-grid'},fields),
      el('div',{class:'actions'},save,btn('Cancel',()=>dialog.close())));
    dialog.append(el('div',{class:'dialog-bar'},el('h2',{},title),close),form);
    const cancelPending=event=>{if(save.disabled)event.preventDefault();};
    dialog.addEventListener('cancel',cancelPending);
    function fitViewport() {
      const viewport=window.visualViewport;
      if (!viewport || !phone.matches) return;
      dialog.style.setProperty('--sc-viewport-height',viewport.height+'px');
      dialog.style.setProperty('--sc-viewport-top',viewport.offsetTop+'px');
    }
    window.addEventListener('resize',fitViewport);
    window.visualViewport?.addEventListener('resize',fitViewport);
    window.visualViewport?.addEventListener('scroll',fitViewport);
    dialog.addEventListener('close',()=>{
      window.removeEventListener('resize',fitViewport);
      window.visualViewport?.removeEventListener('resize',fitViewport);
      window.visualViewport?.removeEventListener('scroll',fitViewport);
      dialog.remove();
      if (opener?.isConnected && opener.checkVisibility?.()) return;
      const buttons=Array.from(document.querySelectorAll('#service-content button'));
      const sameAction=buttons.find(b=>b.textContent===opener?.textContent && b.getClientRects().length);
      const next=sameAction || document.querySelector('.sc-detail h2');
      if(next?.getClientRects().length)next.focus({preventScroll:true});
    },{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled)return;
      save.disabled=true;close.disabled=true;
      const cancel=form.querySelector('.actions .secondary');cancel.disabled=true;
      error.textContent='';
      try {
        await onSubmit(Object.fromEntries(new FormData(form)));
        dialog.close();
      } catch(e) {error.textContent=e.message || 'The change could not be saved.';}
      finally {save.disabled=false;close.disabled=false;cancel.disabled=false;}
    };
    document.body.append(dialog);fitViewport();dialog.showModal();
  }
  function orderField(ticket) {
    const linked=orders.get(ticket?.orderId);
    if(ticket?.caseId) return el('div',{class:'field wide'},'Linked order',el('span',{class:'muted'},linked?orderLabel(linked):'Previously linked order'));
    const options={'':'Select an order (optional)'};
    for(const [id,o] of orders) options[id]=orderLabel(o);
    return field('Linked order',select('orderId',options,ticket?.orderId || ''),true);
  }
  function contactForm(ticket) {
    const existing=Boolean(ticket);
    const t=ticket || {};
    const fields=[
      field('Subject',input('subject',t.subject,{required:true,maxLength:180,placeholder:'Reason for contact'}),true),
      field('Channel',select('channel',channelNames,t.channel || 'phone')),
      field('Direction',select('direction',directionNames,t.direction || 'inbound')),
      field('Contact time ('+timezone+')',input('occurredAt',localDate(t.occurredAt || new Date()),{type:'datetime-local',required:true})),
      field('Caller or customer name',input('caller',t.caller,{maxLength:160})),
      field('Callback number or email',input('contact',t.contact,{maxLength:240}),true),
      orderField(t),
      field('Reported carrier',input('carrier',t.carrier,{maxLength:80})),
      field('Reported tracking number',input('tracking',t.tracking,{maxLength:120})),
      field('Follow-up time ('+timezone+')',input('followUp',localDate(t.followUp),{type:'datetime-local'}),!existing)
    ];
    if(existing)fields.push(field('Ticket status',select('status',statusNames,t.status)));
    else fields.push(field('Private call notes',area('note',{rows:4,maxLength:4000}),true));
    modal(existing?'Edit ticket':'Log customer contact',fields,existing?'Save changes':'Save contact',async data=>{
      if(existing) {
        for(const [key,value] of Object.entries(data)) {
          const prior=key==='occurredAt'||key==='followUp' ? localDate(t[key]) : t[key] || '';
          if(value===prior) delete data[key];
        }
        if(!Object.keys(data).length) return;
        data.id=t.id;
      }
      for(const key of ['occurredAt','followUp']) if(key in data) data[key]=utc(data[key]);
      const result=await act(existing?'service.update':'service.create',data);
      if(!existing)goToTicket(result.id);
      else selectedId=result.id;
      if(!existing){searchText='';statusFilter='active';}
      api.render();
      if(!existing && phone.matches)requestAnimationFrame(focusTicketHeading);
      notify(existing?'Ticket updated.':'Case '+result.caseNumber+' logged. Give the customer this number.');
    });
  }
  function noteForm(ticket) {
    modal('Add a private note',[field('Note',area('body',{rows:6,required:true,maxLength:4000}),true)],
      'Save note',async data=>{
        await act('service.note',{id:ticket.id,body:data.body});
        notify('Private note added.');
      });
  }
  function escalation(ticket) {
    const order=orders.get(ticket.orderId);
    if(!order)return;
    const canHold=['ready','packed'].includes(order.status);
    const fields=[
      el('p',{class:'wide muted compact'},'Shipping will receive the summary and instructions below for '+orderLabel(order)+'. Private contact notes stay in customer service.'),
      field('Summary for shipping',area('summary',{required:true,rows:3,maxLength:600-('Case '+ticket.caseNumber+': ').length}),true),
      field('Exception type',select('kind',{clarification:'Lot clarification',packing:'Packing mistake',carrier:'Carrier exception',other:'Other issue'},'other')),
      field('Assign to',input('owner','Shipping lead',{required:true,maxLength:72})),
      field('Next action',input('nextAction','',{required:true,maxLength:320}),true),
      field('Action due ('+timezone+')',input('due',localDate(ticket.followUp || new Date()),{type:'datetime-local',required:true})),
      canHold?field('Hold parcel at packing',input('blocking','yes',{type:'checkbox'})):null
    ];
    modal('Send to shipping',fields,'Create shipping exception',async data=>{
      await act('service.escalate',{...data,id:ticket.id,due:utc(data.due),blocking:data.blocking==='yes'});
      notify('Shipping exception created.');
    });
  }
  const search=input('serviceSearch',searchText,{type:'search',placeholder:'Case number, subject, caller, order or tracking'});
  const searchNote=el('p',{class:'sc-search-note muted compact',role:'status'});
  if(!['active','closed','all'].includes(statusFilter))statusFilter='active';
  const tabNames={active:'Active',closed:'Closed',all:'All'};
  const tabCounts={active:tickets.filter(t=>t.status!=='closed').length,closed:tickets.filter(t=>t.status==='closed').length,all:tickets.length};
  const filter=el('div',{class:'sc-tabs',role:'group','aria-label':'Show cases'},Object.entries(tabNames).map(([key,label])=>
    el('button',{type:'button',class:'sc-tab','aria-pressed':String(statusFilter===key),onclick:()=>{statusFilter=key;api.render();}},
      label,el('span',{class:'sc-count'},String(tabCounts[key])))));
  const lookupInput=input('caseLookup','',{inputmode:'numeric',autocomplete:'off',placeholder:'e.g. 1004','aria-label':'Case number'});
  const lookup=el('form',{class:'sc-lookup'},el('label',{class:'field'},'Look up a case number',el('div',{class:'sc-lookup-row'},lookupInput,el('button',{type:'submit',class:'secondary'},'Find'))));
  lookup.onsubmit=event=>{
    event.preventDefault();
    const number=Number(lookupInput.value.replace(/\D/g,''));
    const found=number && tickets.find(t=>t.caseNumber===number);
    if(!found){notify(number?'No case '+number+' found.':'Enter a case number.');lookupInput.focus();return;}
    searchText='';statusFilter=found.status==='closed'?'closed':'active';
    goToTicket(found.id);api.render();
    requestAnimationFrame(()=>{
      document.querySelector('.sc-ticket[aria-current="true"]')?.scrollIntoView({block:'nearest'});
      if(phone.matches)focusTicketHeading();else document.querySelector('.sc-detail h2')?.focus({preventScroll:true});
    });
  };
  const queue=el('div',{class:'sc-queue','aria-label':'Customer service tickets'});
  const detail=el('section',{class:'panel stack sc-detail','aria-label':'Selected ticket'});
  const workspace=el('div',{class:'sc-workspace'},el('section',{class:'panel sc-index'},
    el('div',{class:'panel-head'},el('h2',{tabindex:'-1'},'Ticket queue'),btn('Log contact',()=>contactForm(),'button')),
    lookup,filter,el('div',{class:'sc-filters'},field('Search cases',search)),searchNote,queue),detail);
  function metrics(label,count,kind='') {return el('div',{class:'sc-stat '+kind},el('span',{},label),el('strong',{},count));}
  const counters=el('div',{class:'sc-stats'},
    metrics('Open tickets',tickets.filter(t=>t.status==='open').length),
    metrics('Follow-ups due',tickets.filter(overdue).length,'due'),
    metrics('Open shipping exceptions',tickets.filter(t=>t.caseStatus==='open').length,'escalated'));
  function statusButton(t) {
    const closing=t.status!=='closed';
    const control=btn(closing?'Close case':'Reopen case',async()=>{
      control.disabled=true;
      try {
        await act('service.update',{id:t.id,status:closing?'closed':'open'});
        selectedId=t.id;statusFilter=closing?'closed':'active';api.render();
        notify(caseLabel(t)+(closing?' closed.':' reopened.'));
      } catch(error) {notify(error.message || 'The change could not be saved.');control.disabled=false;}
    },closing?'secondary':'button');
    return control;
  }
  function renderDetail(t) {
    detail.replaceChildren();
    if(!t) {
      detail.append(el('div',{class:'empty sc-placeholder'},el('h2',{},'Ticket details'),el('p',{},tickets.length?'Select a ticket from the queue.':'Log the first contact to see its details and notes here.')));
      return;
    }
    const order=orders.get(t.orderId);
    const href=callbackHref(t.contact);
    const callback=href ? el('a',{class:'sc-callback',href},t.contact) : t.contact;
    const history=notes.filter(n=>n.ticketId===t.id).sort((a,b)=>b.at.localeCompare(a.at));
    const summary=el('dl',{class:'detail-grid'},[
      ['Contact',t.caller],['Callback or email',callback],['Time of contact',when(t.occurredAt)],
      ['Linked order',order?orderLabel(order):'—'],['Reported tracking',[t.carrier,t.tracking].filter(Boolean).join(' · ')],
      ...(order && (order.tracking || order.carrier) ? [['Parcel tracking on file',[order.carrier,order.tracking].filter(Boolean).join(' · ')]] : []),
      ['Follow-up',t.followUp?when(t.followUp):'—']
    ].map(([label,value])=>el('div',{},el('dt',{},label),el('dd',{},value || '—'))));
    detail.append(btn('Back to ticket queue',()=>window.history.back(),'plain sc-back'),
      el('div',{class:'sc-detail-head'},el('div',{},el('p',{class:'sc-case-number'},caseLabel(t)),el('small',{},[directionNames[t.direction],channelNames[t.channel]].filter(Boolean).join(' · ')),el('h2',{tabindex:'-1'},t.subject)),el('span',{class:'badge '+(t.status==='closed'?'ok':'')},statusNames[t.status] || t.status)),
      summary,el('div',{class:'actions'},btn('Edit ticket',()=>contactForm(t)),statusButton(t)));
    const shipping=el('section',{class:'unit stack sc-block'},el('h3',{},'Shipping exception'));
    if(t.caseId) {
      const status=t.caseStatus==='resolved'?'Resolved':'Open';
      shipping.append(el('div',{class:'inline'},el('span',{class:'badge '+(status==='Open'?'warn':'ok')},status)));
      if(t.caseSummary)shipping.append(el('div',{},el('strong',{},'Summary sent to shipping'),el('p',{class:'sc-copy'},t.caseSummary)));
      if(t.caseResolution)shipping.append(el('div',{},el('strong',{},'Resolution'),el('p',{class:'sc-copy'},t.caseResolution)));
    } else if(t.status==='closed') shipping.append(el('p',{class:'muted compact'},'Reopen this ticket to create a shipping exception.'));
    else if(!order) shipping.append(el('p',{class:'muted compact'},'Link the customer’s order to send an exception to shipping.'),el('div',{},btn('Link order',()=>contactForm(t))));
    else shipping.append(el('div',{},btn('Send to shipping',()=>escalation(t))));
    const timeline=el('section',{class:'unit stack sc-block'},el('div',{class:'panel-head'},el('h3',{},'Private notes'),btn('Add note',()=>noteForm(t),'plain')));
    if(history.length)timeline.append(el('ol',{class:'sc-history'},history.map(n=>el('li',{},el('div',{class:'sc-byline'},el('strong',{},n.author),el('time',{datetime:n.at},when(n.at))),el('p',{class:'sc-copy'},n.body)))));
    else timeline.append(el('p',{class:'compact muted'},'No notes recorded.'));
    detail.append(shipping,timeline);
  }
  function fill(focusDetail=false) {
    const query=searchText.trim().toLowerCase();
    const filtered=tickets.filter(t=>{
      // A search looks across every status, so closed cases are never hidden from it.
      const matchesStatus=query || statusFilter==='all'||(statusFilter==='active'?t.status!=='closed':t.status===statusFilter);
      const number=query.replace(/^#/,'');
      const match= !query || (t.caseNumber && String(t.caseNumber).startsWith(number) && /^\d+$/.test(number)) || [t.subject,t.caller,t.contact,t.tracking,t.carrier,orders.get(t.orderId)?.ref,orders.get(t.orderId)?.tracking].some(v=>v?.toLowerCase().includes(query));
      return matchesStatus && match;
    }).sort((a,b)=>Number(Boolean(overdue(b)))-Number(Boolean(overdue(a))) || b.updatedAt.localeCompare(a.updatedAt));
    searchNote.textContent=query?(filtered.length+' matching '+(filtered.length===1?'case':'cases')+' across all statuses.'):'';
    searchNote.hidden=!query;
    const phoneTicket=phone.matches && tickets.find(t=>t.id===history.state?.serviceTicketId);
    container.classList.toggle('sc-ticket-open',Boolean(phoneTicket));
    const current=phoneTicket || filtered.find(t=>t.id===selectedId) || filtered[0];
    selectedId=current?.id || '';
    queue.replaceChildren();
    if(!filtered.length)queue.append(el('div',{class:'empty'},el('h3',{},tickets.length?'No matching tickets':'No contacts logged'),el('p',{},tickets.length?'Try another search or status.':'Log a call, email or chat to start the queue.')));
    for(const t of filtered) {
      const selected=t.id===selectedId;
      const title=el('strong',{},t.subject);
      const row=el('button',{class:'sc-ticket',type:'button','aria-current':selected?'true':null,onclick:()=>{goToTicket(t.id);fill(true);}},
        title,el('span',{class:'sc-ticket-meta'},[caseLabel(t),t.caller || channelNames[t.channel],when(t.occurredAt)].filter(Boolean).join(' · ')),
        el('span',{class:'sc-tags'},el('span',{class:'badge'},statusNames[t.status]),overdue(t)?el('span',{class:'badge warn'},'Follow-up due'):null,t.caseId?el('span',{class:'badge'},'Shipping'):null));
      queue.append(row);
    }
    renderDetail(current);
    if(focusDetail){
      if(phoneTicket)focusTicketHeading();
      else detail.querySelector('h2')?.focus({preventScroll:matchMedia('(min-width: 1101px)').matches});
    }
  }
  search.oninput=()=>{searchText=search.value;fill();};
  container.append(counters,workspace);fill();
}
