export function initUserAccounts(app) {
  const createForm = document.querySelector('#createUserForm');
  async function renderUsers() {
    if (app.state.user?.role !== 'admin') { document.querySelector('#usersRows').replaceChildren(); return; }
    const users = await app.all('users');
    document.querySelector('#usersCount').textContent = `${users.length} accounts`;
    document.querySelector('#usersRows').innerHTML = users.map(user => `<tr>
      <td><b>${app.esc(user.name)}</b></td><td>${app.esc(user.email)}</td>
      <td>${user.id === app.state.user.id ? 'Admin' : `<select class="role-select" aria-label="Role for ${app.esc(user.name)}" onchange="updateUserRole('${user.id}',this.value)"><option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Admin</option><option value="teaching" ${user.role === 'teaching' ? 'selected' : ''}>Teaching</option><option value="non-teaching" ${user.role === 'non-teaching' ? 'selected' : ''}>Non-teaching</option></select>`}</td>
      <td><span class="badge ${user.active ? '' : 'used'}">${user.active ? 'Active' : 'Disabled'}</span></td>
      <td>${user.id === app.state.user.id ? '—' : `<div class="row-actions"><button class="action" onclick="toggleUser('${user.id}',${!user.active})">${user.active ? 'Disable' : 'Enable'}</button><button class="action" onclick="resetUserPassword('${user.id}')">Reset password</button><button class="action delete-btn" onclick="deleteUser('${user.id}')">Delete</button></div>`}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">No user accounts yet.</td></tr>';
  }
  createForm.addEventListener('submit', async event => {
    event.preventDefault(); const fields = new FormData(createForm);
    try { await app.api('/api/users', { method:'POST', body:JSON.stringify({ name:fields.get('name'), email:fields.get('email'), role:fields.get('role'), password:fields.get('password') }) }); createForm.reset(); await app.renderAll(); app.toast('User account created.'); }
    catch (error) { app.toast(error.message); }
  });
  window.toggleUser = async (userId, active) => {
    try { const user = (await app.all('users')).find(row => row.id === userId); await app.api('/api/users/' + userId, { method:'PATCH', body:JSON.stringify({ ...user, active }) }); await app.renderAll(); app.toast(active ? 'Account enabled.' : 'Account disabled.'); }
    catch (error) { app.toast(error.message); }
  };
  window.updateUserRole = async (userId, role) => {
    try { const user = (await app.all('users')).find(row => row.id === userId); if (!user) return; await app.api('/api/users/' + userId, { method:'PATCH', body:JSON.stringify({ ...user, role }) }); await app.renderAll(); app.toast('User role updated.'); }
    catch (error) { app.toast(error.message); await app.renderAll(); }
  };
  window.resetUserPassword = async userId => {
    const user = (await app.all('users')).find(row => row.id === userId);
    if (!user || !confirm(`Generate a temporary password for ${user.name}? Their other signed-in sessions will be signed out.`)) return;
    try { const result = await app.api('/api/users/' + userId + '/reset-password', { method:'POST', body:'{}' }); prompt(`Copy this temporary password for ${user.name}. Share it with them privately; they can change it after signing in.`, result.temporaryPassword); app.toast('Temporary password generated.'); }
    catch (error) { app.toast(error.message); }
  };
  window.deleteUser = async userId => {
    const user = (await app.all('users')).find(row => row.id === userId);
    if (!user || !confirm(`Permanently delete the account for ${user.name} (${user.email})? This cannot be undone.`)) return;
    try { await app.api('/api/users/' + userId, { method:'DELETE' }); await app.renderAll(); app.toast('User account deleted.'); }
    catch (error) { app.toast(error.message); }
  };
  window.changePassword = async () => {
    const currentPassword = prompt('Enter your current password:'); if (currentPassword === null) return;
    const newPassword = prompt('Enter a new password (at least 5 characters):'); if (newPassword === null) return;
    const confirmPassword = prompt('Enter the new password again:'); if (confirmPassword === null) return;
    if (newPassword !== confirmPassword) { app.toast('The new passwords do not match.'); return; }
    try { const result = await app.api('/api/password/change', { method:'POST', body:JSON.stringify({ currentPassword, newPassword }) }); app.toast(result.message); }
    catch (error) { app.toast(error.message); }
  };
  app.registerRenderer(renderUsers);
}
