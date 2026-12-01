import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initEvidence,handleEvidence,evidenceState,readEvidence} from './evidence.js';

const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCOAelv/9k=';
const store=()=>{
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args){const data=db.prepare(query).all(...args.map(
    x=>x instanceof ArrayBuffer?new Uint8Array(x):x));return {toArray:()=>data};}};
  sql.exec('CREATE TABLE cases(id,kind,owner,status)');
  sql.exec("INSERT INTO cases VALUES('c','clarification','Host A','open')");
  initEvidence(sql);
  return sql;
};
const actor={name:'Host A',role:'host'};
test('only an authorized case editor can attach; records expose metadata, serve private images and deduplicate retries',async()=>{
  const sql=store(), data={caseId:'c',jpeg};
  assert.throws(()=>handleEvidence(sql,'case.photo',data,{...actor,name:'Other'}),{status:403});
  assert.throws(()=>handleEvidence(sql,'case.photo',{...data,jpeg:'bm90YW5pbWFnZQ=='},actor),{status:400});
  const {id}=handleEvidence(sql,'case.photo',data,actor);
  assert.deepEqual(handleEvidence(sql,'case.photo',data,actor),{id});
  const [record]=evidenceState(sql).photos;assert.equal(record.addedBy,'Host A');assert.equal(record.jpeg,undefined);
  assert.throws(()=>readEvidence(sql,id,null),{status:403});
  const res=readEvidence(sql,id,actor);assert.equal(res.headers.get('content-type'),'image/jpeg');
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'),jpeg);
  sql.exec("UPDATE cases SET status='resolved'");
  assert.throws(()=>handleEvidence(sql,'case.photo',data,actor),{status:409});
});
test('evidence rejects oversized payloads and caps storage at four photos per case',()=>{
  const sql=store();
  assert.throws(()=>handleEvidence(sql,'case.photo',{caseId:'c',jpeg:'A'.repeat(500000)},actor),{status:413});
  for(let i=0;i<4;i++) {
    const bytes=Buffer.from(jpeg,'base64');
    // APP0 density varies between valid independent image files.
    bytes[13]=i+2;
    handleEvidence(sql,'case.photo',{caseId:'c',jpeg:bytes.toString('base64')},actor);
  }
  assert.throws(()=>handleEvidence(sql,'case.photo',{caseId:'c',jpeg},actor),{status:409});
});
