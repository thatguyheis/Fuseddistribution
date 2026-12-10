// Social Media Dashboard sections.
// requests: every staff highlight request with photo previews, Open and Download (Owner, Admin, Social media).
// send: any Social dashboard user sends a coin request with photos into the same inbox.
const api='/social/api/';
const fmt=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const when=v=>v&&Number.isFinite(Date.parse(v))?fmt.format(new Date(v)):'—';
const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB';

export function renderSocial(content,state,ui,section){
  if(section==='send')return sendForm(content,ui);
  return requestList(content,ui);
}

function photoTiles(ui,request,photos,note){
  const {el}=ui;
  if(!photos.length)return null;
  return el('div',{class:'stack'},note?el('p',{class:'muted compact'},note):null,
    el('div',{class:'request-photos'},photos.map((p,i)=>{
      const src=api+'requests/'+request.id+'/photos/'+p.id;
      const label=p.name||('Photo '+(i+1));
      const preview=el('img',{alt:label,loading:'lazy',width:'140',height:'140'});
      preview.addEventListener('error',()=>{
        const message=['image/heif','image/heic'].includes(p.type)
          ? 'Preview unavailable. Download the original or ask for a JPEG copy.'
          : 'Preview unavailable. Open or download the original to check the file.';
        preview.replaceWith(el('span',{class:'photo-fallback'},message));
      },{once:true});
      preview.src=src;
      return el('figure',{class:'request-photo'},
        el('a',{href:src,target:'_blank',rel:'noopener','aria-label':'Open '+label},preview),
        el('figcaption',{},el('span',{class:'photo-name',title:label},label+' · '+size(p.size)),
          el('span',{class:'photo-links'},el('a',{href:src,target:'_blank',rel:'noopener'},'Open'),
            el('a',{href:src+'?download=1'},'Download'))));
    })));
}
function card(ui,r){
  const {el,badge}=ui;
  const due=r.deadline?[r.deadline,r.deadlineTime].filter(Boolean).join(' '):'';
  const show=[r.showName,[r.showDate,r.showTime].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const every=[...r.photos,...(r.unattached||[])];
  const facts=[['Platform',r.platform],['Needed by',due],['Show',show],['Ref',r.id.slice(0,8)]].filter(([,v])=>v);
  return el('article',{class:'request-card'},
    el('div',{class:'request-head'},el('strong',{},r.name||'Unnamed'),badge(r.role||'Other',r.role==='Social media'?'ok':''),
      el('span',{class:'muted compact'},when(r.submitted))),
    el('p',{class:'social-request-text'},r.highlight||'No written description'),
    el('dl',{class:'detail-grid'},facts.map(([k,v])=>el('div',{},el('dt',{},k),el('dd',{},v)))),
    photoTiles(ui,r,r.photos,null),
    photoTiles(ui,r,r.unattached||[],'Uploaded for this request but left off when it was sent. Recovered here.'),
    every.length?el('div',{class:'actions'},el('a',{class:'button secondary',href:api+'requests/'+r.id+'/photos.zip'},'Download all photos (ZIP)'))
      :el('p',{class:'muted compact'},'No stored photos were found for this request.'));
}
function requestList(content,ui){
  const {el,button,select,field,empty,panel}=ui;
  const status=el('p',{role:'status','aria-live':'polite',class:'muted compact'},'Loading requests…');
  const filter=select({all:'All roles','Social media':'Social media',Streamer:'Streamer','Back office':'Data entry / back office',Other:'Other'},'all');
  const photosOnly=el('input',{type:'checkbox'});
  const list=el('div',{class:'request-list'});
  const more=button('Load older requests',()=>load(false),'secondary');
  const refresh=button('Refresh',()=>load(true),'secondary');
  more.hidden=true;
  let rows=[],before=null,loading=false;
  function draw(){
    const shown=rows.filter(r=>(filter.value==='all'||r.role===filter.value)&&(!photosOnly.checked||r.photos.length||r.unattached?.length));
    list.replaceChildren(...(shown.length?shown.map(r=>card(ui,r)):[empty(before===null?'No requests yet':'No matching requests in the latest entries',
      before===null?'Requests from the team appear here with their photos.':'Load older requests to keep looking.')]));
    status.textContent=shown.length+' request'+(shown.length===1?'':'s')+' shown.';
  }
  filter.addEventListener('change',draw);photosOnly.addEventListener('change',draw);
  async function load(reset){
    if(loading)return;loading=true;more.disabled=refresh.disabled=true;status.textContent='Loading requests…';
    try{
      const res=await fetch(api+'requests'+(reset||before===null?'':'?before='+before),{cache:'no-store'});
      if(res.status===401){location.replace('/social/login');return;}
      const reply=await res.json();
      if(!res.ok)throw Error(reply.error||'Could not load requests.');
      rows=reset?reply.items:[...rows,...reply.items];before=reply.next;more.hidden=before===null;draw();
    }catch(e){status.textContent=(e.message||'Could not load requests.')+' Use Refresh to try again.';}
    finally{loading=false;more.disabled=refresh.disabled=false;}
  }
  content.append(panel('Incoming requests',
    el('div',{class:'actions'},field('Show requests from',filter),el('label',{class:'check'},photosOnly,' Only requests with photos')),
    status,list,el('div',{class:'actions'},refresh,more)));
  load(true);
}
function sendForm(content,ui){
  const {el,input,field,panel}=ui;
  let picked=[],id=crypto.randomUUID(),sending=false,finalAttempt=false;
  const status=el('p',{role:'status','aria-live':'polite',class:'muted compact'});
  const coin=el('textarea',{maxLength:2400,rows:4,placeholder:'Example: 1881-S Morgan dollar, lot 825. Show both sides.'});
  const camera=el('input',{type:'file',accept:'image/*',capture:'environment',hidden:true});
  const library=el('input',{type:'file',accept:'image/*',multiple:true,hidden:true});
  const files=el('ul',{class:'scroll-list compact'});
  const edited=()=>{if(finalAttempt&&!sending){id=crypto.randomUUID();finalAttempt=false;}};
  function drawFiles(){
    files.replaceChildren(...picked.map(p=>el('li',{},p.file.name+' · '+size(p.file.size)+' ',
      el('button',{type:'button',class:'plain',onclick:()=>{picked=picked.filter(x=>x!==p);drawFiles();edited();}},'Remove'))));
  }
  for(const box of [camera,library])box.addEventListener('change',()=>{
    for(const file of box.files)picked.push({file,id:crypto.randomUUID()});box.value='';drawFiles();edited();
  });
  const save=el('button',{type:'submit',class:'button'},'Send request');
  const form=el('form',{class:'stack'},
    el('div',{class:'form-grid'},
      field('Coin or highlight',coin,'highlight',true),
      field('Platform (optional)',input('text',{maxLength:100,placeholder:'Instagram, TikTok, Facebook…'}),'platform'),
      field('Needed by (optional)',input('date'),'deadline'),
      field('Time (optional)',input('time'),'deadlineTime'),
      field('Show name (optional)',input('text',{maxLength:160}),'showName'),
      field('Show date (optional)',input('date'),'showDate'),
      field('Show time (optional)',input('time'),'showTime')),
    el('div',{class:'stack'},el('strong',{},'Photos'),
      el('div',{class:'actions'},
        el('button',{type:'button',class:'button secondary',onclick:()=>camera.click()},'Take photo'),
        el('button',{type:'button',class:'button secondary',onclick:()=>library.click()},'Choose photos')),
      camera,library,files,
      el('p',{class:'muted compact'},'JPEG, PNG, WebP, HEIF or AVIF, up to 12 MB each.')),
    el('div',{class:'actions'},save),status);
  form.addEventListener('input',e=>{if(e.target!==camera&&e.target!==library)edited();});
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(sending)return;
    const data=Object.fromEntries(new FormData(form));
    delete data[''];
    if(!String(data.highlight||'').trim()&&!picked.length){status.textContent='Describe the coin or attach a photo.';coin.focus();return;}
    if(picked.length>20){status.textContent='Choose up to 20 photos per request.';return;}
    if(picked.some(p=>p.file.size>12*1024*1024)){status.textContent='Each photo must be 12 MB or smaller.';return;}
    const requestId=id, photos=[...picked];
    const controls=Array.from(form.elements);
    sending=true;
    controls.forEach(control=>control.disabled=true);
    try{
      for(const [i,p] of photos.entries()){
        if(p.uploaded===requestId)continue;
        status.textContent='Uploading photo '+(i+1)+' of '+photos.length+'…';
        const r=await fetch(api+'requests/'+requestId+'/photos/'+p.id,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-Photo-Name':encodeURIComponent(p.file.name.slice(0,180))},body:p.file});
        if(r.status===401){location.replace('/social/login');return;}
        if(!r.ok){let m='';try{m=(await r.json()).error;}catch{}throw Error(p.file.name+': '+(m||'upload failed. Try again.'));}
        p.uploaded=requestId;
      }
      status.textContent='Sending request…';
      const fields={};for(const k of ['highlight','platform','deadline','deadlineTime','showName','showDate','showTime'])fields[k]=String(data[k]||'');
      finalAttempt=true;
      const r=await fetch(api+'requests/'+requestId,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...fields,photoIds:photos.map(p=>p.id)})});
      const reply=await r.json().catch(()=>({}));
      if(r.status===409)for(const p of photos)delete p.uploaded;
      if(!r.ok||reply.id!==requestId)throw Error(reply.error||'Could not confirm the request. Send again to retry.');
      status.textContent='Sent. Reference '+requestId.slice(0,8).toUpperCase()+(photos.length?' with '+photos.length+' photo'+(photos.length===1?'':'s'):'')+'.';
      form.reset();picked=[];drawFiles();id=crypto.randomUUID();finalAttempt=false;
    }catch(err){status.textContent=err.message||'Could not send. Try again.';}
    finally{controls.forEach(control=>control.disabled=false);sending=false;}
  });
  content.append(panel('New coin request',el('p',{class:'muted compact'},'Describe the coin and add photos. The social team sees it right away with every photo ready to download.'),form));
}
