// Faculty / Admin Leave Request Approval Console

let leavesCache = [];

document.addEventListener('DOMContentLoaded', () => {
  loadLeaves();

  document.getElementById('leaveStatusFilter')?.addEventListener('change', loadLeaves);

  document.getElementById('leavesTableBody')?.addEventListener('click', (e) => {
    const approveBtn = e.target.closest('[data-action="approve"]');
    if (approveBtn) {
      handleReviewLeave(approveBtn.getAttribute('data-id'), 'Approved');
      return;
    }
    const rejectBtn = e.target.closest('[data-action="reject"]');
    if (rejectBtn) {
      handleReviewLeave(rejectBtn.getAttribute('data-id'), 'Rejected');
      return;
    }
    const dlBtn = e.target.closest('[data-download-att]');
    if (dlBtn) {
      downloadLeaveAttachment(dlBtn.getAttribute('data-download-att'), dlBtn.getAttribute('data-filename'));
    }
  });
});

async function loadLeaves() {
  const tbody = document.getElementById('leavesTableBody');
  if (!tbody) return;

  const status = document.getElementById('leaveStatusFilter')?.value || '';
  const query = status ? `?status=${encodeURIComponent(status)}` : '';

  try {
    const res = await apiFetch(`/leaves${query}`);
    leavesCache = res.data || [];

    const badge = document.getElementById('leavesCountBadge');
    if (badge) badge.textContent = `${leavesCache.length} requests`;

    renderLeavesTable(leavesCache);
  } catch (err) {
    showToast('Error', err.message || 'Could not load leave requests', 'error');
  }
}

function renderLeavesTable(leaves) {
  const tbody = document.getElementById('leavesTableBody');
  if (!tbody) return;

  if (leaves.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center; padding:36px; color:var(--text-muted);">
          No leave requests match this filter.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = leaves
    .map((l) => {
      const st = l.studentId || {};
      const subj = l.subjectId ? `${escapeHTML(l.subjectId.subjectCode)}` : 'All Subjects';
      const badgeClass =
        l.status === 'Approved' ? 'badge-success' : l.status === 'Rejected' ? 'badge-danger' : 'badge-warning';

      const actionButtons =
        l.status === 'Pending'
          ? `
            <button type="button" class="btn btn-success btn-sm" data-action="approve" data-id="${escapeHTML(l._id)}">
              <i class="fas fa-check" aria-hidden="true"></i> Approve
            </button>
            <button type="button" class="btn btn-danger btn-sm" data-action="reject" data-id="${escapeHTML(l._id)}">
              <i class="fas fa-times" aria-hidden="true"></i> Reject
            </button>
          `
          : `<small style="color:var(--text-muted);">Reviewed${l.reviewedBy ? ' by ' + escapeHTML(l.reviewedBy.name) : ''}</small>`;

      const attBtn =
        l.attachment?.storageKey
          ? `<div style="margin-top:6px;"><button type="button" class="btn btn-secondary btn-sm" data-download-att="${escapeHTML(l._id)}" data-filename="${escapeHTML(l.attachment.fileName || 'document')}"><i class="fas fa-paperclip" aria-hidden="true"></i> ${escapeHTML(l.attachment.fileName || 'Document')}</button></div>`
          : '';
      const stageBadge = l.approvalStage && l.status === 'Pending' ? `<div style="margin-top:4px;"><span class="badge badge-info">Stage: ${escapeHTML(l.approvalStage)}</span></div>` : '';

      return `
        <tr>
          <td>
            <strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(st.usn || '-')}</strong>
            <div style="font-weight:600;">${escapeHTML(st.name || 'Student')}</div>
            <small style="color:var(--text-muted);">${escapeHTML(st.department || '')} Sem ${Number(st.semester || 0)}-${escapeHTML(st.section || '')}</small>
          </td>
          <td><strong>${escapeHTML(l.startDate)}</strong><br><small style="color:var(--text-muted);">to ${escapeHTML(l.endDate)}</small></td>
          <td><span class="badge badge-neutral">${escapeHTML(l.leaveType)}</span></td>
          <td>${subj}</td>
          <td style="max-width:260px;">${escapeHTML(l.reason)}${attBtn}</td>
          <td>
            <span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(l.status)}</span>
            ${stageBadge}
            ${l.reviewRemarks ? `<div style="font-size:11px; color:var(--text-muted); margin-top:4px;">${escapeHTML(l.reviewRemarks)}</div>` : ''}
          </td>
          <td style="text-align:right; white-space:nowrap;">${actionButtons}</td>
        </tr>
      `;
    })
    .join('');
}

async function handleReviewLeave(id, status) {
  const ok = await confirmDialog({
    title: `${status === 'Approved' ? 'Approve' : 'Reject'} Leave Request`,
    message: `Are you sure you want to mark this leave request as ${status}?`,
    confirmText: status === 'Approved' ? 'Approve Leave' : 'Reject Leave',
    cancelText: 'Cancel',
    destructive: status === 'Rejected'
  });
  if (!ok) return;

  try {
    await apiFetch(`/leaves/${encodeURIComponent(id)}/review`, {
      method: 'PUT',
      body: { status, reviewRemarks: `${status} via Faculty Portal` }
    });
    showToast(`Leave ${status}`, `Leave request marked as ${status}.`, 'success');
    loadLeaves();
  } catch (err) {
    showToast('Review Failed', err.message, 'error');
  }
}

async function downloadLeaveAttachment(leaveId, fileName) {
  try {
    const res = await fetch(`/api/leaves/${encodeURIComponent(leaveId)}/attachment`, {
      headers: { Authorization: `Bearer ${getToken()}` }
    });
    if (!res.ok) throw new Error('Could not download attachment');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'leave-attachment';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showToast('Download Failed', err.message, 'error');
  }
}
