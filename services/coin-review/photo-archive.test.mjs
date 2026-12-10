import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {crc32} from 'node:zlib';
import test from 'node:test';
import {HighlightRequests} from './highlights.js';
import {boundedUpload, readPhoto, storePhoto} from './photos.js';
import {highlightArchive} from '../shipping/social-requests.js';

function fixture(){
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args){
    const statement=db.prepare(query);
    const params=args.map(arg=>arg instanceof ArrayBuffer?new Uint8Array(arg):arg);
    if (statement.columns().length) {
      const rows=statement.all(...params);
      return {one:()=>rows[0],toArray:()=>rows};
    }
    statement.run(...params);
  }};
  const state=new HighlightRequests({storage:{sql,transactionSync:f=>f(),setAlarm:async()=>{}}},{});
  const id=crypto.randomUUID();
  const read=(suffix='')=>state.fetch(new Request('https://test.internal/'+id+suffix));
  const binding={idFromName:key=>key,get:key=>{assert.equal(key,id);return {fetch:url=>state.fetch(new Request(url))};}};
  return {sql,state,id,read,binding,db};
}
function zipContents(buffer){
  const end=buffer.length-22;
  assert.equal(buffer.readUInt32LE(end),0x06054b50);
  const count=buffer.readUInt16LE(end+10);
  let pos=buffer.readUInt32LE(end+16);
  const entries=[];
  for(let i=0;i<count;i++){
    assert.equal(buffer.readUInt32LE(pos),0x02014b50);
    const length=buffer.readUInt16LE(pos+28);
    const name=buffer.subarray(pos+46,pos+46+length).toString('ascii');
    const offset=buffer.readUInt32LE(pos+42);
    assert.equal(buffer.readUInt32LE(offset),0x04034b50);
    const size=buffer.readUInt32LE(pos+24);
    const start=offset+30+buffer.readUInt16LE(offset+26);
    const bytes=buffer.subarray(start,start+size);
    assert.equal(crc32(bytes),buffer.readUInt32LE(pos+16));
    assert.equal(buffer.readUInt32LE(start+size),0x08074b50);
    assert.equal(crc32(bytes),buffer.readUInt32LE(start+size+4));
    entries.push({name,bytes});
    pos+=46+length;
  }
  assert.equal(pos,end);
  return entries;
}
test('chunked uploads accept actual sizes and enforce limit even without a Content-Length',async()=>{
  const png=Uint8Array.of(137,80,78,71,13,10,26,10,0);
  const upload=await readPhoto(new Request('https://test/',{method:'PUT',body:png}),crypto.randomUUID(),10);
  assert.equal(upload.info.size,png.byteLength);
  assert.equal((await boundedUpload(new Request('https://test/',{method:'PUT',body:png}),8)).status,413);
  assert.equal((await boundedUpload(new Request('https://test/',{method:'PUT',body:png,headers:{'Content-Length':'10'}}),10)).status,400);
});
test('archive streams legacy, attached and recovered originals with safe unique names and valid checksums',async()=>{
  const {sql,id,read,binding,db}=fixture();
  try {
    assert.equal((await read('?archive=1')).status,404);
    const old=Buffer.from([255,216,255,224,0]);const first=Buffer.alloc(524309,11), second=Buffer.from([71,81,21]);
    const infos=[first,second].map(bytes=>({id:crypto.randomUUID(),name:'../../same.png',type:'image/png',size:bytes.length,extension:'png'}));
    sql.exec('CREATE TABLE photo(part INTEGER PRIMARY KEY,bytes BLOB NOT NULL)');
    sql.exec('INSERT INTO photo VALUES(0,?)',old);
    sql.exec('INSERT INTO submission VALUES(1,?)',JSON.stringify({id,photo:{type:'image/jpeg',extension:'jpg',size:old.length},photos:[infos[0]]}));
    sql.exec('CREATE TABLE staged_photos(id TEXT PRIMARY KEY,meta TEXT NOT NULL)');
    for (const [index,bytes] of [first,second].entries()){
      storePhoto(sql,'request',{info:infos[index],bytes:new Uint8Array(bytes)});
      sql.exec('INSERT INTO staged_photos VALUES(?,?)',infos[index].id,JSON.stringify(infos[index]));
    }
    const response=await highlightArchive(binding,id);
    assert.equal(response.status,200);
    assert.match(response.headers.get('Content-Disposition'),/^attachment/);
    const archive=Buffer.from(await response.arrayBuffer());
    assert.equal(archive.length,Number(response.headers.get('Content-Length')));
    const entries=zipContents(archive);
    assert.deepEqual(entries.map(e=>e.name),['01-highlight-'+id+'.jpg','02-same.png','03-same.png']);
    assert.deepEqual(entries.map(e=>e.bytes),[old,first,second]);
    for(const [query,bytes] of [['?download=1',old],['?photo='+infos[0].id+'&download=1',first]]){
      const result=await read(query);assert.match(result.headers.get('Content-Disposition'),/^attachment/);
      assert.deepEqual(Buffer.from(await result.arrayBuffer()),bytes);
    }
    sql.exec('DELETE FROM photo_blobs WHERE id=? AND part=1',infos[0].id);
    assert.equal((await read('?photo='+infos[0].id)).status,404);
    assert.equal((await highlightArchive(binding,id)).status,409);
    assert.equal((await read('?photo='+infos[1].id)).status,200);
  }finally{db.close();}
});
