import {scrypt} from '@noble/hashes/scrypt.js';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';

const homes={owner:'shipping',admin:'shipping',office:'shipping',shipping:'shipping',host:'streamers',service:'customer-service',
  trader:'traders',social:'social',stakeholder:'promotions',production:'coin-review',reviewer:'coin-review'};
const allowedRoles=Object.keys(homes).filter(role=>role!=='owner');
const singleRole=['admin','stakeholder'];
const encoder=new TextEncoder();
const hashText=value=>bytesToHex(sha256(encoder.encode(value)));
const emailOf=value=>typeof value==='string'?value.trim().toLowerCase():'';
const now=()=>new Date().toISOString();
const keyPattern=/^[A-Za-z0-9_-]{43}$/;
const digestPattern=/^[a-f0-9]{64}$/;
const destination=role=>'/'+homes[role]+'/';
function fail(status,message){throw Object.assign(new Error(message),{status});}
function deny(){fail(401,'Sign-in failed. Check your details or ask for a new setup code.');}
function emailAddress(value){
  const email=emailOf(value);
  if(email.length>254||!/^[a-z0-9.!#$%&'*+/=?^_{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email))fail(400,'Enter a valid email address.');
  return email;
}
function uniqueEmail(desk,email,id){
  if(desk.one('SELECT staffId FROM staff_accounts WHERE email=? AND staffId<>?',email,id))fail(409,'That email already has an account.');
}
function audit(desk,actor,action,note){
  desk.sql.exec('INSERT INTO activity(at,actor,action,subject,note) VALUES(?,?,?,?,?)',now(),actor.name,'access.'+action,actor.id,note);
}
export function initAccounts(sql){
  const schema=[
    'CREATE TABLE IF NOT EXISTS staff_accounts(staffId TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,salt TEXT,passwordHash TEXT,codeHash TEXT UNIQUE,expires INTEGER,ownerBinding TEXT)',
    'CREATE TABLE IF NOT EXISTS staff_roles(staffId TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(staffId,role))',
    'CREATE TABLE IF NOT EXISTS named_sessions(hash TEXT PRIMARY KEY,role TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS staff_passkeys(id TEXT PRIMARY KEY,staffId TEXT NOT NULL,publicKey TEXT NOT NULL,counter INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS staff_challenges(challenge TEXT PRIMARY KEY,session TEXT NOT NULL,expires INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS login_limits(bucket TEXT PRIMARY KEY,expires INTEGER NOT NULL,hits INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS access_history(id INTEGER PRIMARY KEY,at TEXT NOT NULL,staffId TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,method TEXT NOT NULL)'
  ];
  for(const query of schema)sql.exec(query);
}
export function accessList(desk){
  const staff=desk.sql.exec('SELECT s.id,s.name,s.role,s.revoked,l.lastLogin,l.desk,l.signIns,a.email,a.expires,'+
    ' (a.passwordHash IS NOT NULL) AS ready,(length(s.digest)=64) AS hasLink,'+
    ' (SELECT count(*) FROM staff_passkeys p WHERE p.staffId=s.id) AS passkeys FROM staff s '+
    'LEFT JOIN staff_logins l ON l.staffId=s.id LEFT JOIN staff_accounts a ON a.staffId=s.id ORDER BY s.revoked,s.name').toArray();
  const grants=desk.sql.exec('SELECT staffId,role FROM staff_roles').toArray();
  for(const user of staff)user.extra=grants.filter(g=>g.staffId===user.id).map(g=>g.role);
  return {staff,signIns:desk.sql.exec('SELECT at,name,role,method FROM access_history ORDER BY id DESC LIMIT 40').toArray()};
}
export function recorded(desk,actor,method){
  desk.sql.exec('INSERT INTO access_history(at,staffId,name,role,method) VALUES(?,?,?,?,?)',now(),actor.id,actor.name,actor.role,method);
  desk.sql.exec('DELETE FROM access_history WHERE id<=(SELECT max(id)-1000 FROM access_history)');
}
function grants(desk,actor){
  return [actor.role,...desk.sql.exec('SELECT role FROM staff_roles WHERE staffId=?',actor.id).toArray().map(r=>r.role)];
}
export function activeActor(desk,actor,hash){
  const session=desk.one('SELECT role FROM named_sessions WHERE hash=?',hash);
  if(!session||session.role===actor.role)return actor;
  return grants(desk,actor).includes(session.role)?{...actor,role:session.role}:null;
}
function revokeSessions(desk,id){
  desk.sql.exec('DELETE FROM named_sessions WHERE hash IN (SELECT hash FROM sessions WHERE staffId=?)',id);
  desk.sql.exec('DELETE FROM sessions WHERE staffId=?',id);
}
function assign(desk,id,role,extra=[]){
  if(!allowedRoles.includes(role)||!Array.isArray(extra)||extra.length>allowedRoles.length||
    new Set([role,...extra]).size!==extra.length+1||extra.some(r=>!allowedRoles.includes(r)||singleRole.includes(r)||singleRole.includes(role)))
    fail(400,'Choose valid roles. Admin and Stakeholder each stand alone.');
  desk.sql.exec('DELETE FROM staff_roles WHERE staffId=?',id);
  for(const other of extra)desk.sql.exec('INSERT INTO staff_roles VALUES(?,?)',id,other);
}
function setupCode(desk,id,data){
  const email=emailAddress(data.email);
  uniqueEmail(desk,email,id);
  if(typeof data.codeHash!=='string'||!digestPattern.test(data.codeHash)||desk.one('SELECT staffId FROM staff_accounts WHERE codeHash=?',data.codeHash))
    fail(400,'Generate a new setup code.');
  const expires=Date.now()+30*60000;
  revokeSessions(desk,id);
  desk.sql.exec('DELETE FROM staff_passkeys WHERE staffId=?',id);
  desk.sql.exec('INSERT OR REPLACE INTO staff_accounts(staffId,email,codeHash,expires) VALUES(?,?,?,?)',id,email,data.codeHash,expires);
  return {id,expires};
}
// All management actions run inside the desk revision and idempotency transaction.
export function manage(desk,action,data,actor){
  const create=action==='access.add';
  if(!create&&!['access.setup','access.roles','access.retire'].includes(action))return;
  const id=create?crypto.randomUUID():data.id;
  const target=!create&&typeof id==='string'&&desk.one('SELECT * FROM staff WHERE id=? AND revoked=0',id);
  if(!create&&!target)fail(404,'Active staff member not found.');
  if(actor.role!=='owner'&&(target?.role==='admin'||data.role==='admin'))fail(403,'Only the owner can manage Admin access.');
  if(action==='access.setup')return setupCode(desk,id,data);
  if(action==='access.retire'){
    desk.sql.exec('UPDATE staff SET digest=? WHERE id=?','account:'+crypto.randomUUID(),id);
    revokeSessions(desk,id);
    return {id};
  }
  const name=typeof data.name==='string'?data.name.trim():'';
  if(!name||name.length>72||/[\x00-\x1f]/.test(name)||name.toLowerCase()==='owner')fail(400,'Enter a valid team member name.');
  if(desk.one('SELECT id FROM staff WHERE lower(name)=lower(?) AND revoked=0 AND id<>?',name,id))fail(409,'That name already exists. Use the existing account.');
  assign(desk,id,data.role,data.extra);
  const marker='account:'+crypto.randomUUID();
  if(create){
    desk.sql.exec('INSERT INTO staff(id,name,role,digest) VALUES(?,?,?,?)',id,name,data.role,marker);
    return setupCode(desk,id,data);
  }
  // A link issued for a less privileged job must never gain new permissions.
  const changed=target.role!==data.role;
  desk.sql.exec('UPDATE staff SET name=?,role=?,digest=? WHERE id=?',name,data.role,changed?marker:target.digest,id);
  revokeSessions(desk,id);
  if(changed&&data.role==='admin')return setupCode(desk,id,data);
  if(!desk.one('SELECT staffId FROM staff_accounts WHERE staffId=?',id))fail(400,'Set up email access first.');
  return {id};
}
function limit(desk,key,max){
  const bucket=hashText(key);
  desk.sql.exec('DELETE FROM login_limits WHERE expires<=?',Date.now());
  desk.sql.exec('INSERT INTO login_limits VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1',bucket,Date.now()+600000);
  if(desk.one('SELECT hits FROM login_limits WHERE bucket=?',bucket).hits>max)fail(429,'Too many attempts. Wait ten minutes before trying again.');
}
function password(value){
  if(typeof value!=='string'||value.length>256)fail(400,'Use a password of 15 to 256 characters.');
  return value.normalize('NFC');
}
function derive(value,salt){
  return scrypt(encoder.encode(value),hexToBytes(salt),{N:32768,r:8,p:3,dkLen:32});
}
function newPassword(value,email){
  const next=password(value);
  if([...next].length<15||!next.trim()||next.toLowerCase()===email||/^(.{1,8})\1+$/iu.test(next)||/^(password|qwerty|letmein|1234567890|fuseddistribution|coinsandauctions)[\d!@#$%._-]*$/i.test(next))
    fail(400,'Choose a less predictable password with at least 15 characters. A few unrelated words work well.');
  const salt=bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return [salt,bytesToHex(derive(next,salt))];
}
function authenticate(account,value){
  const actual=derive(password(value),account?.salt||'00'.repeat(16));
  const expected=hexToBytes(account?.passwordHash||'00'.repeat(32));
  let diff=0;
  for(let i=0;i<32;i++)diff|=actual[i]^expected[i];
  if(diff!==0||!account?.passwordHash)deny();
}
function getAccount(desk,id){
  const row=desk.one('SELECT * FROM staff_accounts WHERE staffId=?',id);
  if(id==='owner'&&row?.ownerBinding!==desk.env.SHIPPING_OWNER_HASH)return null;
  return row;
}
function principal(desk,id){
  const credential=id==='owner'?desk.env.SHIPPING_OWNER_HASH:desk.one('SELECT digest FROM staff WHERE id=? AND revoked=0',id)?.digest;
  const actor=desk.identity(credential);
  if(!actor||actor.id!==id)deny();
  return {actor,credential};
}
function info(desk,hash){
  const actor=desk.resolveSession(hash);
  if(!actor)return {actor:null};
  const named=Boolean(desk.one('SELECT hash FROM named_sessions WHERE hash=?',hash));
  const account=getAccount(desk,actor.id);
  const roles=named?grants(desk,principal(desk,actor.id).actor):[actor.role];
  return {actor,roles,named,email:named?account?.email:null,ready:Boolean(account?.passwordHash),
    passkeys:named?desk.one('SELECT count(*) AS n FROM staff_passkeys WHERE staffId=?',actor.id).n:0,
    home:destination(actor.role)};
}

async function passkey(desk,url,op,data,hash,finish){
  const rpID=url.hostname;
  const current=info(desk,hash);
  if(op==='register-options'||op==='register'||op==='remove-keys'){
    if(!current.named)deny();
    if(op!=='register'){
      limit(desk,'confirm:'+current.actor.id,8);
      authenticate(getAccount(desk,current.actor.id),data.password);
    }
    if(op==='remove-keys'){
      desk.sql.exec('DELETE FROM staff_passkeys WHERE staffId=?',current.actor.id);
      desk.sql.exec('DELETE FROM staff_challenges WHERE session=?',hash);
      audit(desk,current.actor,'passkeys','Passkeys removed');
      return finish(current.actor.id,'Password',current.actor.role,true);
    }
  }
  if(op==='register-options'||op==='key-options'){
    const registering=op==='register-options';
    if(registering&&current.passkeys>=6)fail(400,'Remove old passkeys first.');
    const options=registering?await generateRegistrationOptions({
      rpName:'Fused Dashboard',rpID,userID:encoder.encode(current.actor.id),userName:current.email,
      userDisplayName:current.actor.name,attestationType:'none',
      excludeCredentials:desk.sql.exec('SELECT id FROM staff_passkeys WHERE staffId=?',current.actor.id).toArray(),
      authenticatorSelection:{residentKey:'required',userVerification:'required'}
    }):await generateAuthenticationOptions({rpID,userVerification:'required'});
    desk.sql.exec('DELETE FROM staff_challenges WHERE expires<=?',Date.now());
    desk.sql.exec('INSERT INTO staff_challenges VALUES(?,?,?)',options.challenge,registering?hash:'',Date.now()+120000);
    return Response.json(options);
  }
  if(op!=='register'&&op!=='key')fail(404,'Unknown sign-in request.');
  const {challenge,response}=data;
  const session=op==='register'?hash:'';
  if(typeof challenge!=='string'||typeof response?.id!=='string'||!desk.one('DELETE FROM staff_challenges WHERE challenge=? AND session=? AND expires>? RETURNING challenge',challenge,session,Date.now()))deny();
  const checks={response,expectedChallenge:challenge,expectedRPID:rpID,expectedOrigin:url.origin,requireUserVerification:true};
  if(op==='register'){
    let result;
    try{result=await verifyRegistrationResponse(checks);}catch{deny();}
    if(!result.verified||!desk.resolveSession(hash))deny();
    const key=result.registrationInfo.credential;
    if(desk.one('SELECT id FROM staff_passkeys WHERE id=?',key.id))fail(409,'This passkey is already registered.');
    desk.sql.exec('INSERT INTO staff_passkeys VALUES(?,?,?,?)',key.id,current.actor.id,btoa(String.fromCharCode(...key.publicKey)),key.counter);
    audit(desk,current.actor,'passkeys','Passkey added');
    return Response.json({ok:true});
  }
  const key=desk.one('SELECT * FROM staff_passkeys WHERE id=?',response.id);
  if(!key)deny();
  let result;
  try{
    result=await verifyAuthenticationResponse({...checks,credential:{id:key.id,counter:key.counter,publicKey:Uint8Array.from(atob(key.publicKey),c=>c.charCodeAt(0))}});
  }catch{deny();}
  if(!result.verified||!desk.one('UPDATE staff_passkeys SET counter=? WHERE id=? AND counter=? AND publicKey=? RETURNING id',
    result.authenticationInfo.newCounter,key.id,key.counter,key.publicKey))deny();
  return finish(key.staffId,'Passkey');
}

export async function accountRequest(desk,request,url,hash,readJSON,randomKey){
  const op=url.pathname.slice('/login/api/'.length);
  if(op==='session'&&request.method==='GET')return Response.json(info(desk,hash));
  if(request.headers.get('Origin')!==url.origin)fail(403,'Use the Fused sign-in page.');
  if(op==='session'&&request.method==='DELETE')return desk.signOut(hash);
  if(request.method!=='POST')fail(405,'Invalid method.');
  const data=await readJSON(request,op==='register'||op==='key'?32768:4096);
  if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'Invalid form.');
  const ip=request.headers.get('CF-Connecting-IP')||'local';
  if(op!=='switch')limit(desk,'ip:'+ip,80);
  const token=randomKey(),newHash=hashText(token);
  function finish(id,method,role,replaceAll=false){
    const {actor,credential}=principal(desk,id);
    if(!getAccount(desk,id)?.passwordHash)deny();
    if(role){
      if(!grants(desk,actor).includes(role))fail(403,'This role is unavailable.');
      actor.role=role;
    }
    if(replaceAll)revokeSessions(desk,id);
    desk.sql.exec('DELETE FROM sessions WHERE hash=?',hash);
    const headers=desk.issue(actor,credential,token,newHash,homes[actor.role],method);
    return Response.json({home:destination(actor.role),role:actor.role},{headers});
  }
  if(op==='switch'){
    const current=info(desk,hash);
    if(!current.named||!current.roles.includes(data.role))fail(403,'Choose an assigned role.');
    return finish(current.actor.id,'Switch role',data.role);
  }
  if(op==='owner'){
    limit(desk,'owner:'+ip,6);
    if(typeof data.key!=='string'||!keyPattern.test(data.key)||hashText(data.key)!==desk.env.SHIPPING_OWNER_HASH)deny();
    const email=emailAddress(data.email);
    uniqueEmail(desk,email,'owner');
    const [salt,passwordHash]=newPassword(data.password,email);
    return desk.store.transactionSync(()=>{
      desk.sql.exec('DELETE FROM staff_passkeys WHERE staffId=?','owner');
      desk.sql.exec('INSERT OR REPLACE INTO staff_accounts(staffId,email,salt,passwordHash,ownerBinding) VALUES(?,?,?,?,?)',
        'owner',email,salt,passwordHash,desk.env.SHIPPING_OWNER_HASH);
      audit(desk,{id:'owner',name:'Owner'},'owner','Owner password set with private invitation');
      return finish('owner','Owner setup',null,true);
    });
  }
  if(op==='password'||op==='setup'){
    const email=emailAddress(data.email);
    limit(desk,op+':'+email,10);
    const row=desk.one('SELECT staffId FROM staff_accounts WHERE email=?',email);
    const account=row&&getAccount(desk,row.staffId);
    if(op==='password'){
      authenticate(account,data.password);
      desk.sql.exec('DELETE FROM login_limits WHERE bucket=?',hashText('password:'+email));
      return finish(row.staffId,'Password');
    }
    if(!account?.codeHash||account.expires<=Date.now()||typeof data.code!=='string'||!keyPattern.test(data.code)||
      account.codeHash!==hashText('setup:'+data.code))deny();
    const [salt,passwordHash]=newPassword(data.password,email);
    return desk.store.transactionSync(()=>{
      const {actor}=principal(desk,row.staffId);
      desk.sql.exec('UPDATE staff_accounts SET salt=?,passwordHash=?,codeHash=NULL,expires=NULL WHERE staffId=?',salt,passwordHash,row.staffId);
      audit(desk,actor,'activated','Password set');
      return finish(actor.id,'Setup code',null,true);
    });
  }
  if(op==='change'){
    const current=info(desk,hash);
    if(!current.named)deny();
    limit(desk,'confirm:'+current.actor.id,8);
    authenticate(getAccount(desk,current.actor.id),data.current);
    const [salt,passwordHash]=newPassword(data.password,current.email);
    return desk.store.transactionSync(()=>{
      desk.sql.exec('UPDATE staff_accounts SET salt=?,passwordHash=? WHERE staffId=?',salt,passwordHash,current.actor.id);
      audit(desk,current.actor,'password','Password changed');
      return finish(current.actor.id,'Password',current.actor.role,true);
    });
  }
  return passkey(desk,url,op,data,hash,finish);
}
