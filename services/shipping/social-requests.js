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
