// PWA Registration & Offline Attendance Queue + Automatic Sync Manager

(function () {
  const QUEUE_KEY = 'offlineAttendanceQueue_v3';

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  function getQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveQueue(items) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('offlinesync:queuechange', { detail: { count: items.length } }));
  }

  function enqueueSession(sessionPayload) {
    const queue = getQueue();
    const clientSyncId = `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queue.push({ ...sessionPayload, clientSyncId, queuedAt: new Date().toISOString() });
    saveQueue(queue);
    return clientSyncId;
  }

  async function syncQueue(overwriteOnConflict = false) {
    const queue = getQueue();
    if (queue.length === 0 || !navigator.onLine || !getToken()) return { synced: [], conflicts: [] };

    try {
      const payload = queue.map((q) => ({ ...q, overwriteOnConflict }));
      const batchKey = `sync-${queue.map((q) => q.clientSyncId).join('-').slice(0, 110)}`;
      const res = await apiFetch('/attendance-modes/offline-sync', {
        method: 'POST',
        headers: { 'Idempotency-Key': batchKey },
        body: { sessions: payload }
      });

      const syncedIds = new Set((res.synced || []).map((s) => s.clientSyncId));
      const remaining = queue.filter((item) => !syncedIds.has(item.clientSyncId));
      saveQueue(remaining);

      if (res.synced?.length > 0 && typeof showToast === 'function') {
        showToast('Offline Sync Complete', `Synced ${res.synced.length} offline attendance session(s).`, 'success');
      }
      if (res.conflicts?.length > 0 && typeof showToast === 'function') {
        showToast('Sync Conflict Detected', `${res.conflicts.length} session(s) already exist on server.`, 'warning');
      }
      return res;
    } catch (err) {
      return { synced: [], conflicts: [], error: err.message };
    }
  }

  window.addEventListener('online', () => {
    syncQueue(false);
  });

  document.addEventListener('DOMContentLoaded', () => {
    if (navigator.onLine && getQueue().length > 0) {
      setTimeout(() => syncQueue(false), 1200);
    }
  });

  window.OfflineSyncManager = {
    getQueue,
    enqueueSession,
    syncQueue,
    clearQueue: () => saveQueue([])
  };
})();
