import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initOrders,handleOrders,ordersState} from '../shipping/orders.js';
import {initService,serviceState,handleService} from './service.js';

const service={name:'Call desk',role:'service'}, shipping={name:'Packing bench',role:'shipping'};
const office={name:'Back office',role:'office'}, trader={name:'Trader',role:'trader'};
const now='2026-12-01T15:00:00.000Z';
function store() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args) {const rows=db.prepare(query).all(...args);return {toArray:()=>rows};}};
  initOrders(sql); initService(sql);
  function act(action,data,actor=service) {
    db.exec('BEGIN');
    try {
      const result=handleService(sql,action,data,actor) ?? handleOrders(sql,action,data,actor);
      db.exec('COMMIT');return result;
    } catch(error){db.exec('ROLLBACK');throw error;}
  }
  const newOrder=ref=>act('order.save',{ref,channel:'auction',lineRef:'L-001',description:'Sample lot',qty:1,settlement:'paid'},office).id;
  const newCall=(overrides={})=>act('service.create',{subject:'Parcel inquiry',channel:'phone',direction:'inbound',occurredAt:now,
    caller:'Private caller',contact:'Private callback number',note:'Private conversation\nSecond line',...overrides}).id;
  return {sql,act,newOrder,newCall};
}
const hasStatus=status=>error=>error.status===status;
test('service records persist private notes and tracking; routine changes do not open shipping exceptions',()=>{
  const {sql,act,newCall}=store(), id=newCall();
  act('service.update',{id,carrier:'FedEx',tracking:'TEST-123',followUp:now,status:'waiting'});
  act('service.note',{id,body:'Private follow-up.'},office);
  const state=serviceState(sql,service);
  assert.equal(state.serviceTickets[0].occurredAt,now);
  assert.equal(state.serviceTickets[0].tracking,'TEST-123');
  assert.equal(state.serviceTickets[0].contact,'Private callback number');
  assert.equal(state.serviceTickets[0].status,'waiting');
  assert.deepEqual(state.serviceNotes.map(n=>n.author),[service.name,office.name]);
  assert.equal(ordersState(sql).cases.length,0);
  for (const role of ['shipping','trader','host']) {
    const actor={name:role,role};
    assert.deepEqual(serviceState(sql,actor),{serviceTickets:[],serviceNotes:[]});
    assert.throws(()=>act('service.note',{id,body:'unauthorized'},actor),hasStatus(403));
  }
});
test('escalation creates one linked shipping case and shares only the explicit handoff',()=>{
  const {sql,act,newCall,newOrder}=store();
  const id=newCall();
  assert.throws(()=>act('service.escalate',{id,summary:'Check parcel'}),hasStatus(409));
  const orderId=newOrder('INV-1');
  act('service.update',{id,orderId});
  const {caseId}=act('service.escalate',{id,summary:'Confirm the slab\nbefore dispatch',kind:'clarification',blocking:true});
  assert.deepEqual(act('service.escalate',{id,summary:'Repeated click'}),{id,caseId});
  const cases=ordersState(sql).cases;
  assert.equal(cases.length,1);
  assert.equal(cases[0].blocking,1);
  assert.equal(cases[0].orderId,orderId);
  assert.equal(cases[0].detail,'Case 1001: Confirm the slab before dispatch');
  assert.equal(cases[0].createdBy,service.name);
  assert.doesNotMatch(JSON.stringify(cases),/Private|callback|inquiry/);
  assert.throws(()=>act('service.update',{id,orderId:''}),hasStatus(409));
  act('case.resolve',{id:caseId,resolution:'Checked the slab'},shipping);
  const [record]=serviceState(sql,service).serviceTickets;
  assert.equal(record.caseStatus,'resolved');assert.equal(record.caseResolution,'Checked the slab');
  assert.equal(act('service.escalate',{id,summary:'Repeat after resolution'}).caseId,caseId);
  assert.equal(ordersState(sql).cases.length,1);
});
test('shipping decisions are validated on current shipment and ticket state',()=>{
  const {act,sql,newCall,newOrder}=store();
  const orderId=newOrder('INV-2'),id=newCall({orderId});
  act('service.update',{id,status:'closed'});
  assert.throws(()=>act('service.escalate',{id,summary:'Check lot'}),hasStatus(409));
  act('service.update',{id,status:'open'});
  sql.exec("UPDATE orders SET status='dispatched' WHERE id=?",orderId);
  assert.throws(()=>act('service.escalate',{id,summary:'Hold parcel',blocking:true}),hasStatus(409));
  assert.equal(ordersState(sql).cases.length,0);
  const {caseId}=act('service.escalate',{id,summary:'Check delivery scan'});
  assert.equal(ordersState(sql).cases[0].blocking,0);
  assert.equal(serviceState(sql,office).serviceTickets[0].caseId,caseId);
  assert.throws(()=>act('service.update',{id,tracking:'x'.repeat(121)}),hasStatus(400));
});
test('trader can open a nonblocking clarification only; service uses the linked exception workflow',()=>{
  const {act,newOrder,sql}=store(),orderId=newOrder('INV-3');
  const data={orderId,kind:'clarification',owner:'Lot lead',detail:'Verify date',nextAction:'Check slab',due:now,blocking:false};
  assert.throws(()=>act('case.open',{...data,blocking:true},trader),hasStatus(403));
  assert.throws(()=>act('case.open',{...data,kind:'packing'},trader),hasStatus(403));
  assert.throws(()=>act('case.open',data,service),hasStatus(403));
  const {id}=act('case.open',data,trader);
  assert.throws(()=>act('case.resolve',{id,resolution:'Verified'},trader),hasStatus(403));
  assert.equal(ordersState(sql).cases.length,1);
});

test('case numbers count up from 1001 and tickets made before numbering get numbers oldest first',()=>{
  const {act,sql}=store();
  const first=act('service.create',{subject:'First',channel:'phone',direction:'inbound',occurredAt:now});
  const second=act('service.create',{subject:'Second',channel:'email',direction:'inbound',occurredAt:now});
  assert.equal(first.caseNumber,1001);assert.equal(second.caseNumber,1002);
  act('service.update',{id:first.id,status:'closed'});
  const closed=serviceState(sql,service).serviceTickets.find(t=>t.id===first.id);
  assert.equal(closed.caseNumber,1001);assert.equal(closed.status,'closed');

  // A desk created before case numbers existed.
  const db=new DatabaseSync(':memory:');
  const legacy={exec(query,...args) {const rows=db.prepare(query).all(...args);return {toArray:()=>rows};}};
  initOrders(legacy);
  db.exec(`CREATE TABLE service_tickets(id TEXT PRIMARY KEY,subject TEXT NOT NULL,channel TEXT NOT NULL,direction TEXT NOT NULL,
    occurredAt TEXT NOT NULL,caller TEXT NOT NULL,contact TEXT NOT NULL,orderId TEXT NOT NULL DEFAULT '',carrier TEXT NOT NULL,
    tracking TEXT NOT NULL,followUp TEXT NOT NULL,status TEXT NOT NULL,createdBy TEXT NOT NULL,createdAt TEXT NOT NULL,
    updatedBy TEXT NOT NULL,updatedAt TEXT NOT NULL,caseId TEXT UNIQUE REFERENCES cases(id))`);
  for (const [id,at] of [['newer','2026-11-02T00:00:00Z'],['older','2026-11-01T00:00:00Z']])
    db.prepare(`INSERT INTO service_tickets VALUES(?,'Old','phone','inbound',?,'','','','','','','open','x',?,'x',?,NULL)`).run(id,at,at,at);
  initService(legacy);initService(legacy);
  const numbers=Object.fromEntries(db.prepare('SELECT id,caseNumber FROM service_tickets').all().map(r=>[r.id,r.caseNumber]));
  assert.deepEqual(numbers,{older:1001,newer:1002});
  const next=handleService(legacy,'service.create',{subject:'New',channel:'phone',direction:'inbound',occurredAt:now},service);
  assert.equal(next.caseNumber,1003);
});

test('shipping summaries use the available length after case numbering and whitespace normalization',()=>{
  const d=store(),orderId=d.newOrder('INV-SUMMARY');
  const id=d.newCall({orderId}),ticket=serviceState(d.sql,service).serviceTickets[0];
  const prefix='Case '+ticket.caseNumber+': ', limit=600-prefix.length;
  assert.throws(()=>d.act('service.escalate',{id,summary:'s'.repeat(limit+1)}),hasStatus(400));
  d.act('service.escalate',{id,summary:'s'.repeat(limit-2)+'\n\nX'});
  const detail=ordersState(d.sql).cases[0].detail;
  assert.equal(detail,prefix+'s'.repeat(limit-2)+' X');assert.equal(detail.length,600);
});
