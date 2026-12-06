// Parent / Guardian Login Controller
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('parentLoginForm');
  const emailInput = document.getElementById('parentEmail');
  const passInput = document.getElementById('parentPassword');
  const submitBtn = document.getElementById('parentLoginSubmitBtn');
  const alertBox = document.getElementById('parentLoginAlert');

  if (typeof bindForgotPasswordTrigger === 'function') {
    bindForgotPasswordTrigger('#openForgotPwdBtn');
  }

  document.querySelectorAll('[data-demo-parent-email]').forEach((btn) => {
    btn.addEventListener('click', () => {
      emailInput.value = btn.getAttribute('data-demo-parent-email') || '';
      passInput.value = btn.getAttribute('data-demo-parent-pass') || '';
      alertBox.style.display = 'none';
    });
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailInput.value.trim().toLowerCase();
    const password = passInput.value;

    submitBtn.disabled = true;
    alertBox.style.display = 'none';
    try {
      const res = await fetch('/api/auth/parent-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Invalid guardian credentials');
      if ((data.requiresTwoFactor || data.requires2FA) && data.challengeToken) {
        promptTwoFactorChallenge(data.challengeToken, 'parent-dashboard.html', data.message);
        return;
      }
      if (data.token) {
        setToken(data.token);
        if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
        setUser(data.user);
        window.location.href = 'parent-dashboard.html';
      }
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.style.display = 'block';
    } finally {
      submitBtn.disabled = false;
    }
  });
});
