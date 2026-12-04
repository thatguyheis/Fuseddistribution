const inputLimit=24*1024*1024;
async function preparePhoto(file) {
  if(!file || file.size>inputLimit) throw Error('Choose a photo smaller than 24 MiB.');
  const image=await createImageBitmap(file).catch(()=>{throw Error('This photo format could not be read. Try a JPEG or PNG.');});
  const canvas=document.createElement('canvas');
  try {
    let side=Math.min(1440,Math.max(image.width,image.height));
    for(let attempt=0;attempt<5;attempt++) {
      const scale=side/Math.max(image.width,image.height);
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      const context=canvas.getContext('2d');
      context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',0.83);
      const prefix='data:image/jpeg;base64,';
      if(data.startsWith(prefix) && data.length-prefix.length<=4*Math.ceil(360*1024/3)) return data.slice(prefix.length);
      side=Math.floor(side*0.75);
    }
    throw Error('Choose a smaller photo.');
  } finally {image.close();canvas.width=0;canvas.height=0;}
}
export function casePhotos(item,state,api) {
  const {el}=api;
  const photos=state.photos.filter(p=>p.caseId===item.id);
  const actor=state.actor;
  const mayAttach=item.status==='open' && photos.length<4 &&
    (['owner','admin','office','shipping'].includes(actor.role) || (actor.role==='host' && item.kind==='clarification' && item.owner===actor.name));
  const box=el('section',{class:'stack'},el('h3',{},'Case photos'));
  if(photos.length) box.append(el('ul',{},photos.map((p,i)=>el('li',{},
    el('a',{href:'/shipping/api/evidence/'+encodeURIComponent(p.id),target:'_blank',rel:'noopener'},'Photo '+(i+1)),
    ' · '+p.addedBy+' · '+new Date(p.addedAt).toLocaleString()))));
  else if(!mayAttach) box.append(el('p',{class:'muted'},'No photos attached.'));
  if(mayAttach) {
    const file=el('input',{type:'file',accept:'image/*',required:true});
    const button=el('button',{type:'submit',class:'secondary'},'Attach photo');
    const label=el('label',{class:'field'},'Choose a photo',file);
    const form=el('form',{class:'stack'},label,el('div',{},button));
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!file.files[0]) return;
      button.disabled=true;file.disabled=true;
      try {
        const jpeg=await preparePhoto(file.files[0]);
        await api.act('case.photo',{caseId:item.id,jpeg});
      } catch(error){api.fail(error);}
      finally {button.disabled=false;file.disabled=false;}
    };
    box.append(form);
  }
  return box;
}
