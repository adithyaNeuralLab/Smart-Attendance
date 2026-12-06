// Portal Selection Login Gateway Controller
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

  if (urlParams.get('expired') === 'true' && typeof showToast === 'function') {
    showToast('Session Expired', 'Please sign in again to continue.', 'warning');
  }

  const token = getToken();
  const user = getUser();
  if (token && user) {
    window.location.href = user.role === 'student' ? 'student-dashboard.html' : 'dashboard.html';
  }
});
