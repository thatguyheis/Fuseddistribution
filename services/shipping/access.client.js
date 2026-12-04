const roleLabels = {office:'Data entry', shipping:'Shipping', host:'Streamer (live sales)', service:'Customer service', trader:'Trader', social:'Social media', admin:'Admin (leadership)'};
function makeKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function linkFor(role,key) {
  const url = new URL(role==='service' ? '/customer-service/login' : role==='trader' ? '/traders/login' : role==='host' ? '/streamers/login' : role==='social' ? '/social/login' : '/shipping/login', location.origin);
  url.hash = key;
  return url.href;
}
export function renderAccess(container, state, api) {
  const {el, act, fail, notify, openDialog, closeDialog, button} = api;
  const owner=state.actor.role==='owner';

  // Shows a personal link once. The desk stores only its hash, so it cannot be shown again later.
  function showLink(name,role,href,isNew) {
    const input = el('input',{type:'text',readOnly:true,'aria-label':'Personal link for '+name});
    input.value = href;
    const copy = button('Copy link',async()=>{
      try {await navigator.clipboard.writeText(href);copy.textContent='Copied';}
      catch {input.focus();input.select();copy.textContent='Select and copy';}
    });
    openDialog(isNew ? 'Personal link for '+name : 'New link for '+name,
      el('div',{class:'stack'},
        el('p',{},'Send this link to '+name+' privately, for example by text message. It opens the '+(role==='service'?'Fused Customer Service Dashboard':role==='trader'?'Fused Trader Dashboard':role==='host'?'Fused Streamer Dashboard':'Fused Shipping Dashboard')+' as '+roleLabels[role]+'.'),
        el('div',{class:'link-box'},input,copy),
        role==='admin'?el('p',{class:'callout'},'This private link gives access to all four dashboards and their operational records, including the social inbox. Do not post it in a group or shared document.'):null,
        el('p',{class:'callout'},'Ask them to save it in Notes or a password manager. It keeps working until you revoke it or issue a new link. After 30 days without a visit they will need to open it again.'),
        isNew ? null : el('p',{class:'muted compact'},'Their old link and any signed-in devices stopped working just now.'),
        el('div',{class:'actions'},button('Done',closeDialog,'secondary'))));
    input.select();
  }
  function confirmStep(title,text,label,run) {
    const go = button(label,async()=>{
      go.disabled = true;
      try {await run();} catch(error) {fail(error);go.disabled=false;}
    },'danger');
    openDialog(title,el('div',{class:'stack'},el('p',{},text),el('div',{class:'actions'},go,button('Cancel',closeDialog,'secondary'))));
  }
  function reissue(user) {
    confirmStep('New link for '+user.name,
      'This makes a new personal link for '+user.name+'. Their current link stops working and any signed-in phone or computer is signed out.',
      'Make new link',async()=>{
        const key = makeKey();
        await act('access.reissue',{id:user.id,digest:await sha256(key)});
        showLink(user.name,user.role,linkFor(user.role,key),false);
      });
  }
  function revoke(user) {
    confirmStep('Revoke '+user.name,
      user.name+' will be signed out everywhere and their link will stop working. You can invite them again later.',
      'Revoke access',async()=>{
        await act('access.revoke',{id:user.id});
        closeDialog();notify(user.name+' no longer has access.');
      });
  }

  const name = el('input',{required:true, maxLength:72, name:'name', autocomplete:'off'});
  const role = el('select',{name:'role'}, ...Object.entries(roleLabels).filter(([value])=>owner || value!=='admin').map(([value,title])=>el('option',{value},title)));
  const submit = el('button',{type:'submit',class:'button'},'Create personal link');
  const form = el('form',{class:'form-grid'},
    el('label',{class:'field'},'Team member name',name),
    el('label',{class:'field'},'Role',role),
    el('div',{class:'actions wide'},submit));
  form.addEventListener('submit', async event=>{
    event.preventDefault(); submit.disabled = true;
    try {
      const invitedName = name.value.trim(), invitedRole = role.value;
      const create=async()=>{
        const key=makeKey();
        await act('access.create',{name:invitedName,role:invitedRole,digest:await sha256(key)});
        showLink(invitedName,invitedRole,linkFor(invitedRole,key),true);
      };
      if(invitedRole==='admin'){
        confirmStep('Grant Admin access to '+invitedName,
          'An Admin can view and change operational records across Shipping, Customer Service, Trader and Streamer, read the social inbox and manage regular staff access. Only the owner manages Admin links.',
          'Create Admin link',create);
      } else await create();
    } catch(error) {fail(error);} finally {submit.disabled=false;}
  });

  const staff = state.staff || [];
  const active = staff.filter(user=>!user.revoked), revoked = staff.filter(user=>user.revoked);
  const rows = active.map(user=>el('tr',{},
    el('td',{},el('span',{class:'mobile-label','aria-hidden':'true'},'Name'),el('div',{class:'cell-value'},el('strong',{},user.name))),
    el('td',{},el('span',{class:'mobile-label','aria-hidden':'true'},'Role'),el('div',{class:'cell-value'},roleLabels[user.role] || user.role)),
    el('td',{},el('span',{class:'mobile-label'}),el('div',{class:'cell-value actions'},
      user.role==='admin' && !owner ? el('small',{},'Managed by the owner') : [button('New link',()=>reissue(user),'secondary'),button('Revoke',()=>revoke(user),'danger')]))));
  const list = active.length
    ? el('div',{class:'table-wrap desk-records staff-list'},el('table',{},
        el('thead',{},el('tr',{},el('th',{scope:'col'},'Name'),el('th',{scope:'col'},'Role'),el('th',{scope:'col'},'Link'))),
        el('tbody',{},rows)))
    : el('div',{class:'empty'},el('h3',{},'No team links yet'),el('p',{},'Create a personal link for each team member above.'));

  container.append(
    el('section',{class:'panel stack'},
      el('div',{class:'panel-head'},el('h2',{},'Add a team member')),
      el('p',{class:'muted compact'},'Each person gets their own private link. They open it once on each device and save it. Data entry handles settlements and payments, Shipping packs and hands off parcels, Streamers open the Fused Streamer Dashboard (giveaway tracker and spot estimator), Traders open the Fused Trader Dashboard (spot quotes, call list, trader inventory) and can look up lots on shipping, and Customer service opens the service dashboard.'),
      el('p',{class:'muted compact'},owner?'Admins have full access to all four dashboards and can manage regular staff links. Only you can create, replace or revoke Admin links.':'You can manage regular staff links. The owner manages Admin links.'),
      form),
    el('section',{class:'panel stack'},
      el('div',{class:'panel-head'},el('h2',{},'Team links')),
      el('p',{class:'muted compact'},'Lost a link? Use New link. The old one stops working right away.'),
      list,
      revoked.length ? el('details',{},el('summary',{},'Revoked ('+revoked.length+')'),
        el('ul',{class:'scroll-list compact'},revoked.map(user=>el('li',{},user.name+' · '+(roleLabels[user.role] || user.role))))) : null));
}
