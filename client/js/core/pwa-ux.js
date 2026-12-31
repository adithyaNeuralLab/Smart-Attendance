// PWA Install Prompt UX, Student Mobile Bottom Nav, Haptic Feedback & Low-Bandwidth Mode

(function () {
  if (window.__pwaUxMounted) return;
  window.__pwaUxMounted = true;

  const LOW_BW_KEY = 'smartAttendanceLowBandwidth_v1';
  let deferredInstallPrompt = null;

  // 1. Haptic Feedback (respects prefers-reduced-motion)
  function prefersReducedMotion() {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function vibrate(pattern) {
    if (prefersReducedMotion()) return;
    if (navigator && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch (_err) {}
    }
  }

  window.Haptics = {
    tap: () => vibrate(18),
    success: () => vibrate([18, 35, 25]),
    warn: () => vibrate([35, 45, 35])
  };

  // 2. Low-Bandwidth Mode (Skeleton Loaders, Image-Free UI, Request Batching)
  function detectSlowConnection() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return false;
    return (
      Boolean(conn.saveData) || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g'
    );
  }

  function applyLowBandwidth(enabled) {
    document.body.classList.toggle('low-bandwidth', Boolean(enabled));
    try {
      localStorage.setItem(LOW_BW_KEY, enabled ? 'true' : 'false');
    } catch (_err) {}
    window.dispatchEvent(
      new CustomEvent('lowbandwidth:changed', { detail: { enabled: Boolean(enabled) } })
    );
  }

  function isLowBandwidthEnabled() {
    try {
      const stored = localStorage.getItem(LOW_BW_KEY);
      if (stored === 'true') return true;
      if (stored === 'false') return false;
    } catch (_err) {}
    return detectSlowConnection();
  }

  function renderSkeletonRows(container, count = 4) {
    if (!container) return;
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<div class="skeleton skeleton-row" aria-hidden="true"></div>';
    }
    container.innerHTML = html;
  }

  async function fetchBatch(requests = []) {
    if (typeof window.apiFetch !== 'function') {
      throw new Error('apiFetch unavailable');
    }
    return window.apiFetch('/system/batch', {
      method: 'POST',
      body: { requests }
    });
  }

  window.LowBandwidthMode = {
    isEnabled: isLowBandwidthEnabled,
    setEnabled: applyLowBandwidth,
    toggle: () => applyLowBandwidth(!document.body.classList.contains('low-bandwidth')),
    renderSkeletonRows,
    fetchBatch
  };

  // 3. PWA Install Prompt UX
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    renderInstallBanner();
  });

  function renderInstallBanner() {
    if (!deferredInstallPrompt || document.getElementById('pwaInstallBanner')) return;
    if (window.matchMedia('(display-mode: standalone)').matches) return;

    const banner = document.createElement('div');
    banner.id = 'pwaInstallBanner';
    banner.className = 'pwa-install-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Install Smart Attendance App');
    banner.innerHTML = `
      <div style="font-size:12.5px;">
        <strong>Install Smart Attendance</strong>
        <div style="color:var(--text-muted); font-size:11.5px;">Offline queue, push alerts &amp; instant passkey unlock</div>
      </div>
      <div style="display:flex; gap:6px; flex-shrink:0;">
        <button type="button" id="pwaInstallConfirmBtn" class="btn btn-primary btn-sm">Install</button>
        <button type="button" id="pwaInstallDismissBtn" class="btn btn-secondary btn-sm" aria-label="Dismiss">&times;</button>
      </div>
    `;
    document.body.appendChild(banner);

    document.getElementById('pwaInstallConfirmBtn')?.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      window.Haptics.tap();
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch (_err) {}
      deferredInstallPrompt = null;
      banner.remove();
    });

    document.getElementById('pwaInstallDismissBtn')?.addEventListener('click', () => {
      banner.remove();
    });
  }

  // 4. Student Mobile Bottom Navigation Bar
  function mountStudentBottomNav() {
    const user = typeof window.getUser === 'function' ? window.getUser() : null;
    if (!user || user.role !== 'student') return;
    if (document.getElementById('studentBottomNav')) return;

    const page = window.location.pathname.split('/').pop() || 'student-dashboard.html';
    const items = [
      { href: 'student-dashboard.html', icon: 'fa-house', label: 'Home' },
      { href: 'planner.html', icon: 'fa-route', label: 'Planner' },
      { href: 'communications.html', icon: 'fa-bullhorn', label: 'Comms' },
      { href: 'privacy.html', icon: 'fa-user-lock', label: 'Privacy' },
      { href: 'settings.html', icon: 'fa-cog', label: 'Settings' }
    ];

    const nav = document.createElement('nav');
    nav.id = 'studentBottomNav';
    nav.className = 'mobile-bottom-nav';
    nav.setAttribute('aria-label', 'Student mobile navigation');
    nav.innerHTML = items
      .map(
        (it) =>
          `<a href="${it.href}" class="mobile-bottom-nav-item${page === it.href ? ' active' : ''}"><i class="fas ${it.icon}" aria-hidden="true"></i><span>${it.label}</span></a>`
      )
      .join('');

    document.body.classList.add('has-student-bottom-nav');
    document.body.appendChild(nav);
  }

  // 5. Low-Bandwidth Header Toggle Button
  function injectLowBandwidthToggle() {
    const headerRight = document.querySelector('.header-right');
    if (!headerRight || headerRight.querySelector('[data-low-bw-toggle]')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.setAttribute('data-low-bw-toggle', 'true');
    btn.setAttribute('title', 'Toggle Low-Bandwidth / Data Saver Mode');
    const updateLabel = () => {
      const on = document.body.classList.contains('low-bandwidth');
      btn.innerHTML = `<i class="fas fa-signal" aria-hidden="true"></i> <span>${on ? 'Lite: ON' : 'Lite'}</span>`;
    };
    updateLabel();
    btn.addEventListener('click', () => {
      window.Haptics.tap();
      window.LowBandwidthMode.toggle();
      updateLabel();
    });

    const logoutBtn = headerRight.querySelector('.logout-btn');
    if (logoutBtn) headerRight.insertBefore(btn, logoutBtn);
    else headerRight.appendChild(btn);
  }

  function init() {
    if (isLowBandwidthEnabled()) {
      document.body.classList.add('low-bandwidth');
    }
    mountStudentBottomNav();
    injectLowBandwidthToggle();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
