const message=document.getElementById('message');
const save=document.getElementById('save');
const service=location.pathname.startsWith('/customer-service/');
const traders=location.pathname.startsWith('/traders/');
const streamers=location.pathname.startsWith('/streamers/');
const socials=location.pathname.startsWith('/social/');
const promotions=location.pathname.startsWith('/promotions/');
const base=promotions ? '/promotions/' : service ? '/customer-service/' : traders ? '/traders/' : streamers ? '/streamers/' : socials ? '/social/' : '/shipping/';
const key=/^#[a-zA-Z0-9_-]{43}$/.test(location.hash)?location.hash.slice(1):'';
if(!key){
  message.textContent='Sign in with your email or open your existing personal link.';
  message.after(node('a',{href:'/login/',class:'go'},'Sign in with your account'));
}

// Existing personal links stay available during migration. On first use,
// show it once so the teammate can save it. Only a short fingerprint of the link is kept
// on the device, never the link itself, so a new link from the owner prompts again.
async function fingerprint(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('fused-desk-link:'+value));
  return Array.from(new Uint8Array(bytes).slice(0,6),b=>b.toString(16).padStart(2,'0')).join('');
}
function node(tag,attrs={},...children){
  const el=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  el.append(...children);return el;
}
function offerSave(link,flag){
  message.textContent='You are signed in. Save this personal link so you can get back in from any device.';
  const field=node('input',{type:'text',readonly:'','aria-label':'Your personal link'});field.value=link;
  const copy=node('button',{type:'button',class:'primary'},'Copy link');
  const open=node('button',{type:'button',class:'ghost'},'I saved it, open the dashboard');
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(link);copy.textContent='Copied';}
    catch{field.focus();field.select();copy.textContent='Select and copy';}
  };
  open.onclick=()=>{try{localStorage.setItem(flag,'1');}catch{}location.replace(base);};
  save.replaceChildren(
    node('ol',{},node('li',{},'Copy the link below.'),node('li',{},'Save it in your private password manager.'),node('li',{},'Keep it private. It works like a key.')),
    field,node('div',{class:'save-actions'},copy,open));
  save.hidden=false;field.focus();field.select();
}
if(key){
  const link=location.origin+location.pathname+'#'+key;
  history.replaceState(null,'',location.pathname);
  try{
    message.textContent='Checking your link…';
    const response=await fetch(base+'api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})});
    if(!response.ok)throw Error(response.status===403?'This link is no longer active for this dashboard. Ask the dashboard owner for a new link.':'Sign-in is unavailable right now. Open your link again in a minute.');
    const flag='fused-desk-link-saved:'+await fingerprint(key);
    let saved=false;try{saved=localStorage.getItem(flag)==='1';}catch{}
    if(saved)location.replace(base);else offerSave(link,flag);
  }catch(error){message.textContent=error.message;}
}else if((service || traders || streamers || socials || promotions) && location.pathname===base){
  // Staff already signed into shipping can open the other dashboards without a second link.
  try{
    const bridge=socials || promotions
      ? await fetch('/shipping/api/open/'+(promotions?'promotions':'social'),{redirect:'manual'})
      : await fetch('/shipping/api/'+(service?'open-service':traders?'open-trader':'open-streamer'),{method:'POST'});
    if(bridge.ok||bridge.type==='opaqueredirect')location.replace(base);
  }catch{}
}else if(location.pathname.endsWith('/login')){
  document.getElementById('open').hidden=false;
}
