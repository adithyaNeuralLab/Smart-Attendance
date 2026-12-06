// Theme Controller: Supports System ('light dark'), Light ('light'), and Dark ('dark')

(function () {
  const STORAGE_KEY = 'color-scheme';
  const darkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function getStoredTheme() {
    try {
      const val = localStorage.getItem(STORAGE_KEY);
      return val === 'light' || val === 'dark' ? val : 'system';
    } catch (e) {
      return 'system';
    }
  }

  function getSystemScheme() {
    return darkMedia && darkMedia.matches ? 'dark' : 'light';
  }

  function getEffectiveScheme() {
    const stored = getStoredTheme();
    return stored === 'system' ? getSystemScheme() : stored;
  }

  function applyTheme(mode) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === 'light' || mode === 'dark') {
      if (meta) meta.setAttribute('content', mode);
      document.documentElement.setAttribute('data-theme', mode);
    } else {
      if (meta) meta.setAttribute('content', 'light dark');
      document.documentElement.removeAttribute('data-theme');
    }
    updateThemeButtons();
    window.dispatchEvent(new CustomEvent('themechange', { detail: { mode, effective: getEffectiveScheme() } }));
  }

  function setTheme(mode) {
    try {
      if (mode === 'light' || mode === 'dark') {
        localStorage.setItem(STORAGE_KEY, mode);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (e) {}
    applyTheme(mode);
  }

  /**
   * Two-state comfort toggle per Modern Web Guidance:
   * flips current rendered scheme; removes override when matching system default.
   */
  function toggleTheme() {
    const currentEffective = getEffectiveScheme();
    const target = currentEffective === 'dark' ? 'light' : 'dark';
    const sys = getSystemScheme();
    if (target === sys) {
      setTheme('system');
    } else {
      setTheme(target);
    }
  }

  function updateThemeButtons() {
    const effective = getEffectiveScheme();
    const stored = getStoredTheme();
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      const isDark = effective === 'dark';
      btn.setAttribute('aria-pressed', String(isDark));
      btn.title = isDark ? 'Switch to light theme' : 'Switch to dark theme';
      btn.innerHTML = isDark
        ? '<i class="fas fa-sun" aria-hidden="true"></i> <span>Light</span>'
        : '<i class="fas fa-moon" aria-hidden="true"></i> <span>Dark</span>';
    });

    document.querySelectorAll('[data-theme-choice]').forEach((card) => {
      const choice = card.getAttribute('data-theme-choice');
      const active = choice === stored;
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', String(active));
    });
  }

  if (darkMedia && typeof darkMedia.addEventListener === 'function') {
    darkMedia.addEventListener('change', () => {
      if (getStoredTheme() === 'system') {
        updateThemeButtons();
        window.dispatchEvent(new CustomEvent('themechange', { detail: { mode: 'system', effective: getSystemScheme() } }));
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      applyTheme(getStoredTheme());
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme(getStoredTheme());
    document.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-theme-toggle]');
      if (toggleBtn) {
        e.preventDefault();
        toggleTheme();
        return;
      }
      const choiceBtn = e.target.closest('[data-theme-choice]');
      if (choiceBtn) {
        e.preventDefault();
        setTheme(choiceBtn.getAttribute('data-theme-choice') || 'system');
      }
    });
  });

  window.ThemeManager = {
    getStoredTheme,
    getEffectiveScheme,
    getSystemScheme,
    setTheme,
    toggleTheme,
    updateThemeButtons
  };
})();
