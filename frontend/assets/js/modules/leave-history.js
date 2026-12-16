export function initLeaveHistory(app) {
  const form=document.querySelector('#leaveTransactionForm');
  const admin=()=>app.state.user?.role==='admin';
  const employeeFilter=document.querySelector('#historyEmployeeFilter');
  const typeFilter=document.querySelector('#historyTypeFilter');
  const yearFilter=document.querySelector('#historyYearFilter');
  const fromFilter=document.querySelector('#historyFrom');
  const toFilter=document.querySelector('#historyTo');
  const sortFilter=document.querySelector('#historySort');
  const employeeField=document.querySelector('#transactionEmployeeField');
  const employeeInput=document.querySelector('#transactionEmployee');
  const typeInput=document.querySelector('#transactionType');
  const saveButton=document.querySelector('#saveTransactionButton');
  const idInput=form.elements.transactionId;
  let data={types:[],employees:[],transactions:[],legacyRecords:[],legacyUsage:[]}, saving=false;
  const currentYear=()=>new Date().getFullYear();
  const labelDays=days=>`${app.hrs(days)} ${app.dayWord(days)}`;
  const fill=(select,label,rows,key='id',name='name')=>{
    const previous=select.value;
    select.innerHTML=`<option value="">${app.esc(label)}</option>`+rows.map(row=>`<option value="${app.esc(row[key])}">${app.esc(row[name])}</option>`).join('');
    if(rows.some(row=>String(row[key])===previous))select.value=previous;
  };
  function syncAdminControls() {
    employeeField.hidden=!admin();
    document.querySelector('#historyEmployeeFilterField').hidden=!admin();
    document.querySelector('#historySortField').hidden=!admin();
    const isAdmin=admin();
    document.querySelector('.history-filterbar').hidden=!isAdmin;
    document.querySelector('.history-filterbar').classList.toggle('admin-filter',isAdmin);
    document.querySelector('#leaveHistorySubtitle').textContent=isAdmin
      ?'Record leave, review staff transactions, and manage approvals in one place.'
      :'Submit your leave request and review its status.';
    document.querySelector('#leaveRequestTitle').textContent=isAdmin?'Record leave':'Submit a leave request';
    document.querySelector('#leaveRequestDescription').textContent=isAdmin
      ?'Record an approved leave transaction or submit a request for review.'
      :'Enter the leave type and dates you are requesting.';
    document.querySelector('#leaveTransactionTitle').textContent=isAdmin?'Leave transaction history':'My leave history';
    document.querySelector('#leaveTransactionDescription').textContent=isAdmin
      ?'Approved transactions reduce balances. Scheduled leave is reserved until recorded as actual.'
      :'Review your submitted requests and recorded leave.';
    employeeInput.required=admin();
    document.querySelector('#transactionStatusField').hidden=!admin();
    document.querySelector('#transactionActionHead').hidden=false;
  }
  function fillTypes() {
    const active=data.types.filter(type=>type.active);
    fill(typeFilter,'All leave types',active);
    typeFilter.insertAdjacentHTML('beforeend','<option value="legacy-ctods">CTO / DSO</option>');
    fill(typeInput,'Choose leave type',active);
  }
  function renderTransactions() {
    const isAdmin=admin(),year=Number(yearFilter.value)||currentYear();
    const employeeId=isAdmin?employeeFilter.value:app.state.user?.id;
    const typeId=typeFilter.value,from=fromFilter.value,to=toFilter.value,sort=sortFilter.value;
    const legacy=data.legacyUsage.map(use=>{
      const record=data.legacyRecords.find(row=>row.id===use.recordId);if(!record)return null;
      return {id:`legacy-${use.id}`,legacy:true,year:Number(String(use.date).slice(0,4)),employeeId:record.ownerId,employeeName:record.employee,leaveTypeId:'legacy-ctods',leaveTypeName:'CTO / DSO',leaveTypeCode:record.ref,startDate:use.date,endDate:use.dateEnd||use.date,days:Number(use.DSOs),periodType:'actual',status:'approved',reason:use.reason||'',created:Number(use.created)};
    }).filter(Boolean);
    let rows=[...data.transactions,...legacy].filter(tx=>tx.year===year&&(!employeeId||tx.employeeId===employeeId)&&(!typeId||tx.leaveTypeId===typeId)&&(!from||tx.startDate>=from)&&(!to||tx.endDate<=to));
    if(sort==='oldest')rows.sort((a,b)=>a.created-b.created);
    else if(sort==='employee')rows.sort((a,b)=>a.employeeName.localeCompare(b.employeeName,undefined,{sensitivity:'base'})||b.created-a.created);
    else if(sort==='type')rows.sort((a,b)=>a.leaveTypeName.localeCompare(b.leaveTypeName)||b.created-a.created);
    else rows.sort((a,b)=>b.created-a.created);
    document.querySelector('#leaveTransactionCount').textContent=`${rows.length} transactions · ${rows.filter(row=>row.status==='pending').length} pending`;
    document.querySelector('#leaveTransactionsRows').innerHTML=rows.length?rows.map(tx=>{
      let actions='';
      if(isAdmin&&!tx.legacy) {
        const canDecide=tx.status==='pending';
        actions=`<button class="action" onclick="editLeaveTransaction('${tx.id}')">Edit</button>${canDecide?`<button class="action" onclick="changeLeaveStatus('${tx.id}','approved')">Approve</button><button class="action reject" onclick="changeLeaveStatus('${tx.id}','rejected')">Reject</button>`:tx.status==='approved'?`<button class="action reject" onclick="changeLeaveStatus('${tx.id}','cancelled')">Cancel</button>`:''}`;
      } else if(!tx.legacy&&tx.status==='pending') actions=`<button class="action" onclick="editLeaveTransaction('${tx.id}')">Edit request</button>`;
      const actionCell=`<td><div class="leave-row-actions">${actions||'—'}</div></td>`;
      return `<tr><td><b>${app.esc(tx.employeeName)}</b></td><td>${app.esc(tx.leaveTypeName)}${tx.legacy?`<small>${app.esc(tx.leaveTypeCode)}</small>`:` (${app.esc(tx.leaveTypeCode)})`}</td><td>${app.fmt(tx.startDate)}${tx.endDate!==tx.startDate?` – ${app.fmt(tx.endDate)}`:''}</td><td>${labelDays(tx.days)}</td><td>${tx.periodType==='scheduled'?'Scheduled':'Actual'}</td><td><span class="leave-status-${tx.status}">${app.esc(tx.status)}</span>${tx.overrideBalance?'<small>Admin override</small>':''}</td><td>${app.esc(tx.reason||'—')}</td>${actionCell}</tr>`;
    }).join(''):app.empty(8,'No leave transactions match these filters.');
  }
  async function renderHistory() {
    const year=Number(yearFilter.value)||currentYear();if(!yearFilter.value)yearFilter.value=year;
    try {
      const [result,legacyRecords,legacyUsage]=await Promise.all([app.api(`/api/leave?year=${encodeURIComponent(year)}`),app.all('records'),app.all('usage')]);
      data={...result,legacyRecords,legacyUsage};
      fill(employeeFilter,'All employees',data.employees||[]);
      fill(employeeInput,'Choose employee',data.employees||[]);
      fillTypes();syncAdminControls();
      if(admin())form.elements.status.value=form.elements.status.value||'approved';
      saveButton.textContent=idInput.value?(admin()?'Save changes':'Update request'):(admin()?'Record leave':'Submit leave request');
      renderTransactions();
    } catch(error) { app.toast(error.message); }
  }
  function resetForm() {
    form.reset();idInput.value='';
    form.elements.startDate.value=app.localDateString();
    form.elements.endDate.value=form.elements.startDate.value;
    if(admin())form.elements.status.value='approved';
    form.elements.overrideBalance.checked=false;
    document.querySelector('#wellnessOverrideField').hidden=true;
    saveButton.textContent=admin()?'Record leave':'Submit leave request';
  }
  function refreshTypeSettings() {
    const type=data.types.find(row=>row.id===typeInput.value);
    document.querySelector('#wellnessOverrideField').hidden=!(admin()&&type?.code==='WELLNESS');
  }
  window.editLeaveTransaction=transactionId=>{
    const tx=data.transactions.find(row=>row.id===transactionId);if(!tx)return;
    if(!admin()&&tx.status!=='pending')return;
    idInput.value=tx.id;employeeInput.value=tx.employeeId;typeInput.value=tx.leaveTypeId;
    form.elements.startDate.value=tx.startDate;form.elements.endDate.value=tx.endDate;
    form.elements.days.value=tx.days;form.elements.periodType.value=tx.periodType;
    form.elements.reason.value=tx.reason||'';form.elements.overrideBalance.checked=tx.overrideBalance;
    if(admin())form.elements.status.value=tx.status==='approved'?'approved':'pending';
    saveButton.textContent=admin()?'Save changes':'Update request';refreshTypeSettings();
    form.scrollIntoView({behavior:'smooth',block:'center'});
  };
  window.changeLeaveStatus=async(transactionId,status)=>{
    const tx=data.transactions.find(row=>row.id===transactionId);if(!tx||!admin())return;
    if(status==='rejected'&&!confirm(`Reject ${tx.employeeName}'s ${tx.leaveTypeName} request?`))return;
    const payload={employeeId:tx.employeeId,leaveTypeId:tx.leaveTypeId,startDate:tx.startDate,endDate:tx.endDate,days:tx.days,periodType:tx.periodType,status,reason:tx.reason,overrideBalance:tx.overrideBalance};
    try {await app.api(`/api/leave/transactions/${tx.id}`,{method:'PATCH',body:JSON.stringify(payload)});await app.renderAll();app.toast(`Leave request ${status}.`);}
    catch(error) {
      if(status==='approved'&&tx.leaveTypeCode==='WELLNESS'&&confirm(`${error.message}\n\nUse the authorized Wellness Leave balance override?`)) {
        try {await app.api(`/api/leave/transactions/${tx.id}`,{method:'PATCH',body:JSON.stringify({...payload,overrideBalance:true})});await app.renderAll();app.toast('Wellness Leave approved with administrator override.');}
        catch(overrideError){app.toast(overrideError.message);}
      } else app.toast(error.message);
    }
  };
  for(const control of [employeeFilter,typeFilter,yearFilter,fromFilter,toFilter,sortFilter])control.addEventListener('change',renderHistory);
  typeInput.addEventListener('change',refreshTypeSettings);
  document.querySelector('#resetTransactionButton').addEventListener('click',resetForm);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(saving)return;saving=true;saveButton.disabled=true;saveButton.textContent='Saving…';
    const fields=new FormData(form),txId=idInput.value,payload={employeeId:fields.get('employeeId'),leaveTypeId:fields.get('leaveTypeId'),startDate:fields.get('startDate'),endDate:fields.get('endDate'),days:Number(fields.get('days')),periodType:fields.get('periodType'),reason:fields.get('reason'),status:admin()?fields.get('status'):'pending',overrideBalance:fields.get('overrideBalance')==='on'};
    try {
      await app.api(txId?`/api/leave/transactions/${txId}`:'/api/leave/transactions',{method:txId?'PATCH':'POST',body:JSON.stringify(payload)});
      resetForm();await app.renderAll();app.toast(admin()?'Leave transaction saved.':'Leave request submitted for administrator review.');
    } catch(error){app.toast(error.message);}
    finally{saving=false;saveButton.disabled=false;saveButton.textContent=admin()?'Record leave':'Submit leave request';}
  });
  app.registerRenderer(renderHistory);
}
