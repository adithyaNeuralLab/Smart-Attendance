// PWA Registration, Background Sync API, Periodic Sync & Interactive Conflict-Resolution Diff UI

(function () {
  const QUEUE_KEY = 'offlineAttendanceQueue_v3';

  function safeEsc(val) {
    if (typeof window.escapeHTML === 'function') return window.escapeHTML(val);
    return String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        if ('periodicSync' in reg) {
          try {
            const status = await navigator.permissions.query({ name: 'periodic-background-sync' });
            if (status.state === 'granted') {
              await reg.periodicSync.register('refresh-timetable', {
                minInterval: 12 * 60 * 60 * 1000
              });
            }
          } catch (_err) {}
        }
      } catch (_err) {}
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'BACKGROUND_SYNC_FLUSH') {
        syncQueue('check');
      }
    });
  }

  function getQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  function saveQueue(items) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    } catch (_e) {}
    window.dispatchEvent(
      new CustomEvent('offlinesync:queuechange', { detail: { count: items.length } })
    );
  }

  async function registerBackgroundSyncTag() {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      if ('sync' in reg) {
        await reg.sync.register('sync-offline-attendance');
      }
    } catch (_err) {}
  }

  function enqueueSession(sessionPayload) {
    const queue = getQueue();
    const clientSyncId = `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queue.push({ ...sessionPayload, clientSyncId, queuedAt: new Date().toISOString() });
    saveQueue(queue);
    registerBackgroundSyncTag();
    return clientSyncId;
  }

  function ensureConflictDialog() {
    let dialog = document.getElementById('offlineConflictDialog');
    if (dialog) return dialog;

    dialog = document.createElement('dialog');
    dialog.id = 'offlineConflictDialog';
    dialog.className = 'app-dialog';
    dialog.setAttribute('aria-labelledby', 'offlineConflictTitle');
    dialog.style.maxWidth = '720px';
    dialog.style.width = '94vw';
    dialog.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title" id="offlineConflictTitle"><i class="fas fa-code-compare" style="color:var(--warning-color);" aria-hidden="true"></i> Resolve Offline Sync Conflict</h2>
        <button type="button" class="modal-close-btn" id="closeConflictDialogBtn" aria-label="Close"><i class="fas fa-times" aria-hidden="true"></i></button>
      </div>
      <div id="offlineConflictBody" class="modal-body" style="max-height:60vh; overflow-y:auto;"></div>
      <div class="modal-footer" style="flex-wrap:wrap; gap:8px;">
        <button type="button" class="btn btn-secondary btn-sm" id="conflictKeepServerBtn">Keep Server Version</button>
        <button type="button" class="btn btn-warning btn-sm" id="conflictUseLocalBtn">Overwrite with Local Offline</button>
        <button type="button" class="btn btn-primary btn-sm" id="conflictApplyMergeBtn">Apply Custom / Smart Merge</button>
      </div>
    `;
    document.body.appendChild(dialog);
    dialog
      .querySelector('#closeConflictDialogBtn')
      ?.addEventListener('click', () => dialog.close());
    return dialog;
  }

  function showConflictResolutionModal(conflict, queueItem) {
    const dialog = ensureConflictDialog();
    const body = dialog.querySelector('#offlineConflictBody');
    const diffRows = conflict.diffRows || [];

    const rowsHtml = diffRows
      .map((r) => {
        const highlight = r.differs ? 'background:rgba(245,158,11,0.12);' : '';
        const defaultPick =
          r.localStatus === 'Present' || r.serverStatus === 'Present'
            ? 'Present'
            : r.localStatus !== 'Unmarked'
              ? r.localStatus
              : r.serverStatus;
        return `
          <tr style="${highlight}">
            <td><strong>${safeEsc(r.usn)}</strong><div style="font-size:11px; color:var(--text-muted);">${safeEsc(r.name)}</div></td>
            <td><span class="badge badge-info">${safeEsc(r.serverStatus)}</span></td>
            <td><span class="badge badge-warning">${safeEsc(r.localStatus)}</span></td>
            <td>
              <select class="form-control conflict-row-pick" data-student-id="${safeEsc(r.studentId)}" style="padding:4px 8px; font-size:12px;">
                <option value="Present"${defaultPick === 'Present' ? ' selected' : ''}>Present</option>
                <option value="Absent"${defaultPick === 'Absent' ? ' selected' : ''}>Absent</option>
                <option value="Leave"${defaultPick === 'Leave' ? ' selected' : ''}>Leave</option>
              </select>
            </td>
          </tr>
        `;
      })
      .join('');

    body.innerHTML = `
      <p style="font-size:13px; margin-bottom:10px;">
        Conflict detected for <strong>${safeEsc(conflict.subjectCode)}</strong> on <strong>${safeEsc(conflict.dateString)}</strong>
        (${Number(conflict.summary?.differingCount || 0)} student(s) differ between server and offline device).
      </p>
      <div class="table-responsive" tabindex="0">
        <table class="data-table" style="font-size:12.5px;">
          <thead><tr><th>Student</th><th>Server Status</th><th>Local Offline</th><th>Merged Pick</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    const resolveWith = async (strategy, customRecords = null) => {
      dialog.close();
      await syncSingleConflict(queueItem, strategy, customRecords);
    };

    const keepBtn = dialog.querySelector('#conflictKeepServerBtn');
    const localBtn = dialog.querySelector('#conflictUseLocalBtn');
    const mergeBtn = dialog.querySelector('#conflictApplyMergeBtn');

    keepBtn.onclick = null;
    localBtn.onclick = null;
    mergeBtn.onclick = null;

    const newKeep = keepBtn.cloneNode(true);
    const newLocal = localBtn.cloneNode(true);
    const newMerge = mergeBtn.cloneNode(true);
    keepBtn.replaceWith(newKeep);
    localBtn.replaceWith(newLocal);
    mergeBtn.replaceWith(newMerge);

    newKeep.addEventListener('click', () => resolveWith('server'));
    newLocal.addEventListener('click', () => resolveWith('local'));
    newMerge.addEventListener('click', () => {
      const picks = Array.from(dialog.querySelectorAll('.conflict-row-pick')).map((sel) => ({
        studentId: sel.dataset.studentId,
        status: sel.value
      }));
      resolveWith('merge', picks);
    });

    if (typeof dialog.showModal === 'function') dialog.showModal();
  }

  async function syncSingleConflict(queueItem, resolutionStrategy, resolvedRecords = null) {
    try {
      const payloadItem = {
        ...queueItem,
        resolutionStrategy,
        overwriteOnConflict: resolutionStrategy === 'local',
        ...(resolvedRecords ? { resolvedRecords } : {})
      };
      const res = await apiFetch('/attendance-modes/offline-sync', {
        method: 'POST',
        headers: {
          'Idempotency-Key': `resolve-${queueItem.clientSyncId}-${resolutionStrategy}-${Date.now()}`
        },
        body: { sessions: [payloadItem] }
      });
      const syncedIds = new Set((res.synced || []).map((s) => s.clientSyncId));
      if (syncedIds.has(queueItem.clientSyncId)) {
        const remaining = getQueue().filter((q) => q.clientSyncId !== queueItem.clientSyncId);
        saveQueue(remaining);
        if (typeof showToast === 'function') {
          showToast(
            'Conflict Resolved',
            `Applied '${resolutionStrategy}' strategy for ${queueItem.date || 'session'}.`,
            'success'
          );
        }
      }
      return res;
    } catch (err) {
      if (typeof showToast === 'function') showToast('Resolution Failed', err.message, 'error');
      return { synced: [], conflicts: [], error: err.message };
    }
  }

  async function syncQueue(strategyOrBool = 'check') {
    const queue = getQueue();
    if (queue.length === 0 || !navigator.onLine || !getToken())
      return { synced: [], conflicts: [] };

    const resolutionStrategy =
      strategyOrBool === true ? 'local' : strategyOrBool === false ? 'check' : strategyOrBool;

    try {
      const payload = queue.map((q) => ({
        ...q,
        overwriteOnConflict: resolutionStrategy === 'local',
        resolutionStrategy
      }));
      const batchKey = `sync-${resolutionStrategy}-${queue
        .map((q) => q.clientSyncId)
        .join('-')
        .slice(0, 95)}`;
      const res = await apiFetch('/attendance-modes/offline-sync', {
        method: 'POST',
        headers: { 'Idempotency-Key': batchKey },
        body: { sessions: payload }
      });

      const syncedIds = new Set((res.synced || []).map((s) => s.clientSyncId));
      const remaining = queue.filter((item) => !syncedIds.has(item.clientSyncId));
      saveQueue(remaining);

      if (res.synced?.length > 0 && typeof showToast === 'function') {
        showToast(
          'Offline Sync Complete',
          `Synced ${res.synced.length} offline attendance session(s).`,
          'success'
        );
      }

      if (res.conflicts?.length > 0) {
        if (typeof showToast === 'function') {
          showToast(
            'Sync Conflict Detected',
            `${res.conflicts.length} session(s) need conflict resolution.`,
            'warning'
          );
        }
        const firstConflict = res.conflicts[0];
        const matchingItem = remaining.find((q) => q.clientSyncId === firstConflict.clientSyncId);
        if (matchingItem && firstConflict.diffRows) {
          showConflictResolutionModal(firstConflict, matchingItem);
        }
      }
      return res;
    } catch (err) {
      return { synced: [], conflicts: [], error: err.message };
    }
  }

  window.addEventListener('online', () => {
    syncQueue('check');
  });

  document.addEventListener('DOMContentLoaded', () => {
    if (navigator.onLine && getQueue().length > 0) {
      setTimeout(() => syncQueue('check'), 1200);
    }
  });

  window.OfflineSyncManager = {
    getQueue,
    enqueueSession,
    syncQueue,
    syncSingleConflict,
    showConflictResolutionModal,
    clearQueue: () => saveQueue([])
  };
})();
