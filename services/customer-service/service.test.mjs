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
  assert.equal(cases[0].detail,'Confirm the slab before dispatch');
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
