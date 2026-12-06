// Synchronous FOUC prevention for color-scheme before first paint
(function () {
  try {
    var stored = localStorage.getItem('color-scheme');
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (stored === 'light' || stored === 'dark') {
      if (meta) meta.setAttribute('content', stored);
      document.documentElement.setAttribute('data-theme', stored);
    } else {
      if (meta) meta.setAttribute('content', 'light dark');
      document.documentElement.removeAttribute('data-theme');
    }
  } catch (e) {}
})();
