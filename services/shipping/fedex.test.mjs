import test from 'node:test';
import assert from 'node:assert/strict';
import {lookupFedEx} from './fedex.js';

const tracking='123456789012';
const config=()=>({FEDEX_CLIENT_ID:'local-test-client',FEDEX_CLIENT_SECRET:'local-test-secret',FEDEX_ENV:'sandbox'});
const auth=()=>Response.json({access_token:'test-token',expires_in:3600});
const body=(items,number=tracking)=>({output:{completeTrackResults:[{trackingNumber:number,trackResults:items}]}});
const hit=(number=tracking)=>({trackingNumberInfo:{trackingNumber:number},latestStatusDetail:{description:'In transit'},recipientInformation:{name:'Private recipient'},
  scanEvents:[{date:'2026-09-11T10:10:00-07:00',eventDescription:'In transit'},{date:'2026-09-10T09:01:00-07:00',eventDescription:'At sorting facility'}]});
test('FedEx lookup uses fixed OAuth and tracking endpoints, selects latest scan and returns only allowed fields',async()=>{
  const env=config();let authCount=0;
  const fakeFetch=async(url,request)=>{
    assert.equal(request.method,'POST');assert.equal(request.redirect,'error');assert.ok(request.signal);
    if (url==='https://apis-sandbox.fedex.com/oauth/token') {authCount++;assert.equal(request.body.get('grant_type'),'client_credentials');return auth();}
    assert.equal(url,'https://apis-sandbox.fedex.com/track/v1/trackingnumbers');assert.equal(request.headers.Authorization,'Bearer test-token');
    assert.deepEqual(JSON.parse(request.body),{includeDetailedScans:true,trackingInfo:[{trackingNumberInfo:{trackingNumber:tracking}}]});
    return Response.json(body([hit()]));
  };
  for (let i=0;i<2;i++) assert.deepEqual(await lookupFedEx(env,tracking,fakeFetch),{status:'In transit',scanAt:'2026-09-11T17:10:00.000Z',scanDescription:'In transit'});
  assert.equal(authCount,1);
});
test('FedEx rejects missing configuration, invalid numbers, unrelated or ambiguous records',async()=>{
  const noFetch=()=>assert.fail('unexpected request');
  await assert.rejects(lookupFedEx({},tracking,noFetch),{status:503});
  await assert.rejects(lookupFedEx(config(),'invalid',noFetch),{status:400});
  await assert.rejects(lookupFedEx({...config(),FEDEX_ENV:'not-a-real-origin'},tracking,noFetch),{status:503});
  for (const [result,status] of [[body([hit('923456789012')]),404],[body([hit()],'923456789012'),404],[body([hit(),hit()]),409]]) {
    await assert.rejects(lookupFedEx(config(),tracking,async url=>url.endsWith('token')?auth():Response.json(result)),{status});
  }
});
test('carrier failures never expose carrier responses or credentials',async()=>{
  for (const [upstream,status] of [[429,429],[403,503],[500,502]]) {
    await assert.rejects(lookupFedEx(config(),tracking,async()=>new Response('private carrier context',{status:upstream})),e=>e.status===status&&!e.message.includes('private'));
  }
});
