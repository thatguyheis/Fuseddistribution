import {el} from './ui.client.js';
const labels={owner:'Owner',admin:'Admin',office:'Data entry',shipping:'Shipping',host:'Streamer',service:'Customer service',
  trader:'Trader',social:'Social media',stakeholder:'Stakeholder',production:'Video production',reviewer:'Video review'};
const content=document.getElementById('content'),title=document.querySelector('h1'),error=document.getElementById('error');
const supportsKeys=Boolean(window.PublicKeyCredential?.parseCreationOptionsFromJSON&&window.PublicKeyCredential?.parseRequestOptionsFromJSON&&window.PublicKeyCredential?.prototype.toJSON);
const text=value=>el('p',{},value);
const secondary=(label,action,cls='text')=>el('button',{type:'button',class:cls,onclick:action},label);
const label=(name,field,help)=>el('label',{},name,field,help?el('small',{},help):null);
function field(name,type,autocomplete){
  return el('input',{type,name,autocomplete,required:true,maxLength:type==='email'?254:256,autocapitalize:'none',spellcheck:'false'});
}
function secret(name,caption,fresh=false){
  const input=field(name,'password',fresh?'new-password':'current-password');
  if(fresh)input.minLength=15;
  const toggle=secondary('Show',()=>{
    input.type=input.type==='password'?'text':'password';
    toggle.textContent=input.type==='password'?'Show':'Hide';
  });
  input.id='field-'+name+'-'+crypto.randomUUID();
  return el('div',{},el('label',{for:input.id},caption),
    el('div',{class:'password'},input,toggle),fresh?el('small',{},'Use at least 15 characters. Try a few unrelated words.'):null);
}
function show(heading,...items){
  document.title=heading+' | Fused Dashboard';
  title.textContent=heading;
  error.textContent='';
  content.replaceChildren(...items.filter(Boolean));
  title.focus({preventScroll:true});
}
function failure(e){
  error.textContent=e.name==='NotAllowedError'?'Passkey request canceled. Try again or use your password.':e.message;
  error.scrollIntoView({block:'nearest'});
}
async function api(op,body,method=body?'POST':'GET'){
  const res=await fetch('/login/api/'+op,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  if(res.status===204)return {};
  const result=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(result.error||'Sign-in is unavailable. Try again in a minute.');
  return result;
}
function form(items,caption,run){
  const submit=el('button',{type:'submit',class:'go'},caption);
  const node=el('form',{method:'post'},items,submit);
  node.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    error.textContent='';submit.disabled=true;submit.textContent='Please wait…';
    try{await run(Object.fromEntries(new FormData(node)));}
    catch(e){failure(e);}
    finally{submit.disabled=false;submit.textContent=caption;}
  };
  return node;
}
const email=()=>label('Email',field('email','email','username'));
function ownerKey(value){
  const match=value.match(/https?:\/\/[^\s/]+\/shipping\/(?:login)?#([a-zA-Z0-9_-]{43})(?![a-zA-Z0-9_-])/);
  if(!match||new URL(match[0]).origin!==location.origin)throw Error('Choose the original Shipping desk owner link text file, or paste the full Fused owner link.');
  return match[1];
}
function setup(owner=false){
  const file=el('input',{type:'file',accept:'.txt,text/plain'});
  const link=el('input',{type:'password',autocomplete:'off',maxLength:500});
  const code=field('code','text','one-time-code');
  show(owner?'Owner setup':'Set your password',
    text(owner?'Choose your saved “Shipping desk owner link.txt” file or paste the private owner link. This sets or resets your owner password and signs out other devices.':
      'Use the email and one-time code from your manager. Codes expire in 30 minutes. Ask for a new code if yours expired or you forgot your password.'),
    form([owner?[label('Owner link file',file),label('Or paste your private owner link',link)]:label('Setup code',code),
      email(),secret('password','New password',true),secret('confirm','Confirm password')],
    owner?'Save and manage users':'Save and open dashboard',async data=>{
      if(data.confirm!==data.password)throw Error('Enter the same password in both fields.');
      delete data.confirm;
      if(owner){
        const selected=file.files[0];
        if(selected?.size>12000)throw Error('Choose the small owner link text file.');
        data.key=ownerKey(selected?await selected.text():link.value.trim());
      }else data.code=data.code.trim();
      const session=await api(owner?'owner':'setup',data);
      location.replace(owner?'/shipping/#access':session.home);
    }),secondary('Back to sign in',()=>start()));
}
async function signWithKey(){
  const options=await api('key-options',{});
  const key=await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options)});
  const result=await api('key',{challenge:options.challenge,response:key.toJSON()});
  location.replace(result.home);
}
function signIn(){
  const keyButton=secondary('Sign in with a passkey',async()=>{
    keyButton.disabled=true;
    try{await signWithKey();}catch(e){failure(e);}finally{keyButton.disabled=false;}
  },'secondary');
  show('Team sign in',form([email(),secret('password','Password')],'Sign in',async data=>{
    const result=await api('password',data);
    location.replace(result.home);
  }),supportsKeys?keyButton:null,
  el('div',{class:'options'},secondary('First sign-in or forgot your password?',()=>setup()),
    secondary('Owner setup or recovery',()=>setup(true))),
  text('Already have a personal link? You can still open it directly.'));
}
function account(session,notice){
  const {actor,roles,home,named,passkeys}=session;
  const leader=['admin','owner'].includes(actor.role);
  const current=()=>secret('password','Current password');
  const select=el('select',{name:'role'},roles.map(r=>el('option',{value:r,selected:r===actor.role},labels[r])));
  const switcher=roles.length>1?form([label('Work as',select)],'Open selected dashboard',async data=>{
    const result=await api('switch',data);location.replace(result.home);
  }):el('a',{href:home,class:'go'},'Open dashboard');
  const security=named?el('details',{},el('summary',{},'Change password'),
    form([secret('current','Current password'),secret('password','New password',true),secret('confirm','Confirm password')],
      'Change password',async data=>{
        if(data.password!==data.confirm)throw Error('The new passwords must match.');
        await api('change',{current:data.current,password:data.password});
        await start('Password updated. Other devices signed out.');
      })):null;
  const keys=named&&(supportsKeys||passkeys)?el('details',{},el('summary',{},'Passkeys ('+passkeys+')'),
    text('Use your device lock, fingerprint or face to sign in. Only add passkeys on your own device.'),
    supportsKeys?form([current()],'Add a passkey',async data=>{
      const options=await api('register-options',data);
      const key=await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)});
      await api('register',{challenge:options.challenge,response:key.toJSON()});
      await start('Passkey saved. You can use it next time.');
    }):null,passkeys?form([current()],'Remove all passkeys',async data=>{
      await api('remove-keys',data);
      await start('Passkeys removed. Other devices signed out.');
    }):null):null;
  show('My account',notice?text(notice):null,
    el('p',{},el('strong',{},actor.name===labels[actor.role]?actor.name:actor.name+' · '+labels[actor.role]),el('br'),session.email||'Signed in with a personal link'),
    switcher,leader?el('a',{class:'secondary',href:'/shipping/#access'},'Manage Users'):null,
    named?null:actor.role==='owner'?secondary('Owner setup or recovery',()=>setup(true)):
      secondary(session.ready?'Reset password with a setup code':'Use a setup code',()=>setup()),
    keys,security,secondary('Sign out',async()=>{
      try{await api('session',null,'DELETE');signIn();}catch(e){failure(e);}
    }));
}
async function start(notice){
  try{
    const session=await api('session');
    if(session.actor)account(session,notice);else signIn();
  }catch(e){show('Team sign in',secondary('Retry',()=>start()));failure(e);}
}
window.addEventListener('pageshow',event=>{if(event.persisted)start();});
start();
