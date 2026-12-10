// Send office submissions into the existing Coin Review highlight inbox.
// The UUID keys the same Durable Object on retry, without a second copy of the request.
export async function submitSocialRequest(highlights, actor, id, data) {
  if (!data || typeof data!=='object' || Array.isArray(data) ||
      typeof data.highlight!=='string' || !data.highlight.trim() || data.highlight.length>2400 ||
      typeof data.platform!=='string' || data.platform.length>100 ||
      typeof data.deadline!=='string' || data.deadline.length>10) {
    return Response.json({error:'Enter the requested coin and check the optional fields.'},{status:400});
  }
  if (!highlights) return Response.json({error:'The social request inbox is unavailable. Try again shortly.'},{status:503});
  const form=new FormData();
  form.set('role','Social media');
  form.set('name',actor.name);
  for(const key of ['highlight','platform','deadline']) form.set(key,data[key].trim());
  const encoded=new Response(form);
  const bytes=await encoded.arrayBuffer();
  const headers={'Content-Type':encoded.headers.get('Content-Type'),'Content-Length':String(bytes.byteLength)};
  try {
    const target=highlights.get(highlights.idFromName(id));
    const result=await target.fetch('https://requests.internal/'+id,{method:'POST',headers,body:bytes});
    if (result.ok) {
      const reference=await result.json();
      if (reference?.id===id) return Response.json({id},{status:201});
    } else if (result.status===400) {
      return Response.json({error:'Check the requested coin, platform, and deadline.'},{status:400});
    }
  } catch {}
  return Response.json({error:'Could not confirm the request. Try again to check the same submission.'},{status:503});
}
// Read existing entries in place. Only social submissions and the fields used
// by the Shipping Dashboard leave the shared inbox through this route.
export async function listSocialRequests(highlights, before) {
  if (!highlights) return Response.json({error:'The social request inbox is unavailable. Try again shortly.'},{status:503});
  try {
    const target=highlights.get(highlights.idFromName('inbox'));
    const result=await target.fetch('https://requests.internal/list'+(before===null?'':'?before='+before),{method:'GET'});
    if (result.ok) {
      const {items,next}=await result.json();
      if (Array.isArray(items) && (next===null || (Number.isSafeInteger(next) && next>0))) {
        return Response.json({
          items:items.filter(item=>item.role==='Social media').map(item=>({
            id:item.id, highlight:item.highlight, name:item.name, platform:item.platform,
            deadline:item.deadline, deadlineTime:item.deadlineTime, submitted:item.submitted
          })),
          next
        },{headers:{'Cache-Control':'private, no-store'}});
      }
    }
  } catch {}
  return Response.json({error:'Could not load the social requests. Try again shortly.'},{status:503});
}
// Reviewer view for Owner and Admin: every highlight request in the shared inbox
// (all roles), with photo details so the dashboard can preview and download them.
const photoTypes=['image/heic','image/jpeg','image/png','image/webp','image/heif','image/avif'];
const photoId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const text=(value,max)=>typeof value==='string'?value.slice(0,max):'';
function photoList(item){
  const list=(Array.isArray(item.photos)?item.photos:[]).filter(p=>p&&photoId.test(p.id)&&photoTypes.includes(p.type))
    .map(p=>({id:p.id,name:text(p.name,180)||'photo',type:p.type,size:Number(p.size)||0}));
  // Requests sent before multi-photo support keep a single photo on the request itself.
  if (item.photo&&photoTypes.includes(item.photo.type)) list.unshift({id:'legacy',name:'highlight-'+item.id+'.'+text(item.photo.extension,5),type:item.photo.type,size:Number(item.photo.size)||0});
  return list;
}
export async function listHighlightRequests(highlights, before) {
  if (!highlights) return Response.json({error:'The request inbox is unavailable. Try again shortly.'},{status:503});
  try {
    const target=highlights.get(highlights.idFromName('inbox'));
    const result=await target.fetch('https://requests.internal/list'+(before===null?'':'?before='+before),{method:'GET'});
    if (result.ok) {
      const {items,next}=await result.json();
      if (Array.isArray(items) && (next===null || (Number.isSafeInteger(next) && next>0))) {
        return Response.json({
          items:(await Promise.all(items.filter(item=>item&&photoId.test(item.id)).map(async item=>({
            id:item.id, role:text(item.role,30), name:text(item.name,100), highlight:text(item.highlight,2400),
            platform:text(item.platform,100), deadline:text(item.deadline,10), deadlineTime:text(item.deadlineTime,5),
            showName:text(item.showName,160), showDate:text(item.showDate,10), showTime:text(item.showTime,5),
            submitted:text(item.submitted,40), photos:photoList(item),
            unattached:await unattachedPhotos(highlights,item.id)
          })))),
          next
        },{headers:{'Cache-Control':'private, no-store'}});
      }
    }
  } catch {}
  return Response.json({error:'Could not load the requests. Try again shortly.'},{status:503});
}
// Stream one stored photo. download=true asks the browser to save it.
export async function highlightPhoto(highlights, id, photo, download) {
  if (!photoId.test(id) || !(photo==='legacy' || photoId.test(photo))) return Response.json({error:'Photo not found.'},{status:404});
  if (!highlights) return Response.json({error:'The request inbox is unavailable. Try again shortly.'},{status:503});
  try {
    const target=highlights.get(highlights.idFromName(id));
    const result=await target.fetch('https://requests.internal/'+id+(photo==='legacy'?'':'?photo='+photo),{method:'GET'});
    const type=(result.headers.get('Content-Type')||'').split(';')[0];
    if (result.status===404 || (result.ok && !photoTypes.includes(type))) return Response.json({error:'Photo not found.'},{status:404});
    if (result.ok) {
      const original=/filename="([^"]*)"/.exec(result.headers.get('Content-Disposition')||'')?.[1]||'photo';
      const filename=original.replace(/[^a-zA-Z0-9._ -]/g,'-').slice(0,180);
      const headers={'Content-Type':type,'Cache-Control':'private, no-store','Content-Disposition':(download?'attachment':'inline')+'; filename="'+filename+'"'};
      const length=result.headers.get('Content-Length');
      if (length) headers['Content-Length']=length;
      return new Response(result.body,{headers});
    }
  } catch {}
  return Response.json({error:'Could not load the photo. Try again shortly.'},{status:503});
}

// The request object validates every original and streams one ZIP.
export async function highlightArchive(highlights,id) {
  if (!photoId.test(id)) return Response.json({error:'Request not found.'},{status:404});
  if (!highlights) return Response.json({error:'The request inbox is unavailable.'},{status:503});
  try {
    const result=await highlights.get(highlights.idFromName(id)).fetch('https://requests.internal/'+id+'?archive=1');
    if ([404,409,413].includes(result.status)) return new Response(await result.text(),{status:result.status,headers:{'Content-Type':'text/plain; charset=utf-8'}});
    if (result.ok && result.headers.get('Content-Type')==='application/zip') {
      const headers=new Headers({'Content-Type':'application/zip','Content-Disposition':'attachment; filename="request-'+id+'-photos.zip"','Cache-Control':'private, no-store'});
      const length=result.headers.get('Content-Length');
      if (length) headers.set('Content-Length',length);
      return new Response(result.body,{headers});
    }
  } catch {}
  return Response.json({error:'Could not download the archive. Try again.'},{status:503});
}

// Photos uploaded for a request that were left out of the sent form. Kept for recovery.
async function unattachedPhotos(highlights,id) {
  try {
    const result=await highlights.get(highlights.idFromName(id)).fetch('https://requests.internal/'+id+'?staged=1');
    if (!result.ok) return [];
    const {photos}=await result.json();
    return (Array.isArray(photos)?photos:[]).filter(p=>p&&photoId.test(p.id)&&photoTypes.includes(p.type))
      .map(p=>({id:p.id,name:text(p.name,180)||'photo',type:p.type,size:Number(p.size)||0}));
  } catch { return []; }
}
// Upload one photo for a request before it is sent (same staging as the coin desk form).
export async function stageHighlightPhoto(highlights, id, photo, request) {
  if (!photoId.test(id) || !photoId.test(photo)) return Response.json({error:'Invalid photo.'},{status:400});
  if (!highlights) return Response.json({error:'The request inbox is unavailable. Try again shortly.'},{status:503});
  const headers=new Headers();
  for (const k of ['Content-Length','X-Photo-Name']) if (request.headers.has(k)) headers.set(k,request.headers.get(k));
  headers.set('Content-Type','application/octet-stream');
  try {
    const result=await highlights.get(highlights.idFromName(id)).fetch('https://requests.internal/'+id+'?photo='+photo,{method:'PUT',headers,body:request.body});
    if (result.ok) return new Response(null,{status:204});
    const message=(await result.text()).slice(0,200);
    if (result.status<500) return Response.json({error:message||'That photo could not be saved.'},{status:result.status});
  } catch {}
  return Response.json({error:'Could not upload the photo. Try again.'},{status:503});
}
const roleFor={office:'Back office',host:'Streamer',social:'Social media'};
// Send a request (with any uploaded photos) into the shared highlight inbox.
export async function sendHighlightRequest(highlights, actor, id, data) {
  const limits={highlight:2400,platform:100,deadline:10,deadlineTime:5,showName:160,showDate:10,showTime:5};
  if (!data || typeof data!=='object' || Array.isArray(data)) return Response.json({error:'Check the request fields.'},{status:400});
  for (const [key,max] of Object.entries(limits)) {
    if (data[key]===undefined) data[key]='';
    if (typeof data[key]!=='string' || data[key].length>max) return Response.json({error:'Check the '+key+' field.'},{status:400});
  }
  const ids=data.photoIds===undefined?[]:data.photoIds;
  if (!Array.isArray(ids) || ids.length>20 || !ids.every(v=>photoId.test(v)) || new Set(ids).size!==ids.length) return Response.json({error:'Invalid photo selection.'},{status:400});
  if (!data.highlight.trim() && !ids.length) return Response.json({error:'Describe the coin or attach a photo.'},{status:400});
  if (!highlights) return Response.json({error:'The request inbox is unavailable. Try again shortly.'},{status:503});
  const form=new FormData();
  form.set('role',roleFor[actor.role]||'Other');
  form.set('name',actor.role==='owner'?'Owner':actor.name);
  for (const key of Object.keys(limits)) form.set(key,data[key].trim());
  form.set('photoIds',JSON.stringify(ids));
  const encoded=new Response(form), bytes=await encoded.arrayBuffer();
  try {
    const result=await highlights.get(highlights.idFromName(id)).fetch('https://requests.internal/'+id,{method:'POST',
      headers:{'Content-Type':encoded.headers.get('Content-Type'),'Content-Length':String(bytes.byteLength)},body:bytes});
    if (result.ok) {
      const reference=await result.json();
      if (reference?.id===id) return Response.json({id},{status:201});
    } else if (result.status<500) {
      return Response.json({error:(await result.text()).slice(0,200)||'Check the request and try again.'},{status:result.status});
    }
  } catch {}
  return Response.json({error:'Could not confirm the request. Send it again to retry the same request.'},{status:503});
}
