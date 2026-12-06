// Teacher & Faculty Login Controller
document.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('logout') === 'true' || urlParams.get('signout') === 'true') {
    try {
      const savedTheme = localStorage.getItem('color-scheme');
      localStorage.clear();
      sessionStorage.clear();
      if (savedTheme) localStorage.setItem('color-scheme', savedTheme);
    } catch (e) {}
    return;
  }

  const token = getToken();
  const user = getUser();
  if (token && user) {
    window.location.href = user.role === 'student' ? 'student-dashboard.html' : 'dashboard.html';
    return;
  }

  const form = document.getElementById('teacherLoginForm');
  const emailInput = document.getElementById('teacherEmail');
  const passInput = document.getElementById('teacherPassword');
  const toggleBtn = document.getElementById('toggleTeacherPassword');
  const submitBtn = document.getElementById('teacherLoginSubmitBtn');
  const alertBox = document.getElementById('teacherLoginAlert');

  if (toggleBtn && passInput) {
    toggleBtn.addEventListener('click', () => {
      const isPass = passInput.getAttribute('type') === 'password';
      passInput.setAttribute('type', isPass ? 'text' : 'password');
      toggleBtn.setAttribute('aria-label', isPass ? 'Hide password' : 'Show password');
      toggleBtn.innerHTML = isPass
        ? '<i class="far fa-eye-slash" aria-hidden="true"></i>'
        : '<i class="far fa-eye" aria-hidden="true"></i>';
    });
  }

  document.querySelectorAll('[data-demo-email]').forEach((btn) => {
    btn.addEventListener('click', () => {
      emailInput.value = btn.getAttribute('data-demo-email') || '';
      passInput.value = btn.getAttribute('data-demo-pass') || '';
      alertBox.style.display = 'none';
    });
  });

  if (typeof bindForgotPasswordTrigger === 'function') {
    bindForgotPasswordTrigger('#openForgotPwdBtn');
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const email = emailInput.value.trim().toLowerCase();
      const password = passInput.value;

      if (!email || !password) {
        showAlert('Please enter both your email address and password.');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.innerHTML =
        '<span class="spinner" style="width:16px;height:16px;border-width:2px;"></span> Verifying credentials...';
      alertBox.style.display = 'none';

      try {
        const res = await fetch('/api/auth/teacher-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.message || 'Invalid email address or password');
        }

        if ((data.requiresTwoFactor || data.requires2FA) && data.challengeToken) {
          promptTwoFactorChallenge(data.challengeToken, 'dashboard.html', data.message);
          return;
        }

        setToken(data.token);
        if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
        setUser(data.user);
        window.location.href = data.user?.role === 'hod' ? 'hod-portal.html' : 'dashboard.html';
      } catch (err) {
        showAlert(err.message || 'Login failed. Please verify your email and password.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML =
          '<i class="fas fa-chalkboard-user" aria-hidden="true"></i> Sign In to Teacher Dashboard';
      }
    });
  }

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.style.display = 'block';
  }
});
