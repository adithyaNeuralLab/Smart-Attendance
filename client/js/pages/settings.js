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
});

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
      document.querySelectorAll('.current-user-name').forEach((el) => (el.textContent = res.user.name));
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
