const partSize = 512 * 1024;
export const validPhotoId = value => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value || '');
export function photoFormat(bytes) {
  const tag = (a,b) => String.fromCharCode(...bytes.subarray(a,b));
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return ['image/jpeg','jpg'];
  if ([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return ['image/png','png'];
  if (tag(0,4)==='RIFF' && tag(8,12)==='WEBP') return ['image/webp','webp'];
  if (tag(4,8)==='ftyp' && ['heic','heix','hevc','hevx','mif1','msf1'].includes(tag(8,12))) return ['image/heif','heif'];
  if (tag(4,8)==='ftyp' && ['avif','avis'].includes(tag(8,12))) return ['image/avif','avif'];
  return null;
}
export async function boundedUpload(request,limit) {
  const declared=request.headers.get('Content-Length');
  if (declared!==null && (!/^\d+$/.test(declared) || Number(declared)>limit)) return new Response('Upload exceeds the size limit.',{status:413});
  const reader=request.body?.getReader();
  if (!reader) return new Response('Missing upload body.',{status:400});
  const chunks=[];
  let size=0;
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>limit) { await reader.cancel(); return new Response('Upload exceeds the size limit.',{status:413}); }
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  if (!size || (declared!==null && Number(declared)!==size)) return new Response('Upload is incomplete. Please retry.',{status:400});
  const bytes=new Uint8Array(size);
  let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
}
export async function readPhoto(request,id,limit) {
  if (!validPhotoId(id)) return new Response('Invalid photo identifier.', {status:400});
  const bytes=await boundedUpload(request,limit);
  if (bytes instanceof Response) return bytes;
  const size=bytes.byteLength;
  const format=photoFormat(bytes);
  if (!format) return new Response('Choose a JPEG, PNG, WebP, HEIF or AVIF photo.',{status:415});
  let name;
  try {name=decodeURIComponent(request.headers.get('X-Photo-Name') || '').slice(0,180);} catch {}
  return {bytes, info:{id,size,type:format[0],extension:format[1],name:name || 'Photo.'+format[1]}};
}
export function storePhoto(sql,owner,{info,bytes}) {
  sql.exec('CREATE TABLE IF NOT EXISTS photo_blobs(owner TEXT,id TEXT,part INTEGER,bytes BLOB NOT NULL,PRIMARY KEY(owner,id,part))');
  for (let pos=0;pos<bytes.length;pos+=partSize) sql.exec('INSERT INTO photo_blobs VALUES(?,?,?,?)',owner,info.id,pos/partSize,bytes.slice(pos,pos+partSize).buffer);
}
function filenameFor(info) {
  const extensions={'image/jpeg':['jpg','jpeg'],'image/png':['png'],'image/webp':['webp'],'image/heif':['heif','heic'],'image/heic':['heic','heif'],'image/avif':['avif']};
  const allowed=extensions[info.type];
  if (!allowed) return null;
  const fallback='photo.'+allowed[0];
  let filename=String(info.name || fallback).split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._ -]/g,'-').replace(/^[. ]+|[. ]+$/g,'').slice(0,170) || fallback;
  if (!allowed.includes(filename.split('.').pop().toLowerCase())) filename+='.'+allowed[0];
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(filename)) filename='photo-'+filename;
  return filename;
}
export function storedPhoto(sql,owner,info,legacy=false) {
  if (!info || !Number.isSafeInteger(info.size) || info.size<1) return null;
  const filename=filenameFor(info);
  if (!filename) return null;
  const table=legacy?'photo':'photo_blobs';
  const where=legacy?'':' WHERE owner=? AND id=?';
  const params=legacy?[]:[owner,info.id];
  if (!sql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?",table).one().n) return null;
  const actual=sql.exec('SELECT COUNT(*) AS n,MIN(part) AS first,MAX(part) AS last,SUM(length(bytes)) AS size FROM '+table+where,...params).one();
  if (actual.n!==Math.ceil(info.size/partSize) || actual.first!==0 || actual.last!==actual.n-1 || actual.size!==info.size) return null;
  function* parts() {
    for (let index=0;index<actual.n;index++) {
      const row=sql.exec('SELECT bytes FROM '+table+where+(legacy?' WHERE':' AND')+' part=?',...params,index).one();
      yield new Uint8Array(row.bytes);
    }
  }
  return {filename,type:info.type,size:info.size,parts};
}
export function servePhoto(sql,owner,info,download=false,legacy=false) {
  const source=storedPhoto(sql,owner,info,legacy);
  if (!source) return new Response('Photo unavailable. Its original bytes could not be found.',{status:404});
  const parts=source.parts();
  const body=new ReadableStream({pull(controller){
    const next=parts.next();if(next.done)controller.close();else controller.enqueue(next.value);
  },cancel(){parts.return();}},{highWaterMark:0});
  return new Response(body,{headers:{'Content-Type':source.type,'Content-Length':String(source.size),'Content-Disposition':(download?'attachment':'inline')+'; filename="'+source.filename+'"'}});
}
