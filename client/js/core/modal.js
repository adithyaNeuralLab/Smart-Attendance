// Native <dialog> Modal & Confirmation Utilities

(function () {
  function setupLightDismissFallback(dialog) {
    if (!dialog || dialog.dataset.lightDismissBound === 'true') return;
    dialog.dataset.lightDismissBound = 'true';

    // Progressive fallback where closedby="any" isn't supported
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e) && dialog.getAttribute('closedby') === 'any') {
          dialog.close('');
        }
      });
    }
  }

  function openDialog(dialogOrId) {
    const dialog = typeof dialogOrId === 'string' ? document.getElementById(dialogOrId) : dialogOrId;
    if (!dialog) return;
    setupLightDismissFallback(dialog);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function closeDialog(dialogOrId, returnValue = '') {
    const dialog = typeof dialogOrId === 'string' ? document.getElementById(dialogOrId) : dialogOrId;
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close(returnValue);
    } else {
      dialog.removeAttribute('open');
    }
    dialog.returnValue = '';
  }

  /**
   * Accessible Promise-based confirmation dialog using native <dialog>
   * Safe action (Cancel) receives initial autofocus for destructive prompts.
   */
  function confirmDialog({
    title = 'Confirm Action',
    message = 'Are you sure you want to proceed?',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    destructive = false
  }) {
    return new Promise((resolve) => {
      let dialog = document.getElementById('globalConfirmDialog');
      if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'globalConfirmDialog';
        dialog.className = 'app-dialog';
        dialog.setAttribute('aria-labelledby', 'globalConfirmTitle');
        dialog.setAttribute('closedby', 'any');
        document.body.appendChild(dialog);
        setupLightDismissFallback(dialog);
      }

      const iconClass = destructive ? 'fa-triangle-exclamation' : 'fa-circle-question';
      const iconColor = destructive ? 'var(--danger-color)' : 'var(--primary-500)';
      const confirmBtnClass = destructive ? 'btn btn-danger' : 'btn btn-primary';

      dialog.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title" id="globalConfirmTitle">
            <i class="fas ${iconClass}" style="color:${iconColor};" aria-hidden="true"></i>
            <span>${escapeHTML(title)}</span>
          </h2>
          <button type="button" class="modal-close-btn" data-confirm-cancel aria-label="Close confirmation">
            <i class="fas fa-times" aria-hidden="true"></i>
          </button>
        </div>
        <div class="modal-body">
          <p style="font-size:14px; color:var(--text-main); white-space:pre-line; line-height:1.6;">${escapeHTML(message)}</p>
        </div>
        <form method="dialog" class="modal-footer">
          <button type="submit" value="cancel" class="btn btn-secondary" autofocus>${escapeHTML(cancelText)}</button>
          <button type="submit" value="confirm" class="${confirmBtnClass}">${escapeHTML(confirmText)}</button>
        </form>
      `;

      const cancelCloseBtn = dialog.querySelector('[data-confirm-cancel]');
      if (cancelCloseBtn) {
        cancelCloseBtn.addEventListener('click', () => closeDialog(dialog, 'cancel'));
      }

      const onClose = () => {
        const confirmed = dialog.returnValue === 'confirm';
        dialog.returnValue = '';
        dialog.removeEventListener('close', onClose);
        resolve(confirmed);
      };

      dialog.addEventListener('close', onClose);
      openDialog(dialog);
    });
  }

  // Bind declarative [data-close-dialog="id"] buttons globally
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-dialog]');
    if (closeBtn) {
      const targetId = closeBtn.getAttribute('data-close-dialog');
      closeDialog(targetId);
    }
  });

  window.openDialog = openDialog;
  window.closeDialog = closeDialog;
  window.confirmDialog = confirmDialog;
})();
