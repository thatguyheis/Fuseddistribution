// ZIP32 store mode. Each entry streams original bytes with a trailing CRC descriptor.
// All offsets are checked before the download begins. Only the directory stays in memory.
const encoder = new TextEncoder();
const crcTable = Uint32Array.from({length:256}, (_, value) => {
  for (let bit=0; bit<8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});

function record(length, signature) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0,signature,true);
  return {bytes,short:(offset,n)=>view.setUint16(offset,n,true),long:(offset,n)=>view.setUint32(offset,n,true)};
}
function local(entry) {
  const out = record(30+entry.name.length,0x04034b50);
  out.short(4,20); out.short(6,8); out.short(12,33); out.short(26,entry.name.length);
  out.bytes.set(entry.name,30);
  return out.bytes;
}
function directory(entry) {
  const out = record(46+entry.name.length,0x02014b50);
  out.short(4,20); out.short(6,20); out.short(8,8); out.short(14,33);
  out.long(16,entry.crc); out.long(20,entry.size); out.long(24,entry.size);
  out.short(28,entry.name.length); out.long(42,entry.offset); out.bytes.set(entry.name,46);
  return out.bytes;
}
function* archive(entries, dirOffset, dirSize) {
  for (const entry of entries) {
    yield local(entry);
    let crc=0xffffffff;
    for (const bytes of entry.parts()) {
      for (let i=0;i<bytes.length;i++) crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
      yield bytes;
    }
    entry.crc=(crc^0xffffffff)>>>0;
    const end=record(16,0x08074b50);
    end.long(4,entry.crc); end.long(8,entry.size); end.long(12,entry.size);
    yield end.bytes;
  }
  for (const entry of entries) yield directory(entry);
  const end=record(22,0x06054b50);
  end.short(8,entries.length); end.short(10,entries.length);
  end.long(12,dirSize); end.long(16,dirOffset);
  yield end.bytes;
}
export function photoArchive(id, photos) {
  if (!photos.length) return new Response('No photos are available for this request.',{status:404});
  let dataSize=0, dirSize=0;
  const entries=photos.map((photo,index)=>{
    const name=encoder.encode(String(index+1).padStart(2,'0')+'-'+photo.filename);
    const offset=dataSize;
    dataSize+=30+name.length+photo.size+16;
    dirSize+=46+name.length;
    return {name,offset,size:photo.size,parts:photo.parts};
  });
  const total=dataSize+dirSize+22;
  if (entries.length>65535 || total>0xffffffff) return new Response('Choose individual downloads for an archive this large.',{status:413});
  const chunks=archive(entries,dataSize,dirSize);
  const stream=new ReadableStream({
    pull(controller){const next=chunks.next();if(next.done)controller.close();else controller.enqueue(next.value);},
    cancel(){chunks.return();}
  },{highWaterMark:0});
  return new Response(stream,{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="request-'+id+'-photos.zip"','Content-Length':String(total)}});
}
