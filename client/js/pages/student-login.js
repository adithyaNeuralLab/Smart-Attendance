// Student Portal Login Controller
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

  const form = document.getElementById('studentLoginForm');
  const usnInput = document.getElementById('studentUSN');
  const passInput = document.getElementById('studentPassword');
  const toggleBtn = document.getElementById('toggleStudentPassword');
  const submitBtn = document.getElementById('studentLoginSubmitBtn');
  const alertBox = document.getElementById('studentLoginAlert');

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

  document.querySelectorAll('[data-demo-usn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      usnInput.value = btn.getAttribute('data-demo-usn') || '';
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

      const usn = usnInput.value.trim().toUpperCase();
      const password = passInput.value;

      if (!usn || !password) {
        showAlert('Please enter both your USN and password.');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.innerHTML =
        '<span class="spinner" style="width:16px;height:16px;border-width:2px;"></span> Verifying student credentials...';
      alertBox.style.display = 'none';

      try {
        const deviceInfo =
          window.DeviceBinding && typeof window.DeviceBinding.getDeviceBindingPayload === 'function'
            ? window.DeviceBinding.getDeviceBindingPayload()
            : {};

        const res = await fetch('/api/auth/student-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usn, password, ...deviceInfo })
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.message || 'Invalid USN or password');
        }

        if ((data.requiresTwoFactor || data.requires2FA) && data.challengeToken) {
          promptTwoFactorChallenge(data.challengeToken, 'student-dashboard.html', data.message);
          return;
        }

        setToken(data.token);
        if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
        setUser(data.user);
        window.location.href = 'student-dashboard.html';
      } catch (err) {
        showAlert(err.message || 'Login failed. Please verify your USN and password.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML =
          '<i class="fas fa-arrow-right-to-bracket" aria-hidden="true"></i> Sign In to Student Dashboard';
      }
    });
  }

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.style.display = 'block';
  }
});
