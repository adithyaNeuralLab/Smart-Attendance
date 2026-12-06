// Admin Security & Activity Audit Log Controller

document.addEventListener('DOMContentLoaded', () => {
  const user = getUser();
  if (!user || user.role !== 'admin') {
    window.location.href = 'dashboard.html';
    return;
  }

  loadAuditLogs();
  document.getElementById('auditRoleFilter')?.addEventListener('change', loadAuditLogs);
  document.getElementById('refreshAuditBtn')?.addEventListener('click', loadAuditLogs);
});

async function loadAuditLogs() {
  const tbody = document.getElementById('auditLogsBody');
  if (!tbody) return;

  const role = document.getElementById('auditRoleFilter')?.value || '';
  const query = role ? `?role=${encodeURIComponent(role)}` : '';

  try {
    const res = await apiFetch(`/audit${query}`);
    const logs = res.data || [];

    const badge = document.getElementById('auditCountBadge');
    if (badge) badge.textContent = `${logs.length} events`;

    if (logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:30px; color:var(--text-muted);">No audit logs found.</td></tr>';
      return;
    }

    tbody.innerHTML = logs
      .map(
        (log) => `
      <tr>
        <td><small>${formatDateTime(log.createdAt)}</small></td>
        <td>
          <strong>${escapeHTML(log.actorName)}</strong>
          ${log.actorIdentifier ? `<div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(log.actorIdentifier)}</div>` : ''}
        </td>
        <td><span class="badge badge-neutral">${escapeHTML(log.actorRole)}</span></td>
        <td><code style="font-size:12px;">${escapeHTML(log.action)}</code></td>
        <td>${escapeHTML(log.details)}</td>
        <td><small style="font-family:monospace; color:var(--text-muted);">${escapeHTML(log.ipAddress)}</small></td>
      </tr>`
      )
      .join('');
  } catch (err) {
    showToast('Audit Load Error', err.message, 'error');
  }
}
