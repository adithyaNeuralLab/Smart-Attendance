// Accessible Stackable Toast Notification Manager (popover="manual" + live region)

(function () {
  function ensureContainers() {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      container.setAttribute('role', 'region');
      container.setAttribute('aria-label', 'Notifications');
      document.body.appendChild(container);
    } else if (!container.hasAttribute('role')) {
      container.setAttribute('role', 'region');
      container.setAttribute('aria-label', 'Notifications');
    }

    let liveRegion = document.getElementById('toast-live-region');
    if (!liveRegion) {
      liveRegion = document.createElement('div');
      liveRegion.id = 'toast-live-region';
      liveRegion.className = 'sr-only';
      liveRegion.setAttribute('aria-live', 'polite');
      document.body.appendChild(liveRegion);
    }
    return { container, liveRegion };
  }

  function showToast(title, message, type = 'success') {
    const { container, liveRegion } = ensureContainers();

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      toast.setAttribute('popover', 'manual');
    }

    let iconClass = 'fa-check-circle';
    if (type === 'error') iconClass = 'fa-circle-exclamation';
    else if (type === 'warning') iconClass = 'fa-triangle-exclamation';
    else if (type === 'info') iconClass = 'fa-circle-info';

    const icon = document.createElement('i');
    icon.className = `fas ${iconClass} toast-icon`;
    icon.setAttribute('aria-hidden', 'true');

    const content = document.createElement('div');
    content.className = 'toast-content';

    const titleEl = document.createElement('div');
    titleEl.className = 'toast-title';
    titleEl.textContent = String(title || '');

    const msgEl = document.createElement('div');
    msgEl.className = 'toast-message';
    msgEl.textContent = String(message || '');

    content.appendChild(titleEl);
    content.appendChild(msgEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close-btn';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';

    toast.appendChild(icon);
    toast.appendChild(content);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    // Show popover if supported
    if (typeof toast.showPopover === 'function') {
      try {
        toast.showPopover();
      } catch (e) {}
    }

    // Announce to screen readers cleanly
    liveRegion.textContent = `${title}: ${message}`;

    let dismissTimer = null;
    let isFocused = false;

    const removeToast = () => {
      clearTimeout(dismissTimer);
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(100%)';
      setTimeout(() => {
        if (typeof toast.hidePopover === 'function') {
          try {
            toast.hidePopover();
          } catch (e) {}
        }
        toast.remove();
      }, 250);
    };

    const scheduleDismiss = () => {
      clearTimeout(dismissTimer);
      dismissTimer = setTimeout(() => {
        if (!isFocused) removeToast();
      }, 4500);
    };

    closeBtn.addEventListener('click', removeToast);
    toast.addEventListener('focusin', () => {
      isFocused = true;
      clearTimeout(dismissTimer);
    });
    toast.addEventListener('focusout', () => {
      isFocused = false;
      scheduleDismiss();
    });
    toast.addEventListener('mouseenter', () => clearTimeout(dismissTimer));
    toast.addEventListener('mouseleave', scheduleDismiss);

    scheduleDismiss();
  }

  window.showToast = showToast;
})();
