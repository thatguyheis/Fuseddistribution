import {el} from './ui.client.js';
import {mountSwitcher} from './nav.client.js';
import {renderService} from './service.client.js';

const root=document.getElementById('service-content');
const refresh=document.getElementById('refresh');
const base='/customer-service/api/';
const syncStatus=document.getElementById('sync-status');
let state,pending=false,retry,toastTimer,loadNumber=0;
function notify(message){
  const toast=document.getElementById('toast');toast.textContent=message;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.textContent='',6000);
}
function render(){
  root.replaceChildren();
  const roles={owner:'Owner',admin:'Admin',office:'Data entry',service:'Customer service'};
  document.getElementById('identity').textContent=[state.actor.name,roles[state.actor.role]].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' · ');
  mountSwitcher('service',state.actor.role);
  document.title='Fused Customer Service Dashboard | Calls and follow-ups';
  renderService(root,state,{el,act,notify,render});
}
async function load(){
  const requestNumber=++loadNumber;
  const response=await fetch(base+'state',{cache:'no-store'});
  if (response.status===401){location.replace('/customer-service/login');throw Error('Your session expired.');}
  if(!response.ok)throw Error('Could not load customer service. Refresh to try again.');
  const data=await response.json();
  if (requestNumber===loadNumber) {state=data;syncStatus.hidden=true;render();root.setAttribute('aria-busy','false');}
}
async function act(action,data){
  if(pending)throw Error('Wait for the current change to finish.');
  if(!syncStatus.hidden)throw Error('Refresh the queue before making another change.');
  pending=true;refresh.disabled=true;
  const signature=JSON.stringify([state.revision,action,data]);
  if(retry?.signature!==signature)retry={signature,key:crypto.randomUUID()};
  try{
    const response=await fetch(base+'action',{method:'POST',headers:{'Content-Type':'application/json','If-Match':String(state.revision),'Idempotency-Key':retry.key},body:JSON.stringify({action,data})});
    if(response.status===401){location.replace('/customer-service/login');throw Error('Your session expired.');}
    const result=await response.json();
    if(!response.ok){
      if(response.status<500)retry=null;
      if(response.status===409)await load();
      throw Error(result.error || 'Could not save the change.');
    }
    retry=null;
    // The server has confirmed the write. A failed follow-up read must not invite resubmission.
    try{await load();}catch{syncStatus.hidden=false;}
    return result;
  }finally{pending=false;refresh.disabled=false;}
}
refresh.onclick=async()=>{refresh.disabled=true;try{await load();}catch(error){notify(error.message);}finally{refresh.disabled=false;}};
document.getElementById('signout').onclick=async()=>{
  try{const response=await fetch(base+'session',{method:'DELETE'});if(!response.ok)throw Error();location.replace('/customer-service/login');}
  catch{notify('Could not sign out. Try again.');}
};
load().catch(error=>{root.setAttribute('aria-busy','false');root.replaceChildren(el('p',{role:'alert'},error.message));});
