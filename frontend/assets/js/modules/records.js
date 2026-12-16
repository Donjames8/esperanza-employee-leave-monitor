export function initRecords(app) {
  let editingId = null, isSaving = false;
  const form = document.querySelector('#uploadForm');
  const saveButton = form.querySelector('.modalfoot .primary');
  const modalExitButtons = form.querySelectorAll('.modal-close, .modalfoot .secondary');
  const employeeInput = form.elements.employee;
  const ownerField = document.querySelector('#recordOwnerField');
  const ownerSelect = document.querySelector('#recordOwner');
  const ownerPicker = document.querySelector('#recordOwnerPicker');
  const ownerSearch = document.querySelector('#recordOwnerSearch');
  const ownerMenu = document.querySelector('#recordOwnerOptions');
  const ownerToggle = document.querySelector('#recordOwnerToggle');
  const ownerHelp = document.querySelector('#recordOwnerHelp');
  const recordFilters = document.querySelector('#recordFilters');
  const employeeRecordSearch = document.querySelector('#recordEmployeeSearch');
  const employeeRecordFilter = document.querySelector('#recordEmployeeFilter');
  const recordSort = document.querySelector('#recordSort');
  let ownerAccounts = [];
  let recordsForTable = [], usesForTable = [];
  function closeOwnerMenu() {
    ownerMenu.hidden = true; ownerSearch.setAttribute('aria-expanded', 'false'); ownerToggle.setAttribute('aria-expanded', 'false');
    ownerSearch.removeAttribute('aria-activedescendant');
  }
  function renderOwnerMenu(query = ownerSearch.value) {
    const needle = query.trim().toLocaleLowerCase();
    const matches = ownerAccounts.filter(user => user.name.toLocaleLowerCase().includes(needle));
    ownerMenu.innerHTML = matches.map((user, index) => `<div id="recordOwnerOption-${index}" class="searchable-select-option" role="option" aria-selected="false" data-account-id="${app.esc(user.id)}"><strong>${app.esc(user.name)}</strong><small>${app.esc(user.role)}</small></div>`).join('');
    ownerSearch.removeAttribute('aria-activedescendant');
    ownerHelp.textContent = matches.length ? 'Type any part of a first, middle, or last name, then select the employee account.' : 'No employee names match.';
    ownerMenu.hidden = false; ownerSearch.setAttribute('aria-expanded', 'true'); ownerToggle.setAttribute('aria-expanded', 'true');
  }
  function chooseOwnerAccount(accountId) {
    const account = ownerAccounts.find(user => user.id === accountId); if (!account) return;
    ownerSelect.value = account.id; ownerSearch.value = account.name; employeeInput.value = account.name;
    ownerSearch.setCustomValidity(''); ownerSearch.removeAttribute('aria-invalid'); closeOwnerMenu();
  }
  ownerSearch.addEventListener('input', () => {
    ownerSelect.value = ''; employeeInput.value = '';
    ownerSearch.setCustomValidity('Select an employee from the matching names.'); ownerSearch.setAttribute('aria-invalid', 'true'); renderOwnerMenu();
  });
  ownerSearch.addEventListener('focus', () => { if (app.state.user?.role === 'admin') renderOwnerMenu(); });
  ownerSearch.addEventListener('keydown', event => app.handleComboboxKeydown(event, ownerSearch, ownerMenu, {
    open: renderOwnerMenu,
    close: closeOwnerMenu,
    select: option => chooseOwnerAccount(option.dataset.accountId)
  }));
  ownerMenu.addEventListener('click', event => {
    const option = event.target.closest('[data-account-id]'); if (option) chooseOwnerAccount(option.dataset.accountId);
  });
  ownerToggle.addEventListener('click', () => {
    if (ownerMenu.hidden) { renderOwnerMenu(); ownerSearch.focus(); }
    else closeOwnerMenu();
  });
  document.addEventListener('click', event => { if (!ownerPicker.contains(event.target)) closeOwnerMenu(); });
  async function loadOwnerAccounts() {
    ownerAccounts = await app.all('users');
    ownerSelect.innerHTML = '<option value="">Select employee</option>' + ownerAccounts.map(user => `<option value="${app.esc(user.id)}">${app.esc(user.name)}</option>`).join('');
    ownerSearch.value = ''; ownerSearch.setCustomValidity(''); ownerSearch.removeAttribute('aria-invalid'); closeOwnerMenu();
  }
  document.querySelector('#recordStartDate').addEventListener('change', event => { document.querySelector('#recordEndDate').min = event.target.value; });
  function renderRecordRows() {
    const isAdmin = app.state.user?.role === 'admin';
    const query = isAdmin ? employeeRecordSearch.value.trim().toLocaleLowerCase() : '';
    const employeeId = isAdmin ? employeeRecordFilter.value : '';
    const sort = isAdmin ? recordSort.value : 'newest';
    const records = recordsForTable.filter(record =>
      (!employeeId || String(record.ownerId) === employeeId) &&
      (!query || record.employee.toLocaleLowerCase().includes(query))
    );
    const compareName = (a,b) => a.employee.localeCompare(b.employee, undefined, {sensitivity:'base'});
    const compareRef = (a,b) => a.ref.localeCompare(b.ref, undefined, {numeric:true, sensitivity:'base'});
    const sorters = {
      newest:(a,b) => b.created - a.created,
      oldest:(a,b) => a.created - b.created,
      'employee-asc':compareName,
      'employee-desc':(a,b) => compareName(b,a),
      'date-desc':(a,b) => b.date.localeCompare(a.date),
      'date-asc':(a,b) => a.date.localeCompare(b.date),
      'ref-asc':compareRef,
      'ref-desc':(a,b) => compareRef(b,a)
    };
    records.sort(sorters[sort] || sorters.newest);
    const body = document.querySelector('#allRows');
    const filtersActive = Boolean(query || employeeId);
    document.querySelector('#recordCount').textContent = filtersActive
      ? `${records.length} of ${recordsForTable.length} records`
      : `${records.length} records`;
    const head = body.closest('table').querySelector('thead tr');
    if (!head.querySelector('[data-record-actions]')) head.insertAdjacentHTML('beforeend','<th scope="col" data-record-actions>ACTIONS</th>');
    body.innerHTML = records.length ? records.map(record => `<tr>
      <td><b>${app.esc(record.employee)}</b></td><td>${app.esc(record.ref)}</td><td>${app.fmt(record.date)}</td>
      <td>${app.validityCell(record)}</td><td>${app.hrs(record.DSOs)} ${app.dayWord(record.DSOs)}</td>
      <td><b>${app.hrs(app.remaining(record, usesForTable))} ${app.dayWord(app.remaining(record, usesForTable))}</b></td>
      <td>${record.file ? `<div class="document-cell"><span class="document-name">${app.esc(record.file.name)}</span><a class="download-btn" href="${app.esc(record.file.url)}" target="_blank" rel="noopener">↓ Download</a></div>` : '—'}</td>
      <td><div class="row-actions"><button class="action edit-record-btn" onclick="editRecord('${record.id}')">Edit</button><button class="action delete-btn" onclick="deleteRecord('${record.id}')">Delete</button></div></td>
    </tr>`).join('') : app.empty(8, filtersActive ? 'No records match these employee filters.' : 'No CTO / DSO documents uploaded');
  }
  async function renderRecords() {
    const [records, uses] = await Promise.all([app.all('records'), app.all('usage')]);
    recordsForTable = records; usesForTable = uses;
    const isAdmin = app.state.user?.role === 'admin';
    recordFilters.hidden = !isAdmin;
    if (isAdmin) {
      const selectedEmployee = employeeRecordFilter.value;
      const employees = new Map();
      records.forEach(record => {
        const id = String(record.ownerId || record.employee);
        if (!employees.has(id)) employees.set(id, record.employee);
      });
      employeeRecordFilter.innerHTML = '<option value="">All employees</option>' +
        [...employees].sort((a,b) => a[1].localeCompare(b[1], undefined, {sensitivity:'base'}))
          .map(([id,name]) => `<option value="${app.esc(id)}">${app.esc(name)}</option>`).join('');
      if (employees.has(selectedEmployee)) employeeRecordFilter.value = selectedEmployee;
    }
    renderRecordRows();
  }
  employeeRecordSearch.addEventListener('input', renderRecordRows);
  employeeRecordFilter.addEventListener('change', renderRecordRows);
  recordSort.addEventListener('change', renderRecordRows);
  window.editRecord = async recordId => {
    const record = (await app.all('records')).find(row => row.id === recordId); if (!record) return;
    if (app.state.user?.role === 'admin') await loadOwnerAccounts();
    editingId = recordId; app.openModal('upload');
    if (app.state.user?.role === 'admin') { ownerField.hidden = false; chooseOwnerAccount(record.ownerId); }
    employeeInput.value = record.employee; employeeInput.readOnly = true;
    form.elements.recordReference.value = record.ref; form.elements.date.value = record.date;
    form.elements.date.readOnly = false;
    form.elements.dateEnd.value = record.dateEnd || ''; form.elements.dateEnd.min = record.date || '';
    form.elements.DSOs.value = record.DSOs; form.elements.note.value = record.note || '';
    form.elements.file.required = !record.file;
    document.querySelector('#attachmentHelp').textContent = record.file ? 'An attachment is already saved. Upload a replacement if needed (maximum 30 MB).' : 'Required · PDF or image attachment · Maximum 30 MB.';
    form.querySelector('h2').textContent = 'Edit CTO / DSO Record';
    form.querySelector('p').textContent = 'Update the record details. The existing document will be kept unless you upload a replacement.';
    form.querySelector('.modalfoot .primary').textContent = 'Save Changes';
  };
  window.deleteRecord = async recordId => {
    const record = (await app.all('records')).find(row => row.id === recordId);
    if (!record || !confirm('Are you sure you want to delete this CTO / DSO record?')) return;
    try { await app.api('/api/records/' + recordId, { method:'DELETE' }); await app.renderAll(); app.toast('CTO / DSO record deleted.'); }
    catch (error) { app.toast(error.message); }
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (isSaving) return;
    isSaving = true;
    const fields = new FormData(form), file = fields.get('file');
    saveButton.disabled = true;
    modalExitButtons.forEach(button => { button.disabled = true; });
    saveButton.textContent = file?.size ? 'Uploading...' : 'Saving...';
    const payload = { employee:fields.get('employee'), ref:fields.get('recordReference'), date:fields.get('date'), dateEnd:fields.get('dateEnd'), DSOs:Number(fields.get('DSOs')), note:fields.get('note') };
    if (editingId) payload.id = editingId;
    if (app.state.user?.role === 'admin') payload.ownerId = fields.get('ownerId');
    try {
      if (file?.size) {
        const dataUrl = await new Promise((resolve,reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
        payload.file = { name:file.name, data:String(dataUrl).split(',')[1] };
      }
      saveButton.textContent = 'Saving...';
      await app.api('/api/records', { method:'POST', body:JSON.stringify(payload) });
    } catch (error) {
      isSaving = false; saveButton.disabled = false;
      modalExitButtons.forEach(button => { button.disabled = false; });
      saveButton.textContent = editingId ? 'Save Changes' : 'Save Record';
      app.toast(error.message); return;
    }
    editingId = null; form.reset(); app.closeModals();
    try { await app.renderAll(); app.toast('CTO / DSO record saved.'); }
    catch { app.toast('Record saved. Refresh the page if the registry does not update.'); }
  });
  app.onModalOpen(type => {
    if (type !== 'upload') return;
    isSaving = false; saveButton.disabled = false;
    modalExitButtons.forEach(button => { button.disabled = false; });
    saveButton.textContent = editingId ? 'Save Changes' : 'Save Record';
    if (!editingId) {
      form.querySelector('h2').textContent = 'Upload CTO / DSO';
      form.querySelector('p').textContent = 'Add the CTO / DSO document and original days to track the available balance.';
      form.querySelector('.modalfoot .primary').textContent = 'Save Record';
      form.elements.file.required = true; document.querySelector('#attachmentHelp').textContent = 'Required · PDF or image attachment · Maximum 30 MB.';
      employeeInput.readOnly = true; form.elements.date.readOnly = false;
    }
    const isAdmin = app.state.user?.role === 'admin';
    ownerField.hidden = !isAdmin; ownerSearch.required = isAdmin; ownerSearch.disabled = !isAdmin; ownerSelect.disabled = !isAdmin;
    if (!editingId) { ownerSearch.value = ''; ownerSearch.setCustomValidity(''); ownerSelect.value = ''; closeOwnerMenu(); }
  });
  window.startNewRecord = async () => {
    editingId = null;
    if (app.state.user?.role === 'admin') await loadOwnerAccounts();
    app.openModal('upload');
    if (app.state.user?.role === 'admin') {
      ownerField.hidden = false; ownerSearch.required = true; ownerSearch.disabled = false; ownerSelect.disabled = false;
      chooseOwnerAccount(app.state.user.id);
    } else {
      ownerField.hidden = true; ownerSearch.required = false; ownerSearch.disabled = true; ownerSelect.disabled = true;
      employeeInput.value = app.state.user?.name || '';
    }
  };
  app.registerRenderer(renderRecords);
}
