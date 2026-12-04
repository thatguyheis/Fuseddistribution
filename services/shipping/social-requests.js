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
