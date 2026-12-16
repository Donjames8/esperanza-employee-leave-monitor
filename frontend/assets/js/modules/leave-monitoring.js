export function initLeaveMonitoring(app) {
  const adminPanels = document.querySelector('#leaveAdminPanels');
  const adminOverview = document.querySelector('#leaveAdminOverview');
  const employeeFilterField = document.querySelector('#leaveEmployeeFilterField');
  const leaveFilterBar = document.querySelector('#leaveFilterBar');
  const employeeFilter = document.querySelector('#leaveEmployeeFilter');
  const typeFilter = document.querySelector('#leaveTypeFilter');
  const yearFilter = document.querySelector('#leaveYearFilter');
  const sortFilter = document.querySelector('#leaveSort');
  const allocationForm = document.querySelector('#leaveAllocationForm');
  const allocationEmployee = document.querySelector('#allocationEmployee');
  const allocationType = document.querySelector('#allocationType');
  const allocationYear = document.querySelector('#allocationYear');
  const allocationEntitlement = document.querySelector('#allocationEntitlement');
  const saveAllocationButton = document.querySelector('#saveAllocationButton');
  let data = {types:[],employees:[],allocations:[],transactions:[],audit:[],legacyRecords:[],legacyUsage:[]};
  let allocationSaving = false;

  const currentYear = () => new Date().getFullYear();
  const findType = typeId => data.types.find(type => type.id === typeId);
  const byId = (items, key) => items.find(item => item.id === key);
  const labelDays = days => `${app.hrs(days)} ${app.dayWord(days)}`;
  const fillSelect = (select, firstLabel, rows, valueKey, labelKey, keep=true) => {
    const prior=keep?select.value:'';
    select.innerHTML=`<option value="">${app.esc(firstLabel)}</option>`+rows.map(row=>`<option value="${app.esc(row[valueKey])}">${app.esc(row[labelKey])}</option>`).join('');
    if(prior&&rows.some(row=>String(row[valueKey])===prior))select.value=prior;
  };
  function addTypeOptions() {
    const priorType=typeFilter.value;
    const active=data.types.filter(type=>type.active);
    fillSelect(typeFilter,'All leave types',active,'id','name');
    typeFilter.insertAdjacentHTML('beforeend','<option value="legacy-ctods">CTO / DSO</option>');
    if(priorType==='legacy-ctods')typeFilter.value=priorType;
    fillSelect(allocationType,'Choose leave type',active,'id','name');
  }
  function setEligibilityFields() {
    const type=findType(allocationType.value),required=Boolean(type?.eligibilityRequired);
    document.querySelector('#eligibilitySettings').hidden=!required;
    const forced=type?.code==='FORCED';
    document.querySelectorAll('.forced-settings').forEach(field=>field.hidden=!forced);
    if(type?.code==='WELLNESS') {
      allocationEntitlement.value='5';allocationEntitlement.readOnly=true;
    } else allocationEntitlement.readOnly=false;
  }
  function remainingFor(employeeId,type,year,excludeId='') {
    const allocation=data.allocations.find(row=>row.employeeId===employeeId&&row.leaveTypeId===type.id&&row.year===Number(year));
    const hasEligibility=!type.eligibilityRequired||(allocation?.eligible&&allocation?.eligibilityVerified);
    const entitlement=allocation?.entitlementConfigured&&hasEligibility?Number(allocation.entitlement):0;
    const reserved=data.transactions.filter(tx=>tx.employeeId===employeeId&&tx.leaveTypeId===type.id&&tx.year===Number(year)&&tx.status==='approved'&&tx.id!==excludeId).reduce((sum,tx)=>sum+Number(tx.days),0);
    return {allocation,entitlement,used:data.transactions.filter(tx=>tx.employeeId===employeeId&&tx.leaveTypeId===type.id&&tx.year===Number(year)&&tx.status==='approved'&&tx.periodType==='actual'&&tx.id!==excludeId).reduce((sum,tx)=>sum+Number(tx.days),0),scheduled:data.transactions.filter(tx=>tx.employeeId===employeeId&&tx.leaveTypeId===type.id&&tx.year===Number(year)&&tx.status==='approved'&&tx.periodType==='scheduled'&&tx.id!==excludeId).reduce((sum,tx)=>sum+Number(tx.days),0),remaining:entitlement-reserved};
  }
  function eligibilityLabel(type,allocation,balance) {
    if(type.eligibilityRequired) {
      if(!allocation?.eligible)return '<span class="badge used">Not eligible</span>';
      if(!allocation?.eligibilityVerified)return '<span class="badge used">Unverified</span>';
      return '<span class="badge">Verified</span>';
    }
    if(!allocation?.entitlementConfigured)return '<span class="badge used">Entitlement needed</span>';
    if(type.code==='FORCED') {
      if(allocation.exempt)return `<span class="badge">Exempt</span>${allocation.exemptionReason?`<small>${app.esc(allocation.exemptionReason)}</small>`:''}`;
      const minimum=Number(allocation.mandatoryDays||0),deadline=allocation.deadline;
      if(!minimum)return '<span class="badge used">Minimum not configured</span>';
      if(balance.used>=minimum)return '<span class="badge">Compliant</span>';
      if(deadline&&deadline<app.localDateString())return `<span class="badge used">Overdue · ${labelDays(minimum-balance.used)} remaining</span>`;
      if(deadline&&(new Date(deadline+'T00:00:00')-new Date())<=30*86400000)return `<span class="badge used">Deadline approaching</span><small>${app.fmt(deadline)}</small>`;
      return `<span class="badge used">${labelDays(minimum-balance.used)} required</span>${deadline?`<small>By ${app.fmt(deadline)}</small>`:''}`;
    }
    return '<span class="badge">Configured</span>';
  }
  function balanceRows() {
    const admin=app.state.user?.role==='admin',selectedEmployee=admin?employeeFilter.value:app.state.user.id;
    const selectedType=typeFilter.value,year=Number(yearFilter.value)||currentYear();
    const people=selectedEmployee?data.employees.filter(employee=>employee.id===selectedEmployee):data.employees;
    const types=data.types.filter(type=>type.active||data.allocations.some(row=>row.leaveTypeId===type.id));
    let rows=[];
    for(const employee of people)for(const type of types) {
      if(selectedType&&type.id!==selectedType)continue;
      const balance=remainingFor(employee.id,type,year);
      rows.push({employee,type,...balance});
    }
    const sort=sortFilter.value;
    if(sort==='type')rows.sort((a,b)=>a.type.name.localeCompare(b.type.name)||a.employee.name.localeCompare(b.employee.name));
    else if(sort==='remaining-desc')rows.sort((a,b)=>b.remaining-a.remaining||a.employee.name.localeCompare(b.employee.name));
    else if(sort==='used-desc')rows.sort((a,b)=>b.used-a.used||a.employee.name.localeCompare(b.employee.name));
    else rows.sort((a,b)=>a.employee.name.localeCompare(b.employee.name)||a.type.name.localeCompare(b.type.name));
    return rows;
  }
  function renderBalances() {
    const rows=balanceRows(),admin=app.state.user?.role==='admin',year=Number(yearFilter.value)||currentYear();
    const employeeId=admin?employeeFilter.value:app.state.user.id;
    const includeLegacy=!typeFilter.value||typeFilter.value==='legacy-ctods';
    const legacyRecords=includeLegacy?data.legacyRecords.filter(record=>(!employeeId||record.ownerId===employeeId)&&String(record.date||'').startsWith(String(year))):[];
    const legacyRecordIds=new Set(legacyRecords.map(record=>record.id));
    const legacyAwarded=legacyRecords.reduce((sum,record)=>sum+Number(record.DSOs),0);
    const legacyUsed=data.legacyUsage.filter(use=>legacyRecordIds.has(use.recordId)).reduce((sum,use)=>sum+Number(use.DSOs),0);
    const legacyRemaining=legacyRecords.reduce((sum,record)=>sum+(app.isExpired(record)?0:Math.max(0,Number(record.DSOs)-data.legacyUsage.filter(use=>use.recordId===record.id).reduce((usedDays,use)=>usedDays+Number(use.DSOs),0))),0);
    const entitled=rows.reduce((sum,row)=>sum+row.entitlement,0)+legacyAwarded,used=rows.reduce((sum,row)=>sum+row.used,0)+legacyUsed,remaining=rows.reduce((sum,row)=>sum+Math.max(0,row.remaining),0)+legacyRemaining;
    const pending=data.transactions.filter(tx=>tx.status==='pending'&&tx.year===year&&(!employeeFilter.value||tx.employeeId===employeeFilter.value)&&(!typeFilter.value||tx.leaveTypeId===typeFilter.value)).length;
    document.querySelector('#leaveEntitledTotal').innerHTML=`${app.hrs(entitled)} <span class="unit">${app.dayWord(entitled)}</span>`;
    document.querySelector('#leaveUsedTotal').innerHTML=`${app.hrs(used)} <span class="unit">${app.dayWord(used)}</span>`;
    document.querySelector('#leaveRemainingTotal').innerHTML=`${app.hrs(remaining)} <span class="unit">${app.dayWord(remaining)}</span>`;
    document.querySelector('#leaveEntitledCaption').textContent=typeFilter.value==='legacy-ctods'?'CTO / DSO days awarded':includeLegacy?'Annual leave + CTO / DSO credits':'Configured for the selected view';
    document.querySelector('#leaveUsedCaption').textContent=typeFilter.value==='legacy-ctods'?'Recorded CTO / DSO usage':includeLegacy?'Approved leave + CTO / DSO usage':'Approved actual leave';
    document.querySelector('#leaveRemainingCaption').textContent=typeFilter.value==='legacy-ctods'?'Across matching CTO / DSO records':includeLegacy?'Balances after recorded usage':'Approved and reserved leave deducted';
    document.querySelector('#leavePendingCount').textContent=String(pending);
    document.querySelector('#leaveBalanceCount').textContent=typeFilter.value==='legacy-ctods'?'CTO / DSO credits above':`${rows.length} balances`;
    document.querySelector('#leaveBalanceSummary').textContent=`${year} · ${employeeFilter.value?byId(data.employees,employeeFilter.value)?.name||'Selected employee':'All employees'} · view only`;
    document.querySelector('#allocationActionHead').hidden=!admin;
    document.querySelector('#leaveBalancesRows').innerHTML=rows.length?rows.map(row=>{
      const configured=row.allocation?.entitlementConfigured;
      const amount=configured?labelDays(row.entitlement):'Not configured';
      const usedText=labelDays(row.used),scheduledText=labelDays(row.scheduled);
      const remainingText=row.remaining<0?`Overdrawn ${labelDays(Math.abs(row.remaining))}`:labelDays(row.remaining);
      const typeCode=app.esc(row.type.code);
      const evidence=row.allocation?.supportingFileUrl?`<a class="action" href="${app.esc(row.allocation.supportingFileUrl)}">View evidence</a>`:'';
      const compliance=eligibilityLabel(row.type,row.allocation,row);
      return `<tr><td><b>${app.esc(row.employee.name)}</b></td><td><b>${app.esc(row.type.name)} (${typeCode})</b></td><td>${amount}</td><td>${usedText}</td><td>${scheduledText}</td><td><b class="${row.remaining<0?'leave-status-rejected':''}">${remainingText}</b></td><td class="eligibility-status">${compliance}${evidence}</td>${admin?`<td><button class="action" onclick="editLeaveAllocation('${row.allocation?.id||''}','${row.employee.id}','${row.type.id}')">Configure</button></td>`:''}</tr>`;
    }).join('') : app.empty(admin?8:7,typeFilter.value==='legacy-ctods'?'CTO / DSO balances are listed in the credit table above.':'No personnel or leave types match the selected filters.');
  }
  function renderLegacyRecords() {
    const admin=app.state.user?.role==='admin',year=Number(yearFilter.value)||currentYear(),employeeId=admin?employeeFilter.value:app.state.user.id;
    const rows=data.legacyRecords.filter(record=>(!employeeId||record.ownerId===employeeId)&&String(record.date||'').startsWith(String(year)));
    const body=document.querySelector('#legacyRecordsRows');
    document.querySelector('#legacyRecordCount').textContent=`${rows.length} records`;
    body.innerHTML=rows.length?rows.map(record=>{
      const uses=data.legacyUsage.filter(use=>use.recordId===record.id),used=uses.reduce((sum,use)=>sum+Number(use.DSOs),0),remaining=app.isExpired(record)?0:Math.max(0,Number(record.DSOs)-used);
      const date=record.dateEnd&&record.dateEnd!==record.date?`${app.fmt(record.date)} – ${app.fmt(record.dateEnd)}`:app.fmt(record.date);
      const documentLink=record.file?.url?`<a class="action" href="${app.esc(record.file.url)}">${app.esc(record.file.name||'View document')}</a>`:'—';
      return `<tr><td><b>${app.esc(record.employee)}</b></td><td>${app.esc(record.ref)}</td><td>${date}</td><td>${app.validityCell(record)}</td><td>${labelDays(record.DSOs)}</td><td>${labelDays(used)}</td><td><b>${labelDays(remaining)}</b></td><td>${documentLink}</td></tr>`;
    }).join(''):app.empty(8,'No CTO / DSO credits match the selected employee and year.');
  }
  function exportAnnualSummary() {
    const year=Number(yearFilter.value)||currentYear(),rows=balanceRows();
    const fields=['Year','Employee','Leave type','Annual entitlement days','Days used','Scheduled days','Remaining days','Eligibility / compliance'];
    const quote=value=>`"${String(value??'').replaceAll('"','""')}"`;
    const employeeId=app.state.user?.role==='admin'?employeeFilter.value:app.state.user.id;
    const legacyRows=data.legacyRecords.filter(record=>(!employeeId||record.ownerId===employeeId)&&String(record.date||'').startsWith(String(year))).map(record=>{
      const used=data.legacyUsage.filter(use=>use.recordId===record.id).reduce((sum,use)=>sum+Number(use.DSOs),0);
      return [year,record.employee,'CTO / DSO · '+record.ref,record.DSOs,used,0,app.isExpired(record)?0:Math.max(0,Number(record.DSOs)-used),app.isExpired(record)?'Expired':'Existing CTO / DSO record'];
    });
    const csv=[fields,...rows.map(row=>[year,row.employee.name,row.type.name,row.entitlement,row.used,row.scheduled,row.remaining,row.allocation?.eligible===false?'Not eligible':row.allocation?.eligibilityVerified===false?'Unverified':row.allocation?.exempt?'Exempt':'Configured']),...legacyRows].map(row=>row.map(quote).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([`\ufeff${csv}`],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
    link.href=url;link.download=`employee-leave-summary-${year}.csv`;link.click();URL.revokeObjectURL(url);
  }
  function renderTypes() {
    const body=document.querySelector('#leaveTypesRows');
    body.innerHTML=data.types.length?data.types.map(type=>`<tr><td><b>${app.esc(type.code)}</b></td><td>${app.esc(type.name)}</td><td>${type.eligibilityRequired?'Verified eligibility required':'Per-employee policy'}</td><td><span class="badge ${type.active?'':'used'}">${type.active?'Active':'Inactive'}</span></td><td><div class="leave-row-actions"><button class="action" onclick="editLeaveType('${type.id}')">Edit</button><button class="action" onclick="toggleLeaveType('${type.id}',${!type.active})">${type.active?'Disable':'Enable'}</button></div></td></tr>`).join(''):'<tr><td colspan="5" class="empty">No leave types yet.</td></tr>';
  }
  function renderAudit() {
    const body=document.querySelector('#leaveAuditRows');
    body.innerHTML=data.audit.length?data.audit.map(entry=>{
      const before=entry.before?JSON.stringify(entry.before):'';const after=entry.after?JSON.stringify(entry.after):'';
      const details=after||before||'—';
      return `<tr><td>${new Date(entry.created).toLocaleString()}</td><td>${app.esc(entry.actorName||entry.actorId)}</td><td>${app.esc(entry.entityType)}</td><td>${app.esc(entry.action)}</td><td class="audit-details">${app.esc(details)}</td></tr>`;
    }).join(''):'<tr><td colspan="5" class="empty">No leave changes recorded yet.</td></tr>';
  }
  async function renderLeave() {
    const year=Number(yearFilter.value)||currentYear();
    if(!yearFilter.value)yearFilter.value=year;
    const admin=app.state.user?.role==='admin';
    try {
      const [leaveData,legacyRecords,legacyUsage]=await Promise.all([app.api(`/api/leave?year=${encodeURIComponent(year)}`),app.all('records'),app.all('usage')]);
      data={...leaveData,legacyRecords,legacyUsage};
      const employees=data.employees||[];data.types=data.types||[];data.allocations=data.allocations||[];data.transactions=data.transactions||[];data.audit=data.audit||[];
      employeeFilterField.hidden=!admin;adminPanels.hidden=!admin;
      adminOverview.hidden=!admin;
      document.querySelector('#legacyCreditsPanel').hidden=!admin;
      leaveFilterBar.classList.toggle('admin-filter',admin);
      document.querySelector('#leaveAuditPanel').hidden=!admin;
      fillSelect(employeeFilter,'All employees',employees,'id','name');
      fillSelect(allocationEmployee,'Choose employee',employees,'id','name');
      addTypeOptions();
      if(admin) {
        allocationYear.value=year;
      }
      renderLegacyRecords();renderBalances();renderTypes();renderAudit();
    } catch(error) { app.toast(error.message); }
  }

  function resetAllocation() {
    allocationForm.reset();allocationForm.elements.allocationId.value='';allocationYear.value=Number(yearFilter.value)||currentYear();
    document.querySelector('#supportingDocumentHelp').textContent='A document is required to support verification.';
    setEligibilityFields();
  }
  async function renderAllLeave() { await renderLeave(); }

  window.editLeaveAllocation=(allocationId,employeeId,typeId)=>{
    const row=allocationId?byId(data.allocations,allocationId):null;
    allocationForm.elements.allocationId.value=row?.id||'';allocationEmployee.value=row?.employeeId||employeeId;
    allocationType.value=row?.leaveTypeId||typeId;allocationYear.value=row?.year||Number(yearFilter.value)||currentYear();
    allocationEntitlement.value=row?.entitlement??(findType(typeId)?.code==='WELLNESS'?5:'');
    allocationForm.elements.eligible.checked=row?.eligible??false;allocationForm.elements.eligibilityVerified.checked=row?.eligibilityVerified??false;
    allocationForm.elements.exempt.checked=row?.exempt??false;allocationForm.elements.mandatoryDays.value=row?.mandatoryDays??0;
    allocationForm.elements.deadline.value=row?.deadline||'';allocationForm.elements.exemptionReason.value=row?.exemptionReason||'';
    document.querySelector('#supportingDocumentHelp').innerHTML=row?.supportingFileUrl?`Existing evidence: <a href="${app.esc(row.supportingFileUrl)}">${app.esc(row.supportingFileName)}</a>. Upload a replacement if needed.`:'A document is required to support verification.';
    setEligibilityFields();document.querySelector('#leaveAdminPanels').scrollIntoView({behavior:'smooth',block:'start'});
  };
  window.editLeaveType=typeId=>{
    const type=findType(typeId);if(!type)return;
    if(DEFAULT_BUILTIN_CODES.has(type.code)){app.toast('Built-in leave type names and eligibility rules are protected.');return;}
    const name=prompt('Leave type name:',type.name);if(name===null)return;
    const description=prompt('Policy notes:',type.description||'');if(description===null)return;
    const eligibilityRequired=confirm('Require administrator-verified eligibility for this leave type?');
    app.api(`/api/leave/types/${type.id}`,{method:'PATCH',body:JSON.stringify({name,description,eligibilityRequired,active:type.active})}).then(()=>{app.renderAll();app.toast('Leave type updated.');}).catch(error=>app.toast(error.message));
  };
  window.toggleLeaveType=(typeId,active)=>{
    const type=findType(typeId);if(!type)return;
    if(DEFAULT_BUILTIN_CODES.has(type.code)){app.toast('Built-in leave types cannot be disabled.');return;}
    if(!confirm(`${active?'Enable':'Disable'} ${type.name}? Existing transactions will be retained.`))return;
    app.api(`/api/leave/types/${type.id}`,{method:'PATCH',body:JSON.stringify({name:type.name,description:type.description,eligibilityRequired:type.eligibilityRequired,active})}).then(()=>{app.renderAll();app.toast(active?'Leave type enabled.':'Leave type disabled.');}).catch(error=>app.toast(error.message));
  };
  allocationType.addEventListener('change',setEligibilityFields);
  document.querySelector('#allocationExempt').addEventListener('change',event=>{document.querySelector('#exemptionReasonField').hidden=!event.target.checked;});
  document.querySelector('#resetAllocationButton').addEventListener('click',resetAllocation);
  for(const control of [employeeFilter,typeFilter,yearFilter,sortFilter])control.addEventListener('change',renderAllLeave);
  document.querySelector('#exportLeaveSummary').addEventListener('click',exportAnnualSummary);

  allocationForm.addEventListener('submit',async event=>{
    event.preventDefault();if(allocationSaving)return;allocationSaving=true;saveAllocationButton.disabled=true;saveAllocationButton.textContent='Saving…';
    const fields=new FormData(allocationForm),file=fields.get('supportingDocument'),payload={
      employeeId:fields.get('employeeId'),leaveTypeId:fields.get('leaveTypeId'),year:Number(fields.get('year')),entitlement:Number(fields.get('entitlement')),
      eligible:fields.get('eligible')==='on',eligibilityVerified:fields.get('eligibilityVerified')==='on',exempt:fields.get('exempt')==='on',
      exemptionReason:fields.get('exemptionReason'),mandatoryDays:Number(fields.get('mandatoryDays')||0),deadline:fields.get('deadline')
    };
    try {
      if(file?.size){const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});payload.supportingDocument={name:file.name,data:String(dataUrl).split(',')[1]};}
      await app.api('/api/leave/allocations',{method:'POST',body:JSON.stringify(payload)});resetAllocation();await app.renderAll();app.toast('Annual leave entitlement saved.');
    } catch(error){app.toast(error.message);}
    finally{allocationSaving=false;saveAllocationButton.disabled=false;saveAllocationButton.textContent='Save annual entitlement';}
  });
  document.querySelector('#leaveTypeForm').addEventListener('submit',async event=>{
    event.preventDefault();const fields=new FormData(event.currentTarget);
    try{await app.api('/api/leave/types',{method:'POST',body:JSON.stringify({code:fields.get('code'),name:fields.get('name'),description:fields.get('description'),eligibilityRequired:fields.get('eligibilityRequired')==='on'})});event.currentTarget.reset();await app.renderAll();app.toast('Leave type added.');}
    catch(error){app.toast(error.message);}
  });

  const DEFAULT_BUILTIN_CODES=new Set(['SL','VL','WELLNESS','SOLO-PARENT','FORCED','SPECIAL-PRIVILEGE']);
  app.registerRenderer(renderLeave);
}
