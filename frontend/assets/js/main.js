import { createAppCore } from './core.js';
import { initLogin } from './modules/login.js';
import { initDashboard } from './modules/dashboard.js';
import { initRecords } from './modules/records.js';
import { initUsageHistory } from './modules/usage-history.js';
import { initUserAccounts } from './modules/user-accounts.js';
import { initLeaveMonitoring } from './modules/leave-monitoring.js';
import { initLeaveHistory } from './modules/leave-history.js';
import { initTableSorting } from './modules/table-sort.js';

async function loadFragment(name) {
  const response = await fetch(`/modules/${name}.html`);
  if (!response.ok) throw new Error(`Could not load ${name} module.`);
  return response.text();
}

async function start() {
  const [login, shell, overlays, dashboard, records, users, leave, leaveHistory, manual] = await Promise.all([
    loadFragment('login'), loadFragment('app-shell'), loadFragment('overlays'),
    loadFragment('dashboard'), loadFragment('records'), loadFragment('user-accounts'), loadFragment('leave-monitoring'), loadFragment('leave-history'), loadFragment('user-manual')
  ]);

  document.querySelector('#loginRoot').innerHTML = login;
  document.querySelector('#shellRoot').innerHTML = shell;
  document.querySelector('#overlayRoot').innerHTML = overlays;
  document.querySelector('#moduleMount').innerHTML = dashboard + records + users + leave + leaveHistory + manual;

  document.querySelectorAll('.tablewrap').forEach((wrapper, index) => {
    const caption = wrapper.querySelector('caption');
    if (!caption) return;
    if (!caption.id) caption.id = `table-caption-${index + 1}`;
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-labelledby', caption.id);
  });

  initTableSorting();

  const app = createAppCore();
  initLogin(app);
  initDashboard(app);
  initRecords(app);
  initUsageHistory(app);
  initUserAccounts(app);
  initLeaveMonitoring(app);
  initLeaveHistory(app);
  await app.loadApp();
}

start().catch(error => {
  console.error(error);
  document.body.innerHTML = '<main class="startup-error"><h1>Unable to open the tracker</h1><p>Refresh the page. If the problem continues, restart the local server.</p></main>';
});
