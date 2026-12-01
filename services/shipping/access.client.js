const roleLabels = {office:'Back office', shipping:'Shipping', host:'Live sales', service:'Customer service', trader:'Trader'};
function makeKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function renderAccess(container, state, api) {
  const {el, act, fail} = api;
  const name = el('input', {required:true, maxLength:72, name:'name', autocomplete:'off'});
  const role = el('select',{name:'role'}, ...Object.entries(roleLabels).map(([value,title])=>el('option',{value},title)));
  const submit = el('button',{type:'submit',class:'button'},'Create invitation');
  const form = el('form',{class:'form-grid'},el('label',{class:'field'},'Staff name',name),el('label',{class:'field'},'Desk role',role),submit);
  form.addEventListener('submit', async event=>{
    event.preventDefault(); submit.disabled = true;
    try {
      const invitedRole = role.value;
      const key = makeKey();
      const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
      const digest = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      await act('access.create',{name:name.value.trim(),role:invitedRole,digest});
      const dialog=el('dialog',{},el('h2',{},'Private staff invitation'),el('p',{},'Copy this link and give it directly to the staff member.'));
      const url=new URL(invitedRole==='service'?'/customer-service/login':'/shipping/login',location.origin);url.hash=key;
      const input=el('input',{type:'text',readOnly:true,'aria-label':'Private invitation link'});input.value=url.href;
      const copy=el('button',{type:'button',class:'button'},'Copy link');
      copy.onclick=async()=>{try {await navigator.clipboard.writeText(url.href);copy.textContent='Copied';} catch {input.select();}};
      const done=el('button',{type:'button',class:'secondary'},'Done'); done.onclick=()=>dialog.close();
      dialog.append(input,copy,done);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();input.select();
    } catch(error) {fail(error);} finally {submit.disabled=false;}
  });
  const list=el('div',{class:'stack'});
  for(const user of state.staff || []) {
    const revoke=el('button',{type:'button',class:'secondary'},'Revoke');
    revoke.onclick=async()=>{if(!confirm('Revoke the invitation and active sessions for '+user.name+'?'))return;revoke.disabled=true;try{await act('access.revoke',{id:user.id});}catch(error){fail(error);revoke.disabled=false;}};
    const line=el('p',{},el('strong',{},user.name),' · '+(roleLabels[user.role] || user.role)+' ');
    line.append(user.revoked ? ' · Revoked' : revoke); list.append(line);
  }
  if (!list.childElementCount) list.append(el('p',{},'No staff invitations issued.'));
  container.append(el('section',{class:'panel stack'},el('h2',{},'Invite a team member'),form),el('section',{class:'panel stack'},el('h2',{},'Staff invitations'),list));
}
