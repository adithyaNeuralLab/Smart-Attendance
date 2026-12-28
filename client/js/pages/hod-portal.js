// Head of Department (HoD) Portal Controller

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin', 'hod']);
  if (!user) return;
  populateUserProfile(user);

  const deptSelect = document.getElementById('hodDeptSelect');
  if (user.role === 'hod' && user.department && deptSelect) {
    deptSelect.value = user.department;
    deptSelect.disabled = true;
  }

  deptSelect?.addEventListener('change', () => {
    loadHodDashboard();
    loadWeeklyHodBrief();
  });

  document.getElementById('refreshHodBriefBtn')?.addEventListener('click', loadWeeklyHodBrief);
  document.getElementById('copyHodBriefBtn')?.addEventListener('click', async () => {
    const text = document.getElementById('hodWeeklyBriefBody')?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied', 'Weekly HoD Brief copied to clipboard.', 'success');
    } catch (_err) {
      showToast('Copy Unavailable', 'Select and copy the brief text manually.', 'info');
    }
  });

  document.getElementById('hodUnsignedBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-sign-session]');
    if (!btn) return;
    try {
      const res = await apiFetch(`/attendance-modes/sessions/${btn.dataset.signSession}/sign`, {
        method: 'POST',
        body: {}
      });
      showToast('Signed', res.message || 'Register countersigned', 'success');
      await loadHodDashboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('hodLeavesBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-leave-action]');
    if (!btn) return;
    try {
      const status = btn.dataset.leaveAction;
      const res = await apiFetch(`/leaves/${btn.dataset.leaveId}/review`, {
        method: 'PUT',
        body: { status, reviewRemarks: `HoD ${status} via Departmental Portal` }
      });
      showToast('Leave Updated', res.message || `Leave ${status}`, 'success');
      await loadHodDashboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  await Promise.all([loadHodDashboard(), loadWeeklyHodBrief()]);
});

async function loadWeeklyHodBrief() {
  const box = document.getElementById('hodWeeklyBriefBody');
  if (!box) return;
  try {
    const dept = document.getElementById('hodDeptSelect')?.value || '';
    const res = await apiFetch(
      `/ai/summaries/hod-weekly${dept ? `?department=${encodeURIComponent(dept)}` : ''}`
    );
    box.textContent = res.data?.narrative || 'No brief available.';
  } catch (err) {
    box.textContent = `Could not generate brief: ${err.message}`;
  }
}

async function loadHodDashboard() {
  try {
    const dept = document.getElementById('hodDeptSelect')?.value || '';
    const res = await apiFetch(
      `/insights/hod-portal${dept ? `?department=${encodeURIComponent(dept)}` : ''}`
    );

    document.getElementById('hodDeptSubtitle').textContent =
      `${res.department} — Register Countersigning, Faculty Activity & Leave Oversight`;
    const m = res.metrics || {};
    document.getElementById('hodTotalStudents').textContent = m.totalStudents ?? 0;
    document.getElementById('hodTotalFaculty').textContent = m.totalFaculty ?? 0;
    document.getElementById('hodTotalSubjects').textContent = m.totalSubjects ?? 0;
    document.getElementById('hodRecentSessions').textContent = m.recentSessionsCount ?? 0;
    document.getElementById('hodUnsignedCount').textContent = m.unsignedRegistersCount ?? 0;
    document.getElementById('hodPendingLeaves').textContent = m.pendingLeavesCount ?? 0;

    renderUnsigned(res.unsignedRegisters || []);
    renderHodLeaves(res.pendingLeaves || []);
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

function renderUnsigned(sessions) {
  const tbody = document.getElementById('hodUnsignedBody');
  if (!tbody) return;
  if (!sessions.length) {
    tbody.innerHTML =
      '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">All departmental registers are countersigned!</td></tr>';
    return;
  }
  tbody.innerHTML = sessions
    .map((s) => {
      const subj = s.subjectId
        ? `${s.subjectId.subjectCode} - ${s.subjectId.subjectName}`
        : 'Subject';
      const facSigned = s.signedByFaculty?.signedAt
        ? `<span class="badge badge-success">${escapeHTML(s.signedByFaculty.signerName)}</span>`
        : '<span class="badge badge-warning">Not signed</span>';
      return `
        <tr>
          <td><strong>${escapeHTML(s.dateString)}</strong></td>
          <td>${escapeHTML(subj)}</td>
          <td>${escapeHTML(s.markedBy?.name || 'Faculty')}</td>
          <td>${s.presentCount}P / ${s.absentCount}A / ${s.leaveCount}L</td>
          <td>${facSigned}</td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-primary btn-sm" data-sign-session="${escapeHTML(s._id)}">
              <i class="fas fa-file-signature" aria-hidden="true"></i> Countersign (SHA-256)
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderHodLeaves(leaves) {
  const tbody = document.getElementById('hodLeavesBody');
  if (!tbody) return;
  if (!leaves.length) {
    tbody.innerHTML =
      '<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--text-muted);">No pending leaves in this department.</td></tr>';
    return;
  }
  tbody.innerHTML = leaves
    .map((l) => {
      const st = l.studentId ? `${l.studentId.name} (${l.studentId.usn})` : 'Student';
      return `
        <tr>
          <td><strong>${escapeHTML(st)}</strong><br><small style="color:var(--text-muted);">Sem ${l.studentId?.semester || ''} ${escapeHTML(l.studentId?.section || '')}</small></td>
          <td><strong>${escapeHTML(l.leaveType)}</strong><br><small>${escapeHTML(l.startDate)} → ${escapeHTML(l.endDate)}</small></td>
          <td><span class="badge badge-info">${escapeHTML(l.approvalStage || 'FacultyPending')}</span></td>
          <td style="font-size:12px;">${escapeHTML(l.reason)}</td>
          <td style="text-align:right;">
            <div style="display:inline-flex; gap:6px;">
              <button type="button" class="btn btn-success btn-sm" data-leave-action="Approved" data-leave-id="${escapeHTML(l._id)}">Approve</button>
              <button type="button" class="btn btn-danger btn-sm" data-leave-action="Rejected" data-leave-id="${escapeHTML(l._id)}">Reject</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}
