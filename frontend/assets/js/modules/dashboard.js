export function initDashboard(app) {
  const personnelFilter = document.querySelector('#dashboardPersonnelFilter');
  const personnelSelect = document.querySelector('#dashboardPersonnel');
  async function renderDashboard() {
    const isAdmin = app.state.user?.role === 'admin';
    const year=new Date().getFullYear();
    const [allRecords, allUses, users, leaveData] = await Promise.all([
      app.all('records'), app.all('usage'), isAdmin ? app.all('users') : Promise.resolve([]),app.api(`/api/leave?year=${year}`)
    ]);
    document.querySelector('#employeeMetric').hidden=!isAdmin;
    document.querySelector('.dashboard-primary-metrics').classList.toggle('dashboard-primary-metrics--personal',!isAdmin);
    document.querySelector('#dashboardTitle').textContent=isAdmin?'People overview':'My leave overview';
    document.querySelector('#dashboardSubtitle').textContent=isAdmin?'A clear view of leave balances, records, and upcoming schedules.':'Review your leave balances, records, and upcoming schedules.';
    document.querySelector('#adminRecordsViewAll').hidden = app.state.user?.role !== 'admin';
    document.querySelector('#dashboardLeaveMonitoringLink').hidden = !isAdmin;
    const usageViewAll = document.querySelector('#dashboardUsageViewAll');
    usageViewAll.onclick = () => app.showView(isAdmin ? 'leave' : 'leave-history');
    personnelFilter.hidden = !isAdmin;
    if (isAdmin) {
      const selectedId = personnelSelect.value;
      const staff = users.filter(user => user.role !== 'admin').sort((a,b) => a.name.localeCompare(b.name, undefined, {sensitivity:'base'}));
      personnelSelect.innerHTML = '<option value="">All personnel</option>' +
        staff.map(user => `<option value="${app.esc(user.id)}">${app.esc(user.name)}</option>`).join('');
      if (staff.some(user => user.id === selectedId)) personnelSelect.value = selectedId;
    }
    const selectedId = isAdmin ? personnelSelect.value : '';
    const records = selectedId ? allRecords.filter(record => record.ownerId === selectedId) : allRecords;
    const recordIds = new Set(records.map(record => record.id));
    const uses = selectedId ? allUses.filter(use => recordIds.has(use.recordId)) : allUses;
    records.sort((a,b) => b.created - a.created); uses.sort((a,b) => b.created - a.created);
    const available = records.reduce((sum, record) => sum + (app.isExpired(record) ? 0 : app.remaining(record, uses)), 0);
    const used = uses.reduce((sum, item) => sum + Number(item.DSOs), 0);
    const visibleEmployees = selectedId ? leaveData.employees.filter(person => person.id === selectedId) : leaveData.employees;
    const today = app.localDateString();
    const scopedTransactions = leaveData.transactions.filter(tx => !selectedId || tx.employeeId === selectedId);
    const upcomingSchedules = scopedTransactions.filter(tx => tx.status === 'approved' && tx.periodType === 'scheduled' && tx.endDate >= today).length;
    document.querySelector('#employeeCount').textContent = visibleEmployees.length;
    document.querySelector('#ctoDsoRecordCount').textContent = records.length;
    document.querySelector('#upcomingScheduleCount').textContent = upcomingSchedules;
    document.querySelector('#totalBalance').innerHTML = `${app.hrs(available)} <span class="unit">${app.dayWord(available)}</span>`;
    document.querySelector('#activeCount').textContent = records.filter(record => !app.isExpired(record) && app.remaining(record, uses) > 0).length;
    document.querySelector('#usedTotal').innerHTML = `${app.hrs(used)} <span class="unit">${app.dayWord(used)}</span>`;
    document.querySelector('#docCount').textContent = records.length;
    renderLeaveChart(scopedTransactions, selectedId, year, isAdmin);
    document.querySelector('#recentRows').innerHTML = records.length ? records.map(record => {
      const left = app.remaining(record, uses), expired = app.isExpired(record);
      return `<tr><td><b>${app.esc(record.employee)}</b></td><td>${app.esc(record.ref)}</td><td>${app.hrs(record.DSOs)} ${app.dayWord(record.DSOs)}</td><td><b>${app.hrs(left)} ${app.dayWord(left)}</b></td><td>${app.validityCell(record)}</td><td><span class="badge ${expired || left <= 0 ? 'used' : ''}">${expired ? 'Expired' : left <= 0 ? 'Exhausted' : 'Active'}</span></td></tr>`;
    }).join('') : app.empty(6, 'No CTO / DSO records yet');
    const recentUsage=[
      ...uses.map(use=>{
        const record=records.find(row=>row.id===use.recordId);
        return {date:use.date,dateEnd:use.dateEnd,employee:record?.employee||'Deleted record',leaveType:'CTO / DSO',reference:record?.ref||'—',days:Number(use.DSOs),recordType:'Actual',reason:use.reason||'',created:Number(use.created)};
      }),
      ...leaveData.transactions.filter(tx=>tx.status==='approved'&&(!selectedId||tx.employeeId===selectedId)).map(tx=>({
        date:tx.startDate,dateEnd:tx.endDate,employee:tx.employeeName,leaveType:`${tx.leaveTypeName} (${tx.leaveTypeCode})`,reference:'',days:Number(tx.days),recordType:tx.periodType==='scheduled'?'Scheduled':'Actual',reason:tx.reason||'',created:Number(tx.created)
      }))
    ];
    const usageSort=document.querySelector('#dashboardRecentUsageSort').value;
    if(usageSort==='oldest')recentUsage.sort((a,b)=>a.date.localeCompare(b.date)||a.created-b.created);
    else if(usageSort==='employee')recentUsage.sort((a,b)=>a.employee.localeCompare(b.employee,undefined,{sensitivity:'base'})||b.date.localeCompare(a.date));
    else if(usageSort==='leave-type')recentUsage.sort((a,b)=>a.leaveType.localeCompare(b.leaveType,undefined,{sensitivity:'base'})||b.date.localeCompare(a.date));
    else recentUsage.sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created);
    document.querySelector('#recentUsage').innerHTML = recentUsage.length ? recentUsage.slice(0,5).map(item=>usageRow(item,app)).join('') : app.empty(6, 'No approved leave usage yet');
    const personnel=selectedId?leaveData.employees.filter(person=>person.id===selectedId):leaveData.employees;
    const visibleTypes=leaveData.types.filter(type=>type.active);
    const annualRows=[];
    for(const person of personnel)for(const type of visibleTypes) {
      const allocation=leaveData.allocations.find(item=>item.employeeId===person.id&&item.leaveTypeId===type.id&&item.year===year);
      const eligible=!type.eligibilityRequired||(allocation?.eligible&&allocation?.eligibilityVerified);
      const entitlement=allocation?.entitlementConfigured&&eligible?Number(allocation.entitlement):0;
      const approved=leaveData.transactions.filter(tx=>tx.employeeId===person.id&&tx.leaveTypeId===type.id&&tx.year===year&&tx.status==='approved');
      const used=approved.filter(tx=>tx.periodType==='actual').reduce((sum,tx)=>sum+Number(tx.days),0);
      const scheduled=approved.filter(tx=>tx.periodType==='scheduled').reduce((sum,tx)=>sum+Number(tx.days),0);
      const remaining=entitlement-approved.reduce((sum,tx)=>sum+Number(tx.days),0);
      let eligibility=type.eligibilityRequired?(!allocation?.eligible?'Not eligible':!allocation?.eligibilityVerified?'Unverified':'Verified'):!allocation?.entitlementConfigured?'Entitlement needed':type.code==='FORCED'&&allocation.exempt?'Exempt':type.code==='FORCED'&&Number(allocation.mandatoryDays||0)>used?`${app.hrs(Number(allocation.mandatoryDays)-used)} required`:'Configured';
      annualRows.push(`<tr><td><b>${app.esc(person.name)}</b></td><td>${app.esc(type.name)} (${app.esc(type.code)})</td><td>${allocation?.entitlementConfigured&&eligible?`${app.hrs(entitlement)} ${app.dayWord(entitlement)}`:'Not configured'}</td><td>${app.hrs(used)} ${app.dayWord(used)}</td><td>${app.hrs(scheduled)} ${app.dayWord(scheduled)}</td><td><b>${app.hrs(remaining)} ${app.dayWord(remaining)}</b></td><td>${app.esc(eligibility)}</td></tr>`);
    }
    document.querySelector('#dashboardLeaveSummary').textContent=`${year} · ${selectedId?personnel[0]?.name||'Selected employee':isAdmin?'All personnel':'Your account'} · view only`;
    document.querySelector('#dashboardLeaveRows').innerHTML=annualRows.length?annualRows.join(''):app.empty(7,'No employees or leave types to show');
  }
  function renderLeaveChart(transactions, selectedId, year, isAdmin) {
    const chart = document.querySelector('#leaveTypeChart');
    const summaryBody = document.querySelector('#leaveChartSummary tbody');
    const rows = new Map();
    transactions.filter(tx => tx.status === 'approved' && tx.periodType === 'actual' && tx.year === year)
      .forEach(tx => rows.set(tx.leaveTypeName, (rows.get(tx.leaveTypeName) || 0) + Number(tx.days)));
    const sorted = [...rows].sort((a,b) => b[1] - a[1]);
    const max = sorted[0]?.[1] || 0;
    document.querySelector('#leaveChartHeading').textContent = `${year} · actual approved leave days${selectedId ? ' · selected employee' : isAdmin ? ' · all personnel' : ' · your account'}`;
    if (!sorted.length) {
      chart.innerHTML = '<p class="chart-empty">No approved leave usage to chart for this year.</p>';
      summaryBody.replaceChildren();
      return;
    }
    chart.innerHTML = sorted.map(([name, days]) => `<div class="chart-row"><span class="chart-label">${app.esc(name)}</span><span class="chart-track"><span class="chart-bar" style="--bar-size:${Math.max(4, days / max * 100)}%"></span></span><strong class="chart-value">${app.hrs(days)} <span>days</span></strong></div>`).join('');
    summaryBody.innerHTML = sorted.map(([name, days]) => `<tr><th scope="row">${app.esc(name)}</th><td>${app.hrs(days)} days</td></tr>`).join('');
  }
  function usageRow(item, app) {
    const dateText = item.dateEnd && item.dateEnd !== item.date ? `${app.fmt(item.date)} – ${app.fmt(item.dateEnd)}` : app.fmt(item.date);
    const leaveLabel=item.reference?`${item.leaveType} · ${item.reference}`:item.leaveType;
    const dayText=item.recordType==='Actual'?`−${app.hrs(item.days)} ${app.dayWord(item.days)}`:`${app.hrs(item.days)} ${app.dayWord(item.days)}`;
    return `<tr><td>${dateText}</td><td><b>${app.esc(item.employee)}</b></td><td>${app.esc(leaveLabel)}</td><td><b>${dayText}</b></td><td>${app.esc(item.recordType)}</td><td>${app.esc(item.reason||'—')}</td></tr>`;
  }
  personnelSelect.addEventListener('change', renderDashboard);
  document.querySelector('#dashboardRecentUsageSort').addEventListener('change',renderDashboard);
  app.registerRenderer(renderDashboard);
}
