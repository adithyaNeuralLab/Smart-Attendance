// Authentication, Session State, Shared Header & Access Control Manager

document.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('logout') === 'true' || urlParams.get('signout') === 'true') {
    try {
      const savedTheme = localStorage.getItem('color-scheme');
      const savedQueue = localStorage.getItem('offlineAttendanceQueue_v3');
      localStorage.clear();
      sessionStorage.clear();
      if (savedTheme) localStorage.setItem('color-scheme', savedTheme);
      if (savedQueue) localStorage.setItem('offlineAttendanceQueue_v3', savedQueue);
    } catch (e) {}
  }

  const path = window.location.pathname;
  const isLoginPage =
    path.endsWith('login.html') ||
    path.endsWith('student-login.html') ||
    path.endsWith('teacher-login.html') ||
    path.endsWith('parent-login.html');

  if (isLoginPage && (urlParams.get('logout') === 'true' || urlParams.get('signout') === 'true')) {
    return;
  }

  const token = getToken();
  const user = getUser();

  const homeForRole = (role) => {
    if (role === 'student') return 'student-dashboard.html';
    if (role === 'parent') return 'parent-dashboard.html';
    return 'dashboard.html';
  };

  if (isLoginPage) {
    if (token && user) {
      window.location.href = homeForRole(user.role);
    }
    return;
  }

  if (!token || !user) {
    window.location.href = 'login.html';
    return;
  }

  if (
    user.role === 'student' &&
    !path.endsWith('student-dashboard.html') &&
    !path.endsWith('settings.html') &&
    !path.endsWith('planner.html') &&
    !path.endsWith('privacy.html') &&
    !path.endsWith('communications.html')
  ) {
    window.location.href = 'student-dashboard.html';
    return;
  }

  if (
    user.role === 'parent' &&
    !path.endsWith('parent-dashboard.html') &&
    !path.endsWith('settings.html') &&
    !path.endsWith('communications.html')
  ) {
    window.location.href = 'parent-dashboard.html';
    return;
  }

  if (user.role !== 'student' && path.endsWith('student-dashboard.html')) {
    window.location.href = homeForRole(user.role);
    return;
  }

  if (user.role !== 'parent' && path.endsWith('parent-dashboard.html')) {
    window.location.href = homeForRole(user.role);
    return;
  }

  updateUserUI(user);
  applyRolePermissions(user);
  setupMobileNav();
  setupHeaderDate();
  injectHeaderThemeToggle();
  injectAiAssistantWidget();
  injectPwaUx();

  document.querySelectorAll('.logout-btn, #headerLogoutBtn, #sidebarLogoutBtn').forEach((btn) => {
    btn.addEventListener('click', handleLogout);
  });
});

function updateUserUI(user) {
  document.querySelectorAll('.current-user-name').forEach((el) => {
    el.textContent = user.name || 'User';
  });

  const roleLabels = {
    admin: 'Administrator',
    hod: 'Head of Department',
    coordinator: 'Class Coordinator',
    teacher: 'Faculty / Teacher',
    staff: 'Office Staff',
    student: 'Student',
    parent: 'Parent / Guardian'
  };

  document.querySelectorAll('.current-user-role').forEach((el) => {
    el.textContent = roleLabels[user.role] || user.role || 'User';
  });

  document.querySelectorAll('.user-avatar').forEach((el) => {
    el.textContent = getInitials(user.name, 'US');
  });
}

function applyRolePermissions(user) {
  if (user.role !== 'admin') {
    document.querySelectorAll('.admin-only').forEach((el) => {
      el.style.display = 'none';
    });
  }
  if (user.role === 'student' || user.role === 'parent') {
    document.querySelectorAll('.staff-only').forEach((el) => {
      el.style.display = 'none';
    });
  }
}

function setupMobileNav() {
  const toggleBtn = document.querySelector('.mobile-toggle');
  const sidebar = document.querySelector('.sidebar');
  if (toggleBtn && sidebar) {
    toggleBtn.addEventListener('click', () => {
      const open = sidebar.classList.toggle('mobile-open');
      toggleBtn.setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('click', (e) => {
      if (
        sidebar.classList.contains('mobile-open') &&
        !sidebar.contains(e.target) &&
        !toggleBtn.contains(e.target)
      ) {
        sidebar.classList.remove('mobile-open');
        toggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }
}

function setupHeaderDate() {
  const dateBadge = document.querySelector('.header-date-badge');
  if (dateBadge) {
    const now = new Date();
    const formatted = now.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
    dateBadge.innerHTML = `<i class="far fa-calendar-alt" aria-hidden="true"></i> <span>${escapeHTML(formatted)}</span>`;
  }
}

function injectHeaderThemeToggle() {
  const headerRight = document.querySelector('.header-right');
  if (!headerRight || headerRight.querySelector('[data-theme-toggle]')) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'theme-toggle-btn';
  btn.setAttribute('data-theme-toggle', 'true');
  btn.setAttribute('aria-label', 'Toggle color theme');

  const logoutBtn = headerRight.querySelector('.logout-btn');
  if (logoutBtn) {
    headerRight.insertBefore(btn, logoutBtn);
  } else {
    headerRight.appendChild(btn);
  }

  if (window.ThemeManager) {
    window.ThemeManager.updateThemeButtons();
  }
}

function injectAiAssistantWidget() {
  if (
    window.__aiAssistantMounted ||
    document.querySelector('script[src="js/core/ai-assistant.js"]')
  ) {
    return;
  }
  const script = document.createElement('script');
  script.src = 'js/core/ai-assistant.js';
  script.defer = true;
  document.body.appendChild(script);
}

function injectPwaUx() {
  if (window.__pwaUxMounted || document.querySelector('script[src="js/core/pwa-ux.js"]')) {
    return;
  }
  const script = document.createElement('script');
  script.src = 'js/core/pwa-ux.js';
  script.defer = true;
  document.body.appendChild(script);
}

async function handleLogout(e) {
  if (e) {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
  }

  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch (err) {}

  try {
    const savedTheme = localStorage.getItem('color-scheme');
    const savedQueue = localStorage.getItem('offlineAttendanceQueue_v3');
    removeToken();
    removeUser();
    localStorage.clear();
    sessionStorage.clear();
    if (savedTheme) localStorage.setItem('color-scheme', savedTheme);
    if (savedQueue) localStorage.setItem('offlineAttendanceQueue_v3', savedQueue);
  } catch (err) {}

  window.location.href = 'login.html?logout=true';
}

window.handleLogout = handleLogout;
window.handleTeacherLogout = handleLogout;
window.handleStudentLogout = handleLogout;
