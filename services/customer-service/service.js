import {createShippingCase} from '../shipping/orders.js';

const deskRoles = ['owner','admin','office','service'];
export function canUseService(actor) {return deskRoles.includes(actor?.role);}
const channels = ['phone','email','chat','other'];
const directions = ['inbound','outbound'];
const statuses = ['open','waiting','closed'];

function fail(message,status=400) {
  throw Object.assign(new Error(message),{status});
}

function clean(value,label,max,{required=false,multiline=false}={}) {
  if (value == null) value='';
  if (typeof value!=='string') fail('Enter valid '+label+'.');
  const result=value.trim().replace(/\r\n?/g,'\n');
  const controls=multiline ? /[\x00-\x08\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if ((required && !result) || result.length>max || controls.test(result)) fail('Check '+label+'.');
  return result;
}
function choice(value,options,label) {
  if (!options.includes(value)) fail('Choose a valid '+label+'.');
  return value;
}
function time(value,label,required=false) {
  const result=clean(value,label,40,{required});
  if (!result) return '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(result) || !Number.isFinite(Date.parse(result))) fail('Choose a valid time for '+label+'.');
  return new Date(result).toISOString();
}
function linkedOrder(sql,id) {
  const orderId=clean(id,'order reference',100);
  if (orderId && !sql.exec('SELECT id FROM orders WHERE id=?',orderId).toArray().length) fail('The linked order could not be found.',404);
  return orderId;
}

export function initService(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS service_tickets(
    id TEXT PRIMARY KEY,subject TEXT NOT NULL,channel TEXT NOT NULL,direction TEXT NOT NULL,
    occurredAt TEXT NOT NULL,caller TEXT NOT NULL,contact TEXT NOT NULL,orderId TEXT NOT NULL DEFAULT '',
    carrier TEXT NOT NULL,tracking TEXT NOT NULL,followUp TEXT NOT NULL,status TEXT NOT NULL,
    createdBy TEXT NOT NULL,createdAt TEXT NOT NULL,updatedBy TEXT NOT NULL,updatedAt TEXT NOT NULL,
    caseId TEXT UNIQUE REFERENCES cases(id)
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS service_notes(
    id TEXT PRIMARY KEY,ticketId TEXT NOT NULL REFERENCES service_tickets(id),
    body TEXT NOT NULL,author TEXT NOT NULL,at TEXT NOT NULL
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS service_notes_by_ticket ON service_notes(ticketId,at)');
  // Case numbers: plain sequential numbers from 1001. Tickets created before numbering
  // existed are numbered once, oldest first, so every ticket can be looked up.
  try {sql.exec('SELECT caseNumber FROM service_tickets LIMIT 1');}
  catch {sql.exec('ALTER TABLE service_tickets ADD COLUMN caseNumber INTEGER');}
  const missing=sql.exec('SELECT id FROM service_tickets WHERE caseNumber IS NULL ORDER BY createdAt,rowid').toArray();
  for (const row of missing) sql.exec('UPDATE service_tickets SET caseNumber=? WHERE id=?',nextCaseNumber(sql),row.id);
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS service_tickets_by_case_number ON service_tickets(caseNumber)');
}
function nextCaseNumber(sql) {
  return sql.exec('SELECT coalesce(max(caseNumber),1000)+1 AS n FROM service_tickets').toArray()[0].n;
}

export function serviceState(sql,actor) {
  if (!canUseService(actor)) return {serviceTickets:[],serviceNotes:[]};
  const serviceTickets=sql.exec(`SELECT t.*,c.status AS caseStatus,c.resolution AS caseResolution,c.detail AS caseSummary
    FROM service_tickets t LEFT JOIN cases c ON t.caseId=c.id ORDER BY t.updatedAt DESC,t.rowid DESC`).toArray();
  const serviceNotes=sql.exec('SELECT * FROM service_notes ORDER BY at,rowid').toArray();
  return {serviceTickets,serviceNotes};
}

function fields(sql,values) {
  return {
    subject:clean(values.subject,'subject',180,{required:true}),
    channel:choice(values.channel,channels,'contact channel'),
    direction:choice(values.direction,directions,'contact direction'),
    occurredAt:time(values.occurredAt,'contact time',true),
    caller:clean(values.caller,'caller name or reference',160),
    contact:clean(values.contact,'contact details',240),
    orderId:linkedOrder(sql,values.orderId),
    carrier:clean(values.carrier,'carrier',80),
    tracking:clean(values.tracking,'tracking number',120),
    followUp:time(values.followUp,'follow-up'),
    status:choice(values.status,statuses,'service status')
  };
}

function addNote(sql,ticketId,body,actor,at) {
  sql.exec('INSERT INTO service_notes(id,ticketId,body,author,at) VALUES(?,?,?,?,?)',crypto.randomUUID(),ticketId,body,actor.name,at);
}

export function handleService(sql,action,data,actor) {
  if (!action.startsWith('service.')) return undefined;
  if (!canUseService(actor)) fail('Customer service access is required.',403);
  const at=new Date().toISOString();
  if (action==='service.create') {
    const item=fields(sql,{...data,status:'open',occurredAt:data.occurredAt ?? at});
    const note=clean(data.note,'call notes',4000,{multiline:true});
    const id=crypto.randomUUID(), caseNumber=nextCaseNumber(sql);
    sql.exec(`INSERT INTO service_tickets(id,subject,channel,direction,occurredAt,caller,contact,orderId,carrier,
      tracking,followUp,status,createdBy,createdAt,updatedBy,updatedAt,caseNumber) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,item.subject,item.channel,item.direction,item.occurredAt,item.caller,item.contact,item.orderId,item.carrier,
      item.tracking,item.followUp,item.status,actor.name,at,actor.name,at,caseNumber);
    if (note) addNote(sql,id,note,actor,at);
    return {id,caseNumber};
  }

  const id=clean(data.id,'service record',100,{required:true});
  const ticket=sql.exec('SELECT * FROM service_tickets WHERE id=?',id).toArray()[0];
  if (!ticket) fail('Service record not found.',404);
  switch (action) {
    case 'service.update': {
      const item=fields(sql,{...ticket,...data});
      if (ticket.caseId && item.orderId!==ticket.orderId) fail('The shipping exception is linked to the original order.',409);
      sql.exec(`UPDATE service_tickets SET subject=?,channel=?,direction=?,occurredAt=?,caller=?,contact=?,orderId=?,
        carrier=?,tracking=?,followUp=?,status=?,updatedBy=?,updatedAt=? WHERE id=?`,
        item.subject,item.channel,item.direction,item.occurredAt,item.caller,item.contact,item.orderId,
        item.carrier,item.tracking,item.followUp,item.status,actor.name,at,id);
      break;
    }
    case 'service.note': {
      const body=clean(data.body,'note',4000,{required:true,multiline:true});
      addNote(sql,id,body,actor,at);
      sql.exec('UPDATE service_tickets SET updatedBy=?,updatedAt=? WHERE id=?',actor.name,at,id);
      break;
    }
    case 'service.escalate': {
      if (ticket.caseId) return {id,caseId:ticket.caseId};
      if (ticket.status==='closed') fail('Reopen the service record before sending it to shipping.',409);
      if (!ticket.orderId) fail('Link a shipping order before opening its exception.',409);
      const prefix='Case '+ticket.caseNumber+': ';
      const summary=typeof data.summary==='string' ? data.summary.replace(/\s+/g,' ') : data.summary;
      const detail=prefix+clean(summary,'summary for shipping',600-prefix.length,{required:true});
      const nextAction=clean(data.nextAction,'next action',320,{multiline:true}).replace(/\s+/g,' ') || 'Review the customer service request and record the outcome.';
      const result=createShippingCase(sql,{
        orderId:ticket.orderId,kind:data.kind ?? 'other',detail,owner:data.owner || 'Shipping lead',
        nextAction,due:data.due || at,blocking:data.blocking ?? false
      },actor);
      // The desk transaction commits the shipping case and private ticket link together.
      sql.exec('UPDATE service_tickets SET caseId=?,updatedBy=?,updatedAt=? WHERE id=?',result.id,actor.name,at,id);
      return {id,caseId:result.id};
    }
    default: fail('Unknown customer service action.');
  }
  return {id};
}
