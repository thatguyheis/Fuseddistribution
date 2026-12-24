const byId=id=>document.getElementById(id);
const form=byId('join');
const endpoint=location.pathname+'?offer=1';
async function request(options){
  const response=await fetch(endpoint,{credentials:'omit',cache:'no-store',...options});
  const body=await response.json();
  if(!response.ok)throw new Error(body.error||'This offer is unavailable.');
  return body;
}
try{
  const offer=await request();
  byId('sale').textContent=offer.name+' · Auction '+offer.showId;
  for(const gift of offer.gifts){
    const label=document.createElement('label');
    const option=document.createElement('input');
    option.type='radio';option.name='giftId';option.value=gift.id;
    option.required=true;option.disabled=!gift.available;
    label.append(option,gift.name+(gift.available?'':' · All claimed'));
    byId('choices').append(label);
  }
  byId('deadline').textContent=new Intl.DateTimeFormat('en-US',{
    timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'
  }).format(new Date(offer.deadline));
  byId('places').textContent=offer.capacity+' enrollment '+(offer.capacity===1?'spot':'spots')+' · Purchase required';
  byId('terms').textContent=offer.terms;
  byId('loading').hidden=true;
  byId('offer').hidden=false;
}catch(error){byId('loading').textContent=error.message;}
form.onsubmit=async event=>{
  event.preventDefault();
  const button=form.querySelector('button');
  if(button.disabled)return;
  button.disabled=true;
  byId('error').textContent='';
  try{
    const entry=await request({method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({fullName:form.elements.fullName.value,giftId:form.elements.giftId.value,email:form.elements.email.value,website:form.elements.website.value,accept:form.elements.accept.checked})});
    form.reset();
    form.hidden=true;
    byId('auction').href=entry.auctionUrl;
    byId('done').hidden=false;
    byId('done').focus();
  }catch(error){byId('error').textContent=error.message;button.disabled=false;}
};
