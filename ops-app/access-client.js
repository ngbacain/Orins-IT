const byId=id=>document.getElementById(id);
const status=byId('message');
const sections=['admin','password','permissions','audit'];
const labels={aset:'Asset Inventory',outlet:'Outlets',tagihan:'Billing Generator',shift:'Shift Generator',
  access:'Access management',activity:'Document activity',organization:'IT Organization',attention:'Needs Attention',departments:'Departments'};
const date=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Jakarta'});
let account,roster,cursor=null,auditVersion=0;
function clearAssetCache(){
  try{
    for(const key of Object.keys(localStorage))if(/^aset_(?:c2_|catalog_v1$|sheets$)/.test(key))localStorage.removeItem(key);
  }catch{}
}
async function api(path,data){
  const response=await fetch(path,data===undefined?{cache:'no-store'}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
  });
  if(!response.ok){
    if(response.status===401&&path!=='/api/login')location.replace('/login');
    const result=await response.json().catch(()=>null);
    throw Error(result?.message|| (response.status===429?'Too many attempts. Try again later.':
      response.status===401?'Incorrect username or password.':
        response.status===403?'You do not have access.':'The request failed. Check the form or try again.'));
  }
  return response.json();
}
function formHandler(id,handler,feedback=status){
  byId(id).onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    feedback.textContent='';
    try{await handler(form,Object.fromEntries(new FormData(form)));}
    catch(error){feedback.textContent=error.message;}
    finally{button.disabled=false;}
  };
}
formHandler('sign-in',async (form,fields)=>{
  status.textContent='Signing in…';
  const result=await api('/api/login',fields);
  const check=await fetch('/api/session',{cache:'no-store'});
  if(!check.ok)throw Error('The browser did not keep your session. Allow cookies and use the configured portal address.');
  clearAssetCache();
  location.replace(result.next==='/access#admin'?result.next:'/');
});
formHandler('change-password',async (form,fields)=>{
  await api('/api/password',fields);form.reset();clearAssetCache();location.replace('/login');
});
byId('log-out').onclick=async()=>{
  try{await api('/api/logout',{});clearAssetCache();location.replace('/login');}
  catch(error){status.textContent=error.message;}
};

const roleForm=byId('role-form'), userForm=byId('user-form');
const rolePicker=byId('role-picker'), userPicker=byId('user-picker');
function showRole(){
  const role=roster.roles.find(item=>item.id===rolePicker.value);
  roleForm.elements.name.value=role?.name||'';
  byId('role-grants').replaceChildren(...roster.modules.map(module=>{
    const label=document.createElement('label');label.className='permission';label.textContent=module.name;
    const select=document.createElement('select');select.name=module.id;
    select.add(new Option('No access',''));select.add(new Option('View','view'));
    if(!module.viewOnly)select.add(new Option('Edit','edit'));
    select.value=role?.permissions[module.id]||'';label.append(select);return label;
  }));
}
function showUser(){
  const user=roster.users.find(item=>String(item.id)===userPicker.value);
  userForm.elements.username.value=user?.username||'';
  userForm.elements.username.readOnly=!!user;
  userForm.elements.name.value=user?.name||'';
  userForm.elements.role.value=user?.role||'';
  userForm.elements.active.checked=user?!!user.active:true;
  userForm.elements.password.value='';
  userForm.elements.password.required=!user;
}
async function loadRoster(){
  roster=await api('/api/access');
  rolePicker.replaceChildren(new Option('New role',''),...roster.roles.filter(role=>role.id!=='admin').map(role=>new Option(role.name,role.id)));
  userPicker.replaceChildren(new Option('New account',''),...roster.users.map(user=>new Option(user.username,user.id)));
  userForm.elements.role.replaceChildren(new Option('Select role',''),...roster.roles.map(role=>new Option(role.name,role.id)));
  showRole();showUser();
}
rolePicker.onchange=showRole;userPicker.onchange=showUser;
formHandler('role-form',async (form,fields)=>{
  const permissions=Object.fromEntries(roster.modules.filter(module=>fields[module.id]).map(module=>[module.id,fields[module.id]]));
  await api('/api/access/role',{id:rolePicker.value||undefined,name:fields.name,permissions});
  status.textContent='Role saved.';await loadRoster();
});
formHandler('user-form',async (form,fields)=>{
  await api('/api/access/user',{...fields,id:userPicker.value?Number(userPicker.value):undefined,active:form.elements.active.checked});
  form.elements.password.value='';
  status.textContent='Account saved.';await loadRoster();
});
const departmentPicker=byId('department-picker'),departmentUser=byId('department-user'),departmentTarget=byId('department-target');
const departmentForm=byId('department-form'),departmentStatus=byId('department-status'),departmentDelete=byId('department-delete');
let departmentData={departments:[],sourceDepartments:[],users:[]};
function showDepartment(){
  const department=departmentData.departments.find(item=>String(item.id)===departmentPicker.value);
  departmentForm.elements.name.value=department?.name||'';
  departmentDelete.hidden=!department;
}
function showAssignment(){
  const user=departmentData.users.find(item=>item.id===departmentUser.value);
  const choices=departmentData.departments.filter(item=>user?.onAsset||item.id===user?.departmentId);
  const inherited=new Option(user?.onAsset?'Use Asset Inventory':'Unassigned','');
  departmentTarget.replaceChildren(inherited,...choices.map(item=>new Option(item.name,item.id)));
  if(user?.onAsset&&departmentData.sourceDepartments.length){
    const source=document.createElement('optgroup');
    source.label='Asset Inventory departments';
    for(const name of departmentData.sourceDepartments)source.append(new Option(name,'asset:'+name));
    departmentTarget.append(source);
  }
  departmentTarget.value=user?.departmentId??'';
}
async function loadDepartments(){
  departmentData=await api('/api/departments');
  const {departments,users}=departmentData;
  const selection=departmentPicker.value,selectedUser=departmentUser.value;
  departmentPicker.replaceChildren(new Option('New department',''),...departments.map(item=>new Option(item.name,item.id)));
  departmentPicker.value=departments.some(item=>String(item.id)===selection)?selection:'';
  const userLabel=user=>user.onAsset?user.name:user.name+' (no current asset)';
  departmentUser.replaceChildren(new Option('Select asset user',''),...users.map(user=>new Option(userLabel(user),user.id)));
  departmentUser.value=users.some(item=>item.id===selectedUser)?selectedUser:'';
  showDepartment();showAssignment();
  const names=new Map(departments.map(item=>[item.id,item.name]));
  const rows=byId('department-rows');
  rows.replaceChildren();
  if(!users.length){
    const cell=rows.insertRow().insertCell();
    cell.colSpan=3;cell.textContent='No users found in Asset Inventory.';
  }
  for(const user of users){
    const row=rows.insertRow(),button=document.createElement('button');
    button.type='button';button.textContent=userLabel(user);
    button.onclick=()=>{departmentUser.value=user.id;window.orinsMaterial?.sync(departmentUser);showAssignment();departmentTarget.focus();};
    row.insertCell().append(button);
    row.insertCell().textContent=user.assetDepartments.join(', ')||'Unassigned';
    row.insertCell().textContent=names.get(user.departmentId)||(user.assetDepartments.length?'Uses Asset Inventory':'Unassigned');
  }
}
departmentPicker.onchange=showDepartment;
departmentUser.onchange=showAssignment;
formHandler('department-form',async (form,fields)=>{
  await api('/api/departments',{action:'save',id:Number(departmentPicker.value)||null,name:fields.name});
  await loadDepartments();
  departmentStatus.textContent='Department saved.';
},departmentStatus);
formHandler('department-assignment',async ()=>{
  const value=departmentTarget.value;
  const assignment={action:'assign',userId:departmentUser.value,departmentId:Number(value)||null};
  if(value.startsWith('asset:'))assignment.sourceDepartment=value.slice('asset:'.length);
  await api('/api/departments',assignment);
  await loadDepartments();
  departmentStatus.textContent='Assignment saved.';
},departmentStatus);
departmentDelete.onclick=async ()=>{
  if(!confirm('Delete this department?'))return;
  departmentDelete.disabled=true;
  try{
    await api('/api/departments',{action:'delete',id:Number(departmentPicker.value)});
    await loadDepartments();
    departmentPicker.focus();
    departmentStatus.textContent='Department deleted.';
  }catch(error){departmentStatus.textContent=error.message;}
  finally{departmentDelete.disabled=false;}
};
function describe(changes){
  return Object.entries(changes).map(([field,value])=>{
    if(value?.redacted)return field+' updated (value hidden)';
    if(value&&typeof value==='object'&&Object.hasOwn(value,'before')&&Object.hasOwn(value,'after')){
      return field+' · '+(value.before??'—')+' → '+(value.after??'—');
    }
    return field+' · '+(typeof value==='object'?JSON.stringify(value):value);
  }).join('\n');
}
function restoreControl(entry,cell){
  if(entry.module!=='aset'||entry.action!=='delete')return;
  const restore=document.createElement('div');
  restore.className='audit-restore';
  cell.append(restore);
  if(entry.restore!=='available'){
    restore.textContent=entry.restore==='restored'?'Restored':'No saved copy';
    return;
  }
  const button=document.createElement('button'),feedback=document.createElement('span');
  button.type='button';button.textContent='Restore';button.setAttribute('aria-label','Restore '+entry.record);
  feedback.setAttribute('role','status');
  restore.append(button,feedback);
  button.onclick=async()=>{
    const hadFocus=document.activeElement===button;
    button.disabled=true;feedback.textContent='Restoring…';
    try{
      const result=await api('/api/audit/restore-asset',{auditId:entry.id});
      const link=document.createElement('a');
      link.href='/modul/aset/?'+new URLSearchParams({source:'1',gid:result.gid,row:String(result.row)});
      link.textContent='Open restored asset';
      feedback.textContent='Restored. ';
      button.replaceWith(link);
      link.before(feedback);
      if(hadFocus&&restore.isConnected&&(document.activeElement===document.body||restore.contains(document.activeElement))) {
        link.focus({preventScroll:true});
      }
    }catch(error){feedback.textContent=error.message;button.disabled=false;}
  };
}
async function loadAudit(reset){
  const version=++auditVersion;
  const query=new URLSearchParams();
  if(!reset&&cursor)query.set('before',String(cursor));
  if(byId('audit-module').value)query.set('module',byId('audit-module').value);
  const data=await api('/api/audit?'+query);
  if(version!==auditVersion)return;
  cursor=data.next;
  byId('audit-more').hidden=!cursor;
  const rows=byId('audit-rows');
  if(reset)rows.replaceChildren();
  for(const entry of data.entries){
    const row=rows.insertRow();
    for(const [i,value] of [date.format(new Date(entry.at)),entry.actor,labels[entry.module]||entry.module,entry.action,entry.record,describe(entry.changes)].entries()){
      const cell=row.insertCell();cell.textContent=value;if(i===5)cell.style.whiteSpace='pre-wrap';
      if(i===4)restoreControl(entry,cell);
    }
  }
  if(reset&&!data.entries.length){const cell=rows.insertRow().insertCell();cell.colSpan=6;cell.textContent='No changes recorded.';}
}
byId('audit-module').onchange=()=>void loadAudit(true).catch(error=>{status.textContent=error.message});
byId('audit-more').onclick=()=>void loadAudit(false).catch(error=>{status.textContent=error.message});
async function route(){
  const page=location.hash.slice(1)||(account.admin?'admin':'password');
  const destination=account.admin&&sections.includes(page)?page:'password';
  for(const link of byId('account-nav').querySelectorAll('a')){
    if(link.hash==='#'+destination)link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  sections.forEach(section=>{byId(section).hidden=section!==destination;});
  if(destination==='permissions')await loadRoster();
  if(destination==='admin'){
    const [{users,roles}]=await Promise.all([
      api('/api/access'),
      loadDepartments().catch(error=>{departmentStatus.textContent=error.message}),
    ]);
    const active=users.filter(item=>item.active).length;
    const stats=[['Active accounts',active],['Inactive accounts',users.length-active],['Roles',roles.length]];
    byId('admin-stats').replaceChildren(...stats.map(([label,count])=>{
      const card=document.createElement('div'),value=document.createElement('strong');
      card.className='panel';
      value.textContent=count;
      card.append(label,value);
      return card;
    }));
  }
  if(destination==='audit')await loadAudit(true);
}
if(location.pathname==='/login'||location.pathname==='/api/login'){
  clearAssetCache();
  byId('login-section').hidden=false;
  byId('sign-in').before(status);
  const art=document.querySelector('.orbits');
  const interactive=matchMedia('(prefers-reduced-motion:no-preference) and (pointer:fine)');
  document.addEventListener('pointermove',event=>{
    if(!interactive.matches)return;
    art.style.setProperty('--x', (event.clientX/innerWidth-.5)*48+'px');
    art.style.setProperty('--y', (event.clientY/innerHeight-.5)*48+'px');
  },{passive:true});
}else{
  api('/api/session').then(({user})=>{
    account=user;
    if(user.canViewBoard)byId('portal-home-link').textContent='Summary Board';
    byId('account-nav').hidden=false;byId('admin-link').hidden=!user.admin;byId('audit-link').hidden=!user.admin;
    byId('admin-home-link').hidden=!user.admin;
    for(const [id,name] of Object.entries(labels))byId('audit-module').add(new Option(name,id));
    addEventListener('hashchange',()=>void route().catch(error=>{status.textContent=error.message}));
    return route();
  }).catch(error=>{status.textContent=error.message});
}
