const roleLabels = {stakeholder:'Stakeholder (promotion totals only)', office:'Data entry', shipping:'Shipping', host:'Streamer (live sales)', service:'Customer service', trader:'Trader', social:'Social media', admin:'Admin (leadership)'};
const invitationDesks = {
  stakeholder:['Fused Promotions Dashboard','/promotions/login'],
  office:['Fused Data Entry Dashboard','/shipping/login'],
  shipping:['Fused Shipping Dashboard','/shipping/login'],
  host:['Fused Streamer Dashboard','/streamers/login'],
  service:['Fused Customer Service Dashboard','/customer-service/login'],
  trader:['Fused Trader Dashboard','/traders/login'],
  social:['Fused Social Media Dashboard','/social/login'],
  admin:['Fused Shipping Dashboard','/shipping/login']
};
function makeKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function linkFor(role,key) {
  const url = new URL(invitationDesks[role][1],location.origin);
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
        el('p',{},'Send this link to '+name+' privately, for example by text message. It opens the '+invitationDesks[role][0]+' as '+roleLabels[role]+'.'),
        el('div',{class:'link-box'},input,copy),
        role==='admin'?el('p',{class:'callout'},'This leadership link opens every dashboard, including customer service records, the social inbox and video review.'):null,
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
    confirmStep('Disable '+user.name,
      user.name+' will lose their login, passkeys, personal link and all open sessions. To restore access, add them as a new user.',
      'Disable user',async()=>{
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


  const labels={...roleLabels,production:'Video production',reviewer:'Video review & publishing'};
  const options=Object.fromEntries(Object.entries(labels).filter(([value])=>owner||value!=='admin'));
  const descriptions={
    office:'Imports sales, records payments and manages promotions, service and shipping.',
    shipping:'Checks orders, packs shipments and resolves exceptions.',
    service:'Logs calls and sends issues to shipping.',
    stakeholder:'Only sees promotion totals. No names, contacts or edits.',
    trader:'Records quotes and sales and checks inventory.',
    host:'Reports live sales, tracks giveaways and requests social content.',
    social:'Reviews social requests and downloads photos.',
    reviewer:'Reviews finished videos and can publish them through Buffer.',
    production:'Submits finished videos and accesses the production workflow.',
    admin:'Full operations, publishing and staff management. Only the owner manages admins.'
  };
  function showCode(name,email,code,expires){
    const input=el('input',{type:'text',value:code,readOnly:true,'aria-label':'One-time setup code'});
    const copy=button('Copy instructions',async()=>{
      try{
        await navigator.clipboard.writeText('Open '+location.origin+'/login/ and select “First sign-in or forgot your password?”\nEmail  '+email+'\nOne-time setup code  '+code+'\nUse within 30 minutes. Keep this code private.');
        copy.textContent='Copied';
      }catch{input.focus();input.select();copy.textContent='Select and copy';}
    });
    openDialog('Setup code for '+name,el('div',{class:'stack'},
      el('p',{},'Share these instructions privately with '+name+'. No email was sent. This code is shown once and expires at '+new Date(expires).toLocaleTimeString()+'.'),
      el('p',{class:'callout'},'Open '+location.origin+'/login/ and choose “First sign-in or forgot your password?” Use '+email+' and this code.'),
      input,el('div',{class:'actions'},copy,button('Done',closeDialog,'secondary'))));
  }
  function editUser(user,reset=false){
    const create=!user;
    const name=el('input',{name:'name',maxLength:72,required:true,autocomplete:'off',value:user?.name||''});
    const email=el('input',{name:'email',type:'email',maxLength:254,required:true,autocomplete:'off',value:user?.email||''});
    const role=api.select(options,user?.role||'stakeholder',{name:'role'});
    const choices=el('fieldset',{class:'role-choices'});
    const summary=el('p',{class:'callout compact'});
    const warning=el('p',{class:'muted compact'});
    const submit=el('button',{type:'submit',class:'button'});
    const emailField=api.field('Email',email);
    const needsCode=()=>create||reset||(role.value==='admin'&&user.role!=='admin');
    function refresh(){
      const solo=['admin','stakeholder'].includes(role.value);
      choices.hidden=solo;
      choices.replaceChildren(el('legend',{},'Additional roles (optional)'),...Object.entries(options)
        .filter(([value])=>!solo&&!['admin','stakeholder',role.value].includes(value))
        .map(([value,title])=>el('label',{class:'field'},el('input',{name:'extra',type:'checkbox',value,checked:user?.extra.includes(value)}),title)));
      summary.textContent=descriptions[role.value];
      emailField.hidden=email.disabled=!needsCode();
      submit.textContent=create?'Create user':needsCode()?'Create setup code':'Save changes';
      const retire=user?.hasLink&&role.value!==user.role;
      warning.textContent=create?'You’ll get a one-time setup code to share privately.':
        (needsCode()?'This signs them out and clears the old password, passkeys and previous code. ':'This signs them out on all devices. ')+
        (retire?'Changing the primary role also retires the old link.':user.hasLink?'Their personal link stays active until you retire it.':'');
    }
    role.onchange=refresh;
    refresh();
    const editor=el('form',{class:'stack'},reset?null:api.field('Full name',name),emailField,
      reset?null:[api.field('Primary role',role),summary,choices],warning,el('div',{class:'actions'},submit,button('Cancel',closeDialog,'secondary')));
    editor.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        const data=reset?{id:user.id}:{name:name.value.trim(),role:role.value,extra:new FormData(editor).getAll('extra')};
        if(user)data.id=user.id;
        const code=needsCode()?makeKey():null;
        if(code){data.email=email.value.trim();data.codeHash=await sha256('setup:'+code);}
        const result=await act(create?'access.add':reset?'access.setup':'access.roles',data);
        if(code)showCode(name.value.trim(),data.email,code,result.expires);
        else{closeDialog();notify('Your changes were saved. Ask the team member to sign in again.');}
      }catch(error){fail(error);}finally{submit.disabled=false;}
    };
    openDialog(create?'Add user':reset?'Set up access for '+user.name:'Edit '+user.name,editor);
  }
  function manageUser(user){
    const actions=el('div',{class:'stack'},
      el('p',{},user.email||'This team member uses a personal link.'),
      button(!user.email?'Set up email login':user.ready?'Reset password or change email':'Replace setup code',()=>editUser(user,true)),
      user.email?button('Edit name and roles',()=>editUser(user),'secondary'):null,
      user.hasLink?button('Replace personal link',()=>reissue(user),'secondary'):null,
      user.hasLink&&user.ready?button('Retire personal link',()=>confirmStep('Retire personal link',
        'The link will stop working and all devices will sign out. '+user.name+' can sign in again with their email or passkey.',
        'Retire link',async()=>{await act('access.retire',{id:user.id});closeDialog();notify('Link retired.');}),'secondary'):null,
      button('Disable user',()=>revoke(user),'danger'));
    openDialog(user.name,actions);
  }
  const staff=state.staff||[],active=staff.filter(u=>!u.revoked),disabled=staff.filter(u=>u.revoked);
  const status=u=>u.ready?'Active':!u.email?'Link only':u.expires>Date.now()?'Setup pending':'Code expired';
  const rows=active.map(user=>[
    el('div',{},el('strong',{},user.name),el('small',{},user.email||'No email login')),
    [user.role,...user.extra].map(value=>labels[value]).join(' · '),
    el('div',{},api.badge(status(user)),user.hasLink&&user.email?el('small',{},'Link also active'):null,
      user.passkeys?el('small',{},'Passkeys · '+user.passkeys):null),
    user.lastLogin?el('div',{},new Date(user.lastLogin).toLocaleString(),el('small',{},user.signIns+' sign-ins')):'Never',
    user.role==='admin'&&!owner?el('small',{},'Owner only'):button('Manage',()=>manageUser(user),'secondary')
  ]);
  container.append(
    el('section',{class:'panel stack'},
      el('div',{class:'panel-head'},el('h2',{},'Team members · '+active.length),el('div',{class:'actions'},button('Refresh',()=>api.load().catch(fail),'secondary'),button('Add user',()=>editUser()))),
      el('p',{class:'muted compact'},'Everyone signs in at ',el('a',{href:'/login/'},location.host+'/login/'),'. Choose Manage to give someone with a personal link an email login.'),
      active.length?api.table(['Team member','Roles','Access','Last sign-in','Actions'],rows):api.empty('No team members yet','Add a user and share their one-time setup code privately.'),
      disabled.length?el('details',{},el('summary',{},'Disabled users ('+disabled.length+')'),
        el('ul',{class:'scroll-list compact'},disabled.map(u=>el('li',{},u.name+' · '+labels[u.role])))):null),
    el('section',{class:'panel stack'},
      el('h2',{},'Recent sign-ins and role switches'),
      el('ul',{class:'scroll-list compact'},state.signIns.map(item=>el('li',{},
        [new Date(item.at).toLocaleString(),item.name,labels[item.role],item.method].filter(Boolean).join(' · '))))),
    el('section',{class:'panel stack'},el('details',{},el('summary',{},'Account activity'),
        el('ul',{class:'scroll-list compact'},state.activity.filter(a=>a.action.startsWith('access.')).map(a=>{
          const who=staff.find(u=>u.id===a.subject)?.name;
          return el('li',{},[new Date(a.at).toLocaleString(),a.actor,a.action.slice(7),who||a.note].filter(Boolean).join(' · '));
        }))),
      el('details',{},el('summary',{},'About roles and permissions'),
      el('ul',{class:'compact'},Object.entries(descriptions).map(([key,description])=>el('li',{},el('strong',{},labels[key]+' · '),description)))),
      el('details',{},el('summary',{},'Create a personal link for the transition'),
        el('p',{class:'muted compact'},'For regular use, choose Add user above. Anyone who has a personal link can open that dashboard. Shared video and highlight links are separate from these accounts.'),form)));
}
