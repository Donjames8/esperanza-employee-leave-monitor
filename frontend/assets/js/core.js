export function createAppCore() {
  const state = { user: null, renderers: [], onOpen: [] };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const hrs = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const dayWord = value => Number(value) === 1 ? 'day' : 'days';
  const localDateString = (date = new Date()) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
  const fmt = value => value ? new Date(value + 'T00:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' }) : '—';
  const remaining = (record, uses) => Math.max(0, Number(record.DSOs) - uses.filter(use => use.recordId === record.id).reduce((sum, use) => sum + Number(use.DSOs), 0));
  function daysUntilExpiry(record) {
    if (!record?.expiresOn) return null;
    const expiry = new Date(record.expiresOn + 'T00:00:00'), today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((expiry - today) / 86400000);
  }
  const isExpired = record => { const days = daysUntilExpiry(record); return days !== null && days < 0; };
  function validityCell(record) {
    const days = daysUntilExpiry(record);
    if (days === null) return '—';
    if (days < 0) return `<span class="badge used">Expired</span><br><small>${fmt(record.expiresOn)}</small>`;
    if (days === 0) return `<span class="badge used">Expires today</span><br><small>${fmt(record.expiresOn)}</small>`;
    return `<span class="badge ${days <= 30 ? 'used' : ''}">${days} ${dayWord(days)} left</span><br><small>Until ${fmt(record.expiresOn)}</small>`;
  }
  const empty = (cols, msg) => `<tr><td colspan="${cols}" class="empty"><strong>${msg}</strong>Your records will appear here.</td></tr>`;
  function toast(message) {
    const element = document.querySelector('#toast'); if (!element) return;
    element.textContent = message; element.classList.add('show');
    setTimeout(() => element.classList.remove('show'), 2800);
  }
  function handleComboboxKeydown(event, input, menu, { open, close, select }) {
    const options = () => [...menu.querySelectorAll('[role="option"]')];
    const activeIndex = () => options().findIndex(option => option.id === input.getAttribute('aria-activedescendant'));
    const activate = index => {
      const items = options();
      if (!items.length) return;
      const option = items[Math.max(0, Math.min(index, items.length - 1))];
      input.setAttribute('aria-activedescendant', option.id);
      items.forEach(item => item.setAttribute('aria-selected', String(item === option)));
      option.scrollIntoView({ block: 'nearest' });
    };

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (menu.hidden) open();
      const items = options();
      const index = activeIndex();
      activate(index < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1) : index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (!menu.hidden && event.key === 'Home') {
      event.preventDefault(); activate(0);
    } else if (!menu.hidden && event.key === 'End') {
      event.preventDefault(); activate(options().length - 1);
    } else if (event.key === 'Enter' && !menu.hidden && activeIndex() >= 0) {
      event.preventDefault(); select(options()[activeIndex()]);
    } else if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault(); event.stopPropagation(); close();
    }
  }
  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials:'same-origin', ...options,
      headers:{ ...(options.body instanceof FormData ? {} : {'Content-Type':'application/json'}), ...(options.headers || {}) }
    });
    let data = {}; try { data = await response.json(); } catch { /* non-JSON response */ }
    if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
    return data;
  }
  const all = table => api('/api/' + table);
  async function renderAll() { await Promise.all(state.renderers.map(render => render())); }
  function registerRenderer(render) { state.renderers.push(render); }
  function onModalOpen(callback) { state.onOpen.push(callback); }
  function openModal(type) {
    document.querySelectorAll('.modalback[open]').forEach(element => element.close());
    const modal = document.getElementById(type + 'Modal'), form = document.getElementById(type + 'Form');
    if (!modal || !form) return;
    form.reset();
    if (type === 'upload') form.elements.employee.readOnly = true;
    if (form.elements.date) form.elements.date.value = localDateString();
    state.onOpen.forEach(callback => callback(type));
    modal.showModal();
    const focusTarget = [...form.querySelectorAll('input:not([type="hidden"]), select, textarea, button:not(.modal-close)')]
      .find(element => element.getClientRects().length && !element.disabled && !element.readOnly);
    focusTarget?.focus();
  }
  function closeModals() { document.querySelectorAll('.modalback[open]').forEach(element => element.close()); }
  const shell = document.querySelector('#appShell');
  const sidebar = document.querySelector('#appSidebar');
  const navToggle = document.querySelector('#navToggle');
  const navScrim = document.querySelector('#navScrim');
  const mobileNavigation = window.matchMedia('(max-width: 760px)');
  const passwordAction = document.querySelector('.password-action');
  function syncPasswordLabel() {
    if (!passwordAction) return;
    passwordAction.textContent = mobileNavigation.matches ? 'Password' : 'Change password';
    if (mobileNavigation.matches) passwordAction.setAttribute('aria-label', 'Change password');
    else passwordAction.removeAttribute('aria-label');
  }
  function setMobileNavigation(open, { restoreFocus = false } = {}) {
    if (!shell || !sidebar || !navToggle || !navScrim) return;
    if (!mobileNavigation.matches) open = false;
    shell.dataset.navOpen = String(open);
    sidebar.inert = mobileNavigation.matches && !open;
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    navScrim.hidden = !open;
    if (restoreFocus) navToggle.focus();
  }
  navToggle?.addEventListener('click', () => {
    const opening = navToggle.getAttribute('aria-expanded') !== 'true';
    setMobileNavigation(opening);
    if (opening) sidebar?.querySelector('.nav[data-view]:not([hidden])')?.focus();
  });
  navScrim?.addEventListener('click', () => setMobileNavigation(false, { restoreFocus:true }));
  const handleNavigationBreakpoint = () => { setMobileNavigation(false); syncPasswordLabel(); };
  if (mobileNavigation.addEventListener) mobileNavigation.addEventListener('change', handleNavigationBreakpoint);
  else mobileNavigation.addListener?.(handleNavigationBreakpoint);
  syncPasswordLabel();
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && navToggle?.getAttribute('aria-expanded') === 'true') setMobileNavigation(false, { restoreFocus:true });
  });
  async function showView(id) {
    if (id === 'history') id = 'leave-history';
    if (id === 'users' && state.user?.role !== 'admin') id = 'dashboard';
    if (id === 'leave' && state.user?.role !== 'admin') {
      id = 'dashboard';
      toast('Administrator access required.');
    }
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === id));
    document.querySelectorAll('.nav[data-view]').forEach(nav => {
      const current = nav.dataset.view === id;
      nav.classList.toggle('active', current);
      if (current) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    });
    const labels = { dashboard:'Dashboard', records:'CTO / DSO Records', leave:'Leave Monitoring', 'leave-history':'File a Leave', users:'User Accounts', 'user-manual':'User Manual' };
    const crumb = document.querySelector('#crumb'); if (crumb) crumb.textContent = labels[id] || 'Dashboard';
    const closeNavigationAfterChange = mobileNavigation.matches && navToggle?.getAttribute('aria-expanded') === 'true';
    if (closeNavigationAfterChange) setMobileNavigation(false);
    await renderAll();
    if (closeNavigationAfterChange) {
      const heading = document.querySelector(`#${CSS.escape(id)} .heading h1`);
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll:true }); }
    }
  }
  async function loadApp() {
    try {
      const result = await api('/api/me');
      if (!result.user) { state.user = null; document.querySelector('#appShell').style.display = 'none'; document.querySelector('#loginScreen').style.display = 'grid'; return; }
      state.user = result.user;
      document.querySelector('#loginScreen').style.display = 'none';
      document.querySelector('#appShell').style.display = 'flex';
      setMobileNavigation(false);
      const userNav = document.querySelector('[data-view="users"]');
      const leaveNav = document.querySelector('[data-view="leave"]');
      const isAdmin = state.user.role === 'admin';
      if (userNav) {
        userNav.classList.toggle('visible', isAdmin); userNav.hidden = !isAdmin;
        const adminLabel = document.querySelector('.navlabel-admin');
        if (adminLabel) adminLabel.hidden = !isAdmin;
      }
      if (leaveNav) {
        leaveNav.classList.toggle('visible', isAdmin);
        leaveNav.hidden = !isAdmin;
      }
      const adminManual=document.querySelector('#adminManual');
      if(adminManual)adminManual.hidden=state.user.role!=='admin';
      const office = document.querySelector('.office');
      if (office) office.textContent = `${state.user.name} · ${state.user.role === 'admin' ? 'Admin' : state.user.role === 'non-teaching' ? 'Non-teaching' : 'Teaching'}`;
      await showView('dashboard');
    } catch {
      state.user = null; document.querySelector('#appShell').style.display = 'none'; document.querySelector('#loginScreen').style.display = 'grid';
    }
  }
  async function logout() {
    try { await api('/api/logout', { method:'POST', body:'{}' }); } catch { /* clear local view even if the server is unavailable */ }
    setMobileNavigation(false);
    state.user = null; document.querySelector('#appShell').style.display = 'none';
    document.querySelector('#loginScreen').style.display = 'grid'; document.querySelector('#loginForm').reset();
  }
  document.addEventListener('click', event => {
    const nav = event.target.closest('.nav[data-view]');
    if (nav) showView(nav.dataset.view);
  });
  window.showView = showView; window.openModal = openModal; window.closeModals = closeModals; window.logout = logout;
  return { state, api, all, esc, hrs, dayWord, fmt, localDateString, remaining, daysUntilExpiry, isExpired, validityCell, empty, toast, handleComboboxKeydown, renderAll, registerRenderer, onModalOpen, openModal, closeModals, showView, loadApp, logout };
}
