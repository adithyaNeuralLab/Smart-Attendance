// Shared 2FA Challenge & Forgot/Reset Password Helpers for Login Portals

(function () {
  function ensureSecurityDialogs() {
    if (!document.getElementById('twoFaLoginDialog')) {
      const twoFa = document.createElement('dialog');
      twoFa.id = 'twoFaLoginDialog';
      twoFa.className = 'app-dialog';
      twoFa.setAttribute('aria-labelledby', 'twoFaTitle');
      twoFa.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title" id="twoFaTitle"><i class="fas fa-shield-halved" style="color:var(--primary-500);" aria-hidden="true"></i> Two-Factor Verification</h2>
        </div>
        <form id="twoFaVerifyForm">
          <div class="modal-body" style="display:flex; flex-direction:column; gap:12px;">
            <p style="font-size:13px; color:var(--text-muted); margin:0;" id="twoFaHelpText">Enter the 6-digit code from your authenticator app or verification email.</p>
            <input type="text" id="twoFaCodeInput" class="form-control" maxlength="10" placeholder="6-digit OTP code" required style="font-family:monospace; font-size:16px; letter-spacing:2px; text-align:center;">
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="cancelTwoFaBtn">Cancel</button>
            <button type="submit" class="btn btn-primary" id="submitTwoFaBtn">Verify &amp; Sign In</button>
          </div>
        </form>
      `;
      document.body.appendChild(twoFa);
    }

    if (!document.getElementById('forgotPwdDialog')) {
      const forgot = document.createElement('dialog');
      forgot.id = 'forgotPwdDialog';
      forgot.className = 'app-dialog';
      forgot.setAttribute('closedby', 'any');
      forgot.setAttribute('aria-labelledby', 'forgotPwdTitle');
      forgot.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title" id="forgotPwdTitle"><i class="fas fa-key" style="color:var(--primary-500);" aria-hidden="true"></i> Reset Password</h2>
          <button type="button" class="modal-close-btn" id="closeForgotPwdBtn" aria-label="Close"><i class="fas fa-times" aria-hidden="true"></i></button>
        </div>
        <div class="modal-body" style="display:flex; flex-direction:column; gap:14px;">
          <form id="requestResetOtpForm" style="display:flex; flex-direction:column; gap:8px;">
            <label for="resetIdentifierInput">Email Address or USN *</label>
            <div style="display:flex; gap:8px;">
              <input type="text" id="resetIdentifierInput" class="form-control" placeholder="user@college.edu or 1MS21CS001" required>
              <button type="submit" class="btn btn-secondary btn-sm">Send Code</button>
            </div>
          </form>
          <form id="confirmResetPwdForm" style="display:flex; flex-direction:column; gap:8px; border-top:1px solid var(--border-color); padding-top:12px;">
            <label for="resetCodeInput">Verification Code *</label>
            <input type="text" id="resetCodeInput" class="form-control" placeholder="6-digit code sent to email" required>
            <label for="resetNewPwdInput">New Password *</label>
            <input type="password" id="resetNewPwdInput" class="form-control" minlength="6" placeholder="Minimum 6 characters" required>
            <button type="submit" class="btn btn-primary btn-sm">Reset Password</button>
          </form>
        </div>
      `;
      document.body.appendChild(forgot);
    }
  }

  function promptTwoFactorChallenge(challengeToken, targetRedirect, message) {
    ensureSecurityDialogs();
    const dialog = document.getElementById('twoFaLoginDialog');
    const form = document.getElementById('twoFaVerifyForm');
    const codeInput = document.getElementById('twoFaCodeInput');
    const helpText = document.getElementById('twoFaHelpText');
    const cancelBtn = document.getElementById('cancelTwoFaBtn');

    if (helpText && message) helpText.textContent = message;
    if (codeInput) codeInput.value = '';

    cancelBtn.onclick = () => dialog.close();

    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await fetch('/api/auth/2fa/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeToken, code: codeInput.value.trim() })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Verification failed');
        setToken(data.token);
        if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
        setUser(data.user);
        dialog.close();
        window.location.href = targetRedirect;
      } catch (err) {
        if (typeof showToast === 'function') showToast('2FA Failed', err.message, 'error');
      }
    };

    dialog.showModal();
  }

  function bindForgotPasswordTrigger(btnSelector) {
    ensureSecurityDialogs();
    const dialog = document.getElementById('forgotPwdDialog');
    const trigger = document.querySelector(btnSelector);
    const closeBtn = document.getElementById('closeForgotPwdBtn');

    trigger?.addEventListener('click', () => dialog.showModal());
    closeBtn?.addEventListener('click', () => dialog.close());

    document.getElementById('requestResetOtpForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = document.getElementById('resetIdentifierInput').value.trim();
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Request failed');
        if (typeof showToast === 'function') showToast('Code Sent', data.message, 'info');
      } catch (err) {
        if (typeof showToast === 'function') showToast('Error', err.message, 'error');
      }
    });

    document.getElementById('confirmResetPwdForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = document.getElementById('resetIdentifierInput').value.trim();
      const code = document.getElementById('resetCodeInput').value.trim();
      const newPassword = document.getElementById('resetNewPwdInput').value;
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, code, newPassword })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Reset failed');
        if (typeof showToast === 'function') showToast('Password Reset', data.message, 'success');
        dialog.close();
      } catch (err) {
        if (typeof showToast === 'function') showToast('Error', err.message, 'error');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-passkey-login]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!window.WebAuthnHelper) return;
        const mode = btn.getAttribute('data-passkey-login');
        const idInput =
          mode === 'student'
            ? document.getElementById('studentUSN')
            : document.getElementById('teacherEmail');
        const identifier = idInput ? idInput.value.trim() : '';
        btn.disabled = true;
        try {
          const res = await window.WebAuthnHelper.loginWithPasskey(identifier);
          if (res && res.token && res.user) {
            setToken(res.token);
            setUser(res.user);
            if (typeof showToast === 'function') {
              showToast('Passkey Verified', `Welcome back, ${res.user.name}!`, 'success');
            }
            const dest =
              res.user.role === 'student'
                ? 'student-dashboard.html'
                : res.user.role === 'parent'
                  ? 'parent-dashboard.html'
                  : 'dashboard.html';
            window.location.href = dest;
          }
        } catch (err) {
          if (typeof showToast === 'function') {
            showToast('Passkey Sign-In Failed', err.message, 'error');
          }
        } finally {
          btn.disabled = false;
        }
      });
    });
  });

  window.promptTwoFactorChallenge = promptTwoFactorChallenge;
  window.bindForgotPasswordTrigger = bindForgotPasswordTrigger;
})();
