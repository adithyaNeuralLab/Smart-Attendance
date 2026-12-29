// Client Internationalization (i18n) Engine — English (en), Hindi (hi), Kannada (kn)
// Supports live DOM switching without page reload and automatic English fallback.

(function () {
  const SUPPORTED = ['en', 'hi', 'kn'];
  const STORAGE_KEY = 'smartAttendanceLocale_v1';
  const catalogs = {};
  let activeLocale = 'en';

  function normalizeLocale(loc) {
    const clean = String(loc || 'en')
      .trim()
      .toLowerCase()
      .slice(0, 2);
    return SUPPORTED.includes(clean) ? clean : 'en';
  }

  async function loadCatalog(locale) {
    const loc = normalizeLocale(locale);
    if (catalogs[loc]) return catalogs[loc];
    try {
      const resp = await fetch(`/locales/${loc}.json`, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      catalogs[loc] = await resp.json();
    } catch (_err) {
      catalogs[loc] = {};
    }
    return catalogs[loc];
  }

  function t(key, vars = {}) {
    const raw =
      (catalogs[activeLocale] && catalogs[activeLocale][key]) ||
      (catalogs.en && catalogs.en[key]) ||
      key;
    return String(raw).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) =>
      vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
    );
  }

  function applyTranslations(root = document) {
    document.documentElement.lang = activeLocale;

    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });

    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });

    root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria-label');
      if (key) el.setAttribute('aria-label', t(key));
    });

    root.querySelectorAll('[data-lang-switcher]').forEach((sel) => {
      if (sel.value !== activeLocale) sel.value = activeLocale;
    });
  }

  async function setLocale(locale) {
    const nextLoc = normalizeLocale(locale);
    await loadCatalog('en');
    await loadCatalog(nextLoc);
    activeLocale = nextLoc;
    try {
      localStorage.setItem(STORAGE_KEY, activeLocale);
    } catch (_err) {}
    applyTranslations(document);
    window.dispatchEvent(new CustomEvent('i18n:changed', { detail: { locale: activeLocale } }));
    return activeLocale;
  }

  async function init(preferredLocale = null) {
    let saved = preferredLocale;
    if (!saved) {
      try {
        saved = localStorage.getItem(STORAGE_KEY);
      } catch (_err) {}
    }
    const loc = normalizeLocale(saved || navigator.language || 'en');
    await setLocale(loc);

    document.querySelectorAll('[data-lang-switcher]').forEach((sel) => {
      if (sel.dataset.i18nBound === 'true') return;
      sel.dataset.i18nBound = 'true';
      sel.value = activeLocale;
      sel.addEventListener('change', (e) => {
        setLocale(e.target.value);
      });
    });

    return activeLocale;
  }

  window.I18n = {
    SUPPORTED,
    init,
    setLocale,
    getLocale: () => activeLocale,
    t,
    applyTranslations
  };
})();
