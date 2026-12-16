export function initUsageHistory(app) {
  const form = document.querySelector('#useForm'); let editingId = null;
  const employeeSelect = document.querySelector('#usageEmployee');
  const employeeField = document.querySelector('#usageEmployeeField');
  const employeePicker = document.querySelector('#usageEmployeePicker');
  const employeeSearch = document.querySelector('#usageEmployeeSearch');
  const employeeMenu = document.querySelector('#usageEmployeeOptions');
  const employeeToggle = document.querySelector('#usageEmployeeToggle');
  const employeeHelp = document.querySelector('#usageEmployeeHelp');
  const recordPicker = document.querySelector('#recordPicker');
  const recordSearch = document.querySelector('#recordSearch');
  const recordMenu = document.querySelector('#recordOptions');
  const recordToggle = document.querySelector('#recordToggle');
  const recordSearchHelp = document.querySelector('#recordSearchHelp');
  const recordSelect = document.querySelector('#recordSelect');
  const usageStartDate = document.querySelector('#usageStartDate');
  const usageEndDate = document.querySelector('#usageEndDate');
  const usageDateHelp = document.querySelector('#usageDateHelp');
  const usageDaysInput = form.elements.DSOs;
  let employeeAccounts = [];
  let availableRecords = [], recordUses = [];
  function balanceForUsage(record) {
    return Math.max(0, Number(record.DSOs) - recordUses
      .filter(use => use.recordId === record.id)
      .reduce((sum, use) => sum + Number(use.DSOs), 0));
  }
  function setUsageDaysLimit(record) {
    if (!record) { usageDaysInput.removeAttribute('max'); return; }
    const available = balanceForUsage(record);
    usageDaysInput.max = String(available);
    if (usageDaysInput.value && Number(usageDaysInput.value) > available) {
      usageDaysInput.value = String(available);
    }
  }
  usageDaysInput.addEventListener('input', () => {
    const record = availableRecords.find(item => item.id === recordSelect.value);
    if (!record) return;
    const available = balanceForUsage(record);
    if (usageDaysInput.value && Number(usageDaysInput.value) > available) {
      usageDaysInput.value = String(available);
    }
  });
  function resetUsageDateRange() {
    usageStartDate.removeAttribute('min'); usageStartDate.removeAttribute('max');
    usageEndDate.removeAttribute('min'); usageEndDate.removeAttribute('max');
    usageEndDate.setCustomValidity('');
    usageDateHelp.textContent = 'Choose your dates. The end date must be the same as or later than the start date.';
  }
  function setUsageDateRange() { resetUsageDateRange(); }
  for (const dateInput of [usageStartDate, usageEndDate]) {
    dateInput.addEventListener('input', () => usageEndDate.setCustomValidity(''));
    dateInput.addEventListener('change', () => usageEndDate.setCustomValidity(''));
  }
  const recordLabel = record => `${record.ref} — ${record.employee} (${app.hrs(app.remaining(record, recordUses))} ${app.dayWord(app.remaining(record, recordUses))} available)`;
  function closeEmployeeMenu() {
    employeeMenu.hidden = true; employeeSearch.setAttribute('aria-expanded', 'false'); employeeToggle.setAttribute('aria-expanded', 'false');
    employeeSearch.removeAttribute('aria-activedescendant');
  }
  function renderEmployeeMenu(query = employeeSearch.value) {
    const needle = query.trim().toLocaleLowerCase();
    const matches = employeeAccounts.filter(user => user.name.toLocaleLowerCase().includes(needle));
    employeeMenu.innerHTML = matches.map((user, index) => `<div id="usageEmployeeOption-${index}" class="searchable-select-option" role="option" aria-selected="false" data-account-id="${app.esc(user.id)}">${app.esc(user.name)}</div>`).join('');
    employeeSearch.removeAttribute('aria-activedescendant');
    employeeHelp.textContent = matches.length ? 'Type any part of a first, middle, or last name to find an employee.' : 'No employee names match.';
    employeeMenu.hidden = false; employeeSearch.setAttribute('aria-expanded', 'true'); employeeToggle.setAttribute('aria-expanded', 'true');
  }
  function chooseEmployee(accountId) {
    const user = employeeAccounts.find(account => account.id === accountId); if (!user) return;
    employeeSelect.value = user.id; employeeSearch.value = user.name; employeeSearch.setCustomValidity(''); employeeSearch.removeAttribute('aria-invalid');
    closeEmployeeMenu(); employeeSelect.dispatchEvent(new Event('change'));
  }
  employeeSearch.addEventListener('input', () => {
    employeeSelect.value = ''; employeeSearch.setCustomValidity('Select an employee from the matching names.'); employeeSearch.setAttribute('aria-invalid', 'true');
    employeeSelect.dispatchEvent(new Event('change')); renderEmployeeMenu();
  });
  employeeSearch.addEventListener('focus', () => { if (app.state.user?.role === 'admin') renderEmployeeMenu(); });
  employeeSearch.addEventListener('keydown', event => app.handleComboboxKeydown(event, employeeSearch, employeeMenu, {
    open: renderEmployeeMenu,
    close: closeEmployeeMenu,
    select: option => chooseEmployee(option.dataset.accountId)
  }));
  employeeMenu.addEventListener('click', event => {
    const option = event.target.closest('[data-account-id]'); if (option) chooseEmployee(option.dataset.accountId);
  });
  employeeToggle.addEventListener('click', () => {
    if (employeeMenu.hidden) { renderEmployeeMenu(); employeeSearch.focus(); }
    else closeEmployeeMenu();
  });
  document.addEventListener('click', event => { if (!employeePicker.contains(event.target)) closeEmployeeMenu(); });
  function closeRecordMenu() {
    recordMenu.hidden = true; recordSearch.setAttribute('aria-expanded', 'false'); recordToggle.setAttribute('aria-expanded', 'false');
    recordSearch.removeAttribute('aria-activedescendant');
  }
  function renderRecordMenu(query = recordSearch.value) {
    const needle = query.trim().toLocaleLowerCase();
    const matches = availableRecords.filter(record => record.ref.toLocaleLowerCase().includes(needle) || record.employee.toLocaleLowerCase().includes(needle));
    recordMenu.innerHTML = matches.map((record, index) => `<div id="recordOption-${index}" class="searchable-select-option record-search-option" role="option" aria-selected="false" data-record-id="${app.esc(record.id)}"><strong>${app.esc(record.ref)}</strong><small>${app.esc(record.employee)} · ${app.hrs(app.remaining(record, recordUses))} ${app.dayWord(app.remaining(record, recordUses))} available</small></div>`).join('');
    recordSearch.removeAttribute('aria-activedescendant');
    recordSearchHelp.textContent = matches.length ? 'Type any part of a CTO / DSO number or employee name, then select a matching record.' : 'No matching CTO / DSO records.';
    recordMenu.hidden = false; recordSearch.setAttribute('aria-expanded', 'true'); recordToggle.setAttribute('aria-expanded', 'true');
  }
  function chooseRecord(recordId) {
    const record = availableRecords.find(item => item.id === recordId); if (!record) return;
    recordSelect.value = record.id; recordSearch.value = record.ref; recordSearch.setCustomValidity(''); recordSearch.removeAttribute('aria-invalid'); closeRecordMenu();
    setUsageDateRange(record);
    setUsageDaysLimit(record);
  }
  recordSearch.addEventListener('input', () => {
    recordSelect.value = ''; recordSearch.setCustomValidity('Select a CTO / DSO record from the matching results.'); recordSearch.setAttribute('aria-invalid', 'true');
    setUsageDaysLimit(null);
    renderRecordMenu();
  });
  recordSearch.addEventListener('focus', () => renderRecordMenu());
  recordSearch.addEventListener('keydown', event => app.handleComboboxKeydown(event, recordSearch, recordMenu, {
    open: renderRecordMenu,
    close: closeRecordMenu,
    select: option => chooseRecord(option.dataset.recordId)
  }));
  recordMenu.addEventListener('click', event => {
    const option = event.target.closest('[data-record-id]'); if (option) chooseRecord(option.dataset.recordId);
  });
  recordToggle.addEventListener('click', () => {
    if (recordMenu.hidden) { renderRecordMenu(); recordSearch.focus(); }
    else closeRecordMenu();
  });
  document.addEventListener('click', event => { if (!recordPicker.contains(event.target)) closeRecordMenu(); });
  function formatRow(use, records) {
    const record = records.find(row => row.id === use.recordId);
    const dateText = use.dateEnd && use.dateEnd !== use.date ? `${app.fmt(use.date)} – ${app.fmt(use.dateEnd)}` : app.fmt(use.date);
    return `<tr><td>${dateText}</td><td><b>${app.esc(record?.employee||'Deleted record')}</b></td><td>${app.esc(record?.ref || '—')}</td><td><b>−${app.hrs(use.DSOs)} ${app.dayWord(use.DSOs)}</b></td><td>${app.esc(use.reason || '—')}</td><td><div class="row-actions"><button class="action" onclick="editUsage('${use.id}')">Edit</button><button class="action undo" onclick="undoUsage('${use.id}')">Undo</button></div></td></tr>`;
  }
  function bindRecordPicker(records, uses) {
    availableRecords = records; recordUses = uses;
    resetUsageDateRange();
    recordSelect.value = '';
    recordSelect.innerHTML = '<option value="">Select a record</option>' + records.map(record => `<option value="${app.esc(record.id)}">${app.esc(recordLabel(record))}</option>`).join('');
    recordSearch.value = ''; recordSearch.setCustomValidity(''); recordSearch.removeAttribute('aria-invalid'); closeRecordMenu();
    setUsageDaysLimit(null);
  }
  async function renderHistory() {
    const [records, uses] = await Promise.all([app.all('records'), app.all('usage')]);
    recordUses = uses;
    records.sort((a,b) => b.created - a.created); uses.sort((a,b) => b.created - a.created);
    const admin=app.state.user?.role==='admin',employeeId=admin?document.querySelector('#leaveEmployeeFilter').value:app.state.user.id;
    const year=document.querySelector('#leaveYearFilter').value,typeId=document.querySelector('#leaveTypeFilter').value;
    const from=document.querySelector('#ctoUsageFrom').value,to=document.querySelector('#ctoUsageTo').value;
    const visibleUses=uses.filter(use=>{
      const record=records.find(row=>row.id===use.recordId);
      return record&&(!employeeId||record.ownerId===employeeId)&&(!year||use.date.startsWith(year))&&(!typeId||typeId==='legacy-ctods')&&(!from||use.date>=from)&&(!to||(use.dateEnd||use.date)<=to);
    });
    if(document.querySelector('#ctoUsageSort').value==='oldest')visibleUses.reverse();
    document.querySelector('#usageCount').textContent = `${visibleUses.length} uses`;
    document.querySelector('#allUsage').innerHTML = visibleUses.length ? visibleUses.map(use => formatRow(use, records)).join('') : app.empty(6, 'No CTO / DSO usage matches these filters.');
    const eligible = records.filter(record => balanceForUsage(record) > 0 && !app.isExpired(record));
    const submit = form.querySelector('.modalfoot .primary');
    if (app.state.user?.role === 'admin') {
      const users = await app.all('users'), staff = users.filter(user => user.role !== 'admin').sort((a,b) => a.name.localeCompare(b.name));
      employeeAccounts = staff; employeeField.hidden = false; employeeSearch.required = true; employeeSelect.required = false;
      employeeSelect.innerHTML = '<option value="">Select employee</option>' + staff.map(user => `<option value="${app.esc(user.id)}">${app.esc(user.name)}</option>`).join('');
      employeeSearch.value = ''; employeeSearch.setCustomValidity(''); closeEmployeeMenu();
      employeeSelect.onchange = () => {
        const selectedRecords = eligible.filter(record => record.ownerId === employeeSelect.value);
        bindRecordPicker(selectedRecords, uses); submit.disabled = !selectedRecords.length;
      };
      bindRecordPicker([], uses); submit.disabled = true;
    } else {
      employeeField.hidden = true; employeeSearch.required = false; employeeSearch.value = ''; employeeSearch.setCustomValidity('');
      employeeSelect.required = false; employeeSelect.value = ''; closeEmployeeMenu();
      bindRecordPicker(eligible, uses); submit.disabled = !eligible.length;
    }
  }
  window.editUsage = async useId => {
    const [uses, records] = await Promise.all([app.all('usage'), app.all('records')]);
    const use = uses.find(row => row.id === useId), record = records.find(row => row.id === use?.recordId); if (!use || !record) return;
    const expiry = record.expiresOn;
    if (expiry && app.localDateString() > expiry) { app.toast('This CTO / DSO has expired and its usage can no longer be edited.'); return; }
    app.openModal('use'); editingId = useId; await renderHistory();
    if (app.state.user?.role === 'admin') {
      employeeSelect.value = record.ownerId;
      const account = employeeAccounts.find(user => user.id === record.ownerId);
      employeeSearch.value = account?.name || ''; employeeSearch.setCustomValidity(account ? '' : 'Select an employee from the matching names.');
      if (account) employeeSearch.removeAttribute('aria-invalid'); else employeeSearch.setAttribute('aria-invalid', 'true');
      closeEmployeeMenu();
      employeeSelect.dispatchEvent(new Event('change'));
    }
    recordSelect.value = use.recordId; recordSearch.value = record.ref; recordSearch.setCustomValidity(''); recordSearch.removeAttribute('aria-invalid'); closeRecordMenu();
    setUsageDateRange(record);
    usageStartDate.value = use.date; usageEndDate.value = use.dateEnd || use.date;
    usageEndDate.setCustomValidity('');
    form.elements.DSOs.value = use.DSOs; form.elements.reason.value = use.reason || '';
    setUsageDaysLimit(record);
    form.querySelector('h2').textContent = 'Edit Usage Record'; form.querySelector('p').textContent = 'Update the usage details. The balance will be recalculated when you save.';
    form.querySelector('.modalfoot .primary').textContent = 'Save Changes'; form.querySelector('.modalfoot .primary').disabled = false;
  };
  window.undoUsage = async useId => {
    const use = (await app.all('usage')).find(row => row.id === useId); if (!use) return;
    if (!confirm(`Undo ${use.DSOs} ${app.dayWord(use.DSOs)} of usage? This restores the balance.`)) return;
    try { await app.api('/api/usage/' + useId, { method:'DELETE' }); await app.renderAll(); app.toast('Usage undone. Days restored to the balance.'); }
    catch (error) { app.toast(error.message); }
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (usageStartDate.value && usageEndDate.value && usageStartDate.value > usageEndDate.value) {
      usageEndDate.setCustomValidity('End date must be the same as or later than the start date.');
      usageEndDate.reportValidity();
      return;
    }
    usageEndDate.setCustomValidity('');
    const fields = new FormData(form), recordId = fields.get('record');
    const payload = { recordId, date:fields.get('date'), dateEnd:fields.get('dateEnd'), DSOs:Number(fields.get('DSOs')), reason:fields.get('reason') };
    if (editingId) payload.id = editingId;
    if (app.state.user?.role === 'admin') payload.ownerId = fields.get('employeeAccount');
    try { await app.api('/api/usage', { method:'POST', body:JSON.stringify(payload) }); editingId = null; app.closeModals(); await app.renderAll(); app.toast('Usage saved.'); }
    catch (error) { app.toast(error.message); }
  });
  for(const selector of ['#leaveEmployeeFilter','#leaveYearFilter','#leaveTypeFilter','#ctoUsageFrom','#ctoUsageTo','#ctoUsageSort']) {
    document.querySelector(selector).addEventListener('change',renderHistory);
  }
  app.onModalOpen(type => {
    if (type !== 'use') return;
    editingId = null; form.querySelector('h2').textContent = 'Record CTO / DSO Usage';
    form.querySelector('p').textContent = 'Days used will be deducted from the remaining CTO / DSO balance immediately.';
    form.querySelector('.modalfoot .primary').textContent = 'Deduct Days';
    employeeSearch.value = ''; employeeSearch.setCustomValidity(''); employeeSearch.removeAttribute('aria-invalid'); employeeSelect.value = ''; closeEmployeeMenu();
    recordSearch.value = ''; recordSearch.setCustomValidity(''); recordSearch.removeAttribute('aria-invalid'); recordSelect.value = ''; closeRecordMenu();
    setUsageDaysLimit(null);
    const today = app.localDateString(); usageStartDate.value = today; usageEndDate.value = today;
    resetUsageDateRange();
    if (app.state.user?.role === 'admin') {
      availableRecords = []; recordUses = []; recordSelect.innerHTML = '<option value="">Select a record</option>';
    }
  });
  app.registerRenderer(renderHistory);
}
