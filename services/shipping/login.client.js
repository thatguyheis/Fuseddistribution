const message=document.getElementById('message');
const service=location.pathname.startsWith('/customer-service/');
const base=service ? '/customer-service/' : '/shipping/';
const key=location.hash.slice(1);
if(key){
  history.replaceState(null,'',location.pathname);
  try{
    message.textContent='Checking your invitation…';
    const response=await fetch(base+'api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})});
    if(!response.ok)throw Error(response.status===403?'This invitation is invalid or unavailable for this desk. Ask your desk owner for a new link.':'Sign-in is unavailable. Reopen your invitation to try again.');
    location.replace(base);
  }catch(error){message.textContent=error.message;}
}else if(service && location.pathname===base){
  // Staff already signed into shipping before the service dashboard launched can open it directly.
  try{const bridge=await fetch('/shipping/api/open-service',{method:'POST'});if(bridge.ok)location.replace(base);}catch{}
}else if(location.pathname.endsWith('/login')){
  document.getElementById('open').hidden=false;
}
