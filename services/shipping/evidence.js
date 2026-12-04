const maxBytes=360*1024;
const authenticatedRoles=['owner','admin','office','shipping','host'];
const metadata='id,caseId,addedBy,addedAt';
function reject(message,status) {
  throw Object.assign(new Error(message),{status});
}
export function initEvidence(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS case_photos (
    id TEXT PRIMARY KEY, caseId TEXT NOT NULL, addedBy TEXT NOT NULL, addedAt TEXT NOT NULL,
    jpeg BLOB NOT NULL
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS case_photos_by_case ON case_photos(caseId)');
}
export function evidenceState(sql) {
  return {photos:sql.exec('SELECT '+metadata+' FROM case_photos ORDER BY addedAt,id').toArray()};
}
function jpegBytes(encoded) {
  if(typeof encoded!=='string' || !encoded.length) reject('Choose a JPEG photo.',400);
  if(encoded.length>4*Math.ceil(maxBytes/3)) reject('The photo exceeds 360 KiB.',413);
  if(encoded.length%4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) reject('The photo could not be read.',400);
  const raw=atob(encoded);
  const bytes=Uint8Array.from(raw, c=>c.charCodeAt(0));
  if(bytes.length<16 || bytes[0]!==0xff || bytes[1]!==0xd8 || bytes.at(-2)!==0xff || bytes.at(-1)!==0xd9) {
    reject('Choose a complete JPEG image.',400);
  }
  // Limit dimensions before browsers decode a shared evidence image.
  let sawFrame=false;
  for(let offset=2;offset<bytes.length-3;) {
    if(bytes[offset++]!==0xff) break;
    while(bytes[offset]===0xff) offset++;
    const marker=bytes[offset++];
    const size=bytes[offset]*256+bytes[offset+1];
    if(!Number.isInteger(size) || size<2 || offset+size>bytes.length-2) break;
    if(marker===0xc0 || marker===0xc2) {
      if(size<11) break;
      const height=bytes[offset+3]*256+bytes[offset+4], width=bytes[offset+5]*256+bytes[offset+6];
      if(!width || !height || width>1600 || height>1600) reject('The photo exceeds the evidence image dimensions.',400);
      sawFrame=true;
    }
    if(marker===0xda) {
      if(sawFrame && size>=6 && offset+size<bytes.length-2) return bytes;
      break;
    }
    offset+=size;
  }
  reject('Choose a supported JPEG image.',400);
}
export function handleEvidence(sql,action,data,actor) {
  if(action!=='case.photo') return undefined;
  if(!authenticatedRoles.includes(actor?.role)) reject('Staff sign-in is required.',403);
  if(typeof data.caseId!=='string' || data.caseId.length>100) reject('Choose a case.',400);
  const item=sql.exec('SELECT id,kind,owner,status FROM cases WHERE id=?',data.caseId).toArray()[0];
  if(!item) reject('Case not found.',404);
  if(actor.role==='host' && (item.kind!=='clarification' || item.owner!==actor.name)) reject('Only the assigned host can attach a clarification photo.',403);
  if(item.status!=='open') reject('This case is already resolved.',409);
  const bytes=jpegBytes(data.jpeg);
  const existing=sql.exec('SELECT id FROM case_photos WHERE caseId=? AND jpeg=?',item.id,bytes.buffer).toArray()[0];
  if(existing) return {id:existing.id};
  if(sql.exec('SELECT count(*) AS total FROM case_photos WHERE caseId=?',item.id).toArray()[0].total>=4) reject('This case already has four photos.',409);
  const id=crypto.randomUUID();
  sql.exec('INSERT INTO case_photos (id,caseId,addedBy,addedAt,jpeg) VALUES(?,?,?,?,?)',
    id,item.id,actor.name,new Date().toISOString(),bytes.buffer);
  return {id};
}
export function readEvidence(sql,id,actor) {
  if(!authenticatedRoles.includes(actor?.role)) reject('Staff sign-in is required.',403);
  const image=sql.exec('SELECT jpeg FROM case_photos WHERE id=?',id).toArray()[0];
  if(!image) reject('Photo not found.',404);
  return new Response(image.jpeg,{headers:{
    'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Content-Disposition':'inline; filename="case-photo.jpg"','Content-Security-Policy':"default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy':'same-origin'
  }});
}
