// Account Settings, Profile, Change Password & Theme Preferences Controller

document.addEventListener('DOMContentLoaded', () => {
  const user = getUser();
  if (user) {
    const nameInput = document.getElementById('profileName');
    const emailInput = document.getElementById('profileEmail');
    const roleInput = document.getElementById('profileRole');
    const deptInput = document.getElementById('profileDepartment');
    const phoneInput = document.getElementById('profilePhone');

    if (nameInput) {
      nameInput.value = user.name || '';
      if (user.role === 'student') nameInput.readOnly = true;
    }
    if (emailInput) emailInput.value = user.email || '';
    if (roleInput) roleInput.value = user.role ? user.role.toUpperCase() : '';
    if (deptInput) deptInput.value = user.department || '';
    if (phoneInput) {
      phoneInput.value = user.phone || '';
      if (user.role !== 'student') {
        phoneInput.closest('.form-group').style.display = 'none';
      }
    }

    const backLink = document.getElementById('backToPortalLink');
    if (backLink) {
      backLink.href = user.role === 'student' ? 'student-dashboard.html' : 'dashboard.html';
    }
  }

  document.getElementById('profileForm')?.addEventListener('submit', handleProfileUpdate);
  document.getElementById('changePasswordForm')?.addEventListener('submit', handleChangePassword);

  if (window.ThemeManager) {
    window.ThemeManager.updateThemeButtons();
  }

  document.getElementById('setup2faBtn')?.addEventListener('click', handleSetup2FA);
  document.getElementById('enable2faBtn')?.addEventListener('click', () => handleToggle2FA(true));
  document.getElementById('disable2faBtn')?.addEventListener('click', () => handleToggle2FA(false));
  document.getElementById('notifPrefsForm')?.addEventListener('submit', handleSaveNotifPrefs);
  document.getElementById('refreshSessionsBtn')?.addEventListener('click', loadActiveSessions);
  document.getElementById('registerPasskeyBtn')?.addEventListener('click', handleRegisterPasskey);
  document.getElementById('passkeysListContainer')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-delete-passkey]');
    if (!btn) return;
    try {
      await apiFetch(`/webauthn/credentials/${btn.dataset.deletePasskey}`, { method: 'DELETE' });
      showToast('Passkey Removed', 'Device passkey revoked.', 'info');
      loadRegisteredPasskeys();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('activeSessionsBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-revoke-session]');
    if (!btn) return;
    try {
      await apiFetch(`/auth/sessions/${btn.dataset.revokeSession}`, { method: 'DELETE' });
      showToast('Session Revoked', 'Device session terminated.', 'info');
      loadActiveSessions();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  if (user) {
    const badge = document.getElementById('twoFaStatusBadge');
    if (badge) badge.textContent = `2FA: ${user.twoFactorEnabled ? 'Enabled' : 'Disabled'}`;
    if (user.notificationPrefs) {
      document.getElementById('prefEmail').checked = user.notificationPrefs.email !== false;
      document.getElementById('prefSms').checked = Boolean(user.notificationPrefs.sms);
      document.getElementById('prefWhatsapp').checked = Boolean(user.notificationPrefs.whatsapp);
      document.getElementById('prefInApp').checked = user.notificationPrefs.inApp !== false;
    }
    if (user.role === 'admin' || user.role === 'hod') {
      const fraudCard = document.getElementById('fraudSettingsCard');
      if (fraudCard) fraudCard.style.display = 'block';
      loadFraudThresholdSettings();
      document
        .getElementById('settingsFraudForm')
        ?.addEventListener('submit', handleSaveFraudThresholdSettings);
    }
  }
  loadActiveSessions();
  loadRegisteredPasskeys();
});

async function loadRegisteredPasskeys() {
  const container = document.getElementById('passkeysListContainer');
  if (!container) return;
  try {
    const res = await apiFetch('/webauthn/credentials');
    const creds = res.data || [];
    if (!creds.length) {
      container.innerHTML =
        '<span style="color:var(--text-muted);">No passkeys registered yet.</span>';
      return;
    }
    container.innerHTML = creds
      .map(
        (c) => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; border-radius:8px; background:var(--surface-subtle);">
          <div>
            <strong>${escapeHTML(c.deviceName || 'Passkey')}</strong>
            <span class="badge badge-info" style="margin-left:6px;">${escapeHTML(c.deviceType || 'singleDevice')}</span>
            <div style="font-size:11px; color:var(--text-muted);">Added ${formatDate(c.createdAt)} · Counter: ${Number(c.counter || 0)}</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-delete-passkey="${escapeHTML(c._id)}">Remove</button>
        </div>`
      )
      .join('');
  } catch (_err) {}
}

async function handleRegisterPasskey() {
  if (!window.WebAuthnHelper) return;
  const label = document.getElementById('passkeyDeviceName')?.value.trim() || 'My Passkey Device';
  try {
    const res = await window.WebAuthnHelper.registerPasskey(label);
    showToast('Passkey Registered', res.message || 'Passkey added.', 'success');
    document.getElementById('passkeyDeviceName').value = '';
    loadRegisteredPasskeys();
  } catch (err) {
    showToast('Passkey Error', err.message, 'error');
  }
}

async function handleProfileUpdate(e) {
  e.preventDefault();
  const name = document.getElementById('profileName')?.value.trim();
  const phone = document.getElementById('profilePhone')?.value.trim();

  try {
    const res = await apiFetch('/auth/profile', {
      method: 'PUT',
      body: { name, phone }
    });
    if (res.user) {
      setUser(res.user);
      document
        .querySelectorAll('.current-user-name')
        .forEach((el) => (el.textContent = res.user.name));
    }
    showToast('Profile Saved', res.message || 'Your profile was updated.', 'success');
  } catch (err) {
    showToast('Update Failed', err.message, 'error');
  }
}

async function handleChangePassword(e) {
  e.preventDefault();
  const currentPassword = document.getElementById('currentPassword').value;
  const newPassword = document.getElementById('newPassword').value;
  const confirmPassword = document.getElementById('confirmNewPassword').value;

  if (newPassword !== confirmPassword) {
    showToast('Mismatch', 'New password and confirmation do not match.', 'warning');
    return;
  }

  try {
    const res = await apiFetch('/auth/change-password', {
      method: 'PUT',
      body: { currentPassword, newPassword }
    });
    document.getElementById('changePasswordForm').reset();
    showToast('Password Updated', res.message || 'Password changed successfully.', 'success');
  } catch (err) {
    showToast('Password Error', err.message, 'error');
  }
}

async function handleSetup2FA() {
  try {
    const res = await apiFetch('/auth/2fa/setup', { method: 'POST', body: {} });
    const box = document.getElementById('totpSecretBox');
    if (box) {
      box.style.display = 'block';
      box.textContent = `TOTP Secret: ${res.secret}  |  Provisioning URI: ${res.otpauthUrl}`;
    }
    showToast(
      '2FA Secret Ready',
      'Add the TOTP secret to your authenticator app, then click Enable 2FA.',
      'info'
    );
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function handleToggle2FA(enabled) {
  try {
    const res = await apiFetch('/auth/2fa/toggle', { method: 'POST', body: { enabled } });
    const user = getUser() || {};
    user.twoFactorEnabled = enabled;
    setUser(user);
    const badge = document.getElementById('twoFaStatusBadge');
    if (badge) badge.textContent = `2FA: ${enabled ? 'Enabled' : 'Disabled'}`;
    showToast('2FA Updated', res.message, 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function handleSaveNotifPrefs(e) {
  e.preventDefault();
  try {
    const notificationPrefs = {
      email: document.getElementById('prefEmail').checked,
      sms: document.getElementById('prefSms').checked,
      whatsapp: document.getElementById('prefWhatsapp').checked,
      inApp: document.getElementById('prefInApp').checked
    };
    const res = await apiFetch('/auth/profile', { method: 'PUT', body: { notificationPrefs } });
    if (res.user) setUser(res.user);
    showToast('Saved', 'Notification channel preferences updated.', 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadActiveSessions() {
  const tbody = document.getElementById('activeSessionsBody');
  if (!tbody) return;
  try {
    const res = await apiFetch('/auth/sessions');
    const list = res.data || [];
    if (!list.length) {
      tbody.innerHTML =
        '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No tracked refresh sessions found.</td></tr>';
      return;
    }
    tbody.innerHTML = list
      .map(
        (s) => `
        <tr>
          <td><small>${escapeHTML(s.userAgent || 'Browser Session')}</small></td>
          <td><code>${escapeHTML(s.ipAddress || '-')}</code></td>
          <td><small>${formatDate(s.lastActiveAt || s.createdAt)}</small></td>
          <td style="text-align:right;"><button type="button" class="btn btn-danger btn-sm" data-revoke-session="${escapeHTML(s._id)}">Revoke</button></td>
        </tr>`
      )
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function loadFraudThresholdSettings() {
  try {
    const res = await apiFetch('/fraud/settings');
    const s = res.data || {};
    const th = document.getElementById('setFraudThreshold');
    const fd = document.getElementById('setFacultyDistance');
    const qr = document.getElementById('setQrRotation');
    const db = document.getElementById('setEnforceDevice');
    const px = document.getElementById('setProxDefault');
    if (th) th.value = s.alertThreshold ?? 40;
    if (fd) fd.value = s.maxFacultyDistanceMeters ?? 100;
    if (qr) qr.value = s.defaultRotationIntervalSeconds ?? 20;
    if (db) db.checked = s.enforceDeviceBinding !== false;
    if (px) px.checked = Boolean(s.requireProximityChallengeByDefault);
  } catch (err) {}
}

async function handleSaveFraudThresholdSettings(e) {
  e.preventDefault();
  try {
    await apiFetch('/fraud/settings', {
      method: 'PUT',
      body: {
        alertThreshold: Number(document.getElementById('setFraudThreshold').value),
        maxFacultyDistanceMeters: Number(document.getElementById('setFacultyDistance').value),
        defaultRotationIntervalSeconds: Number(document.getElementById('setQrRotation').value),
        enforceDeviceBinding: document.getElementById('setEnforceDevice').checked,
        requireProximityChallengeByDefault: document.getElementById('setProxDefault').checked
      }
    });
    showToast('Threshold Saved', 'Anti-proxy fraud detection threshold updated.', 'success');
  } catch (err) {
    showToast('Save Failed', err.message, 'error');
  }
}
