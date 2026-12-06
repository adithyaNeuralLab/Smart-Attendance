// Real-Time Server-Sent Events (SSE) Dashboard & Notification Client

(function () {
  let eventSource = null;

  async function connectRealtime() {
    if (!getToken() || !getUser()) return;
    try {
      const res = await apiFetch('/realtime/ticket', { method: 'POST' });
      if (!res || !res.ticket) return;

      eventSource = new EventSource(`/api/realtime/stream?ticket=${encodeURIComponent(res.ticket)}`);

      eventSource.addEventListener('attendance_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          window.dispatchEvent(new CustomEvent('realtime:attendance', { detail: data.payload }));
        } catch (e) {}
      });

      eventSource.addEventListener('leave_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          window.dispatchEvent(new CustomEvent('realtime:leave', { detail: data.payload }));
        } catch (e) {}
      });

      eventSource.addEventListener('notification', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.payload && typeof showToast === 'function') {
            showToast(data.payload.title || 'Notification', data.payload.message || '', 'info');
          }
          window.dispatchEvent(new CustomEvent('realtime:notification', { detail: data.payload }));
        } catch (e) {}
      });

      eventSource.onerror = () => {
        if (eventSource) {
          eventSource.close();
          eventSource = null;
        }
      };
    } catch (e) {}
  }

  document.addEventListener('DOMContentLoaded', () => {
    const p = window.location.pathname;
    if (!p.endsWith('login.html') && !p.endsWith('student-login.html') && !p.endsWith('teacher-login.html') && !p.endsWith('parent-login.html')) {
      setTimeout(connectRealtime, 600);
    }
  });
})();
