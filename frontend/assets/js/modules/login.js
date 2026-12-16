export function initLogin(app) {
  const loginForm = document.querySelector('#loginForm');
  const signupForm = document.querySelector('#signupForm');
  const signupPassword = signupForm.elements.password;
  const signupConfirm = signupForm.elements.confirm;
  window.showSignup = () => { loginForm.style.display = 'none'; signupForm.classList.add('active'); document.querySelector('#signupMessage').textContent = ''; };
  window.showSignin = (email = '') => {
    signupForm.classList.remove('active'); loginForm.style.display = 'block';
    loginForm.elements.email.value = email; document.querySelector('#loginError').textContent = '';
  };
  loginForm.addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(loginForm);
    try { await app.api('/api/login', { method:'POST', body:JSON.stringify({ email:form.get('email'), password:form.get('password') }) }); document.querySelector('#loginError').textContent = ''; await app.loadApp(); }
    catch (error) {
      document.querySelector('#loginError').textContent = error.status === 404
        ? 'This server does not recognize the current sign-in page. Stop the older server, restart this project, and reload the page.'
        : error.message;
    }
  });
  signupForm.addEventListener('submit', async event => {
    event.preventDefault(); const form = new FormData(signupForm), password = String(form.get('password'));
    const signupMessage = document.querySelector('#signupMessage');
    if (password !== String(form.get('confirm'))) {
      signupPassword.setAttribute('aria-invalid', 'true'); signupConfirm.setAttribute('aria-invalid', 'true');
      signupMessage.textContent = 'The passwords do not match.'; signupConfirm.focus(); return;
    }
    signupPassword.removeAttribute('aria-invalid'); signupConfirm.removeAttribute('aria-invalid'); signupMessage.textContent = '';
    try {
      const result = await app.api('/api/signup', { method:'POST', body:JSON.stringify({ name:form.get('name'), email:form.get('email'), role:form.get('role'), password }) });
      const email = form.get('email'); signupForm.reset(); window.showSignin(email);
      const message = document.querySelector('#loginError'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); message.textContent = result.message; message.style.color = 'var(--green)';
    } catch (error) { document.querySelector('#signupMessage').textContent = error.message; }
  });
}
