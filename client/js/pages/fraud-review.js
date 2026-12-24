// Faculty / HoD / Admin Anti-Proxy Fraud Review Queue & Device Binding Approvals

document.addEventListener('DOMContentLoaded', () => {
  const user = requireAuth(['admin', 'hod', 'coordinator', 'teacher']);
  if (!user) return;
  if (typeof populateUserProfile === 'function') populateUserProfile();

  const canEditPolicy = user.role === 'admin' || user.role === 'hod';
  const statusFilter = document.getElementById('fraudStatusFilter');
  const minScoreFilter = document.getElementById('fraudMinScoreFilter');
  const alertsBody = document.getElementById('fraudAlertsBody');
  const devicesBody = document.getElementById('deviceRequestsBody');
  const policyForm = document.getElementById('fraudPolicyForm');
  const savePolicyBtn = document.getElementById('saveFraudPolicyBtn');

  let alertsCache = new Map();

  if (!canEditPolicy && policyForm) {
    policyForm.querySelectorAll('input').forEach((el) => {
      el.disabled = true;
    });
    if (savePolicyBtn) savePolicyBtn.style.display = 'none';
    const badge = document.getElementById('policyEditModeBadge');
    if (badge) badge.textContent = 'Read-Only (HoD/Admin can edit)';
  } else {
    const badge = document.getElementById('policyEditModeBadge');
    if (badge) badge.textContent = 'Editable (HoD/Admin)';
  }

  function scoreBadge(score) {
    const n = Number(score) || 0;
    const cls = n >= 70 ? 'badge-danger' : n >= 40 ? 'badge-warning' : 'badge-info';
    return `<span class="badge ${cls}" style="font-size:13px;">${n}/100</span>`;
  }

  function statusBadge(status) {
    if (status === 'confirmed') return '<span class="badge badge-danger">Confirmed</span>';
    if (status === 'dismissed') return '<span class="badge badge-secondary">Dismissed</span>';
    return '<span class="badge badge-warning">Open</span>';
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
  }

  async function loadSettings() {
    try {
      const res = await apiFetch('/fraud/settings');
      const s = res.data || {};
      document.getElementById('policyAlertThreshold').value = s.alertThreshold ?? 40;
      document.getElementById('policyMaxFacDist').value = s.maxFacultyDistanceMeters ?? 100;
      document.getElementById('policyIpWindow').value = s.ipClusterWindowSeconds ?? 5;
      document.getElementById('policyRotationSec').value = s.defaultRotationIntervalSeconds ?? 20;
      document.getElementById('policyDeviceBinding').checked = s.enforceDeviceBinding !== false;
      document.getElementById('policyProxDefault').checked = Boolean(
        s.requireProximityChallengeByDefault
      );
      document.getElementById('activeThresholdSub').textContent =
        `Threshold: ${s.alertThreshold ?? 40}/100`;
    } catch (err) {
      showToast('Policy Load Error', err.message, 'error');
    }
  }

  async function loadAlerts() {
    try {
      const qs = new URLSearchParams();
      if (statusFilter.value) qs.set('status', statusFilter.value);
      if (minScoreFilter.value) qs.set('minScore', minScoreFilter.value);

      const res = await apiFetch(`/fraud/alerts?${qs.toString()}`);
      const summary = res.summary || {};
      document.getElementById('openAlertsVal').textContent = String(summary.open || 0);
      document.getElementById('totalAlertsSub').textContent = `${summary.total || 0} total flagged`;
      document.getElementById('confirmedAlertsVal').textContent = String(summary.confirmed || 0);
      document.getElementById('dismissedAlertsVal').textContent = String(summary.dismissed || 0);
      document.getElementById('pendingDevicesVal').textContent = String(
        summary.pendingDeviceApprovals || 0
      );

      const alerts = res.data || [];
      alertsCache = new Map(alerts.map((a) => [String(a._id), a]));

      if (alerts.length === 0) {
        alertsBody.innerHTML =
          '<tr><td colspan="6" style="text-align:center; padding:18px; color:var(--text-muted);">No fraud alerts match this filter.</td></tr>';
        return;
      }

      alertsBody.innerHTML = alerts
        .map((a) => {
          const studentPills = (a.students || [])
            .map(
              (st) =>
                `<span class="badge badge-neutral" style="margin:2px;">${escapeHTML(st.usn || '')} ${escapeHTML(st.name || '')}</span>`
            )
            .join('');
          const signalPills = (a.signals || [])
            .map(
              (sig) =>
                `<div style="font-size:12px; margin-bottom:2px;"><strong>${escapeHTML(sig.label)}</strong> (+${Number(sig.weight)})</div>`
            )
            .join('');

          const actions =
            a.status === 'open'
              ? `<button type="button" class="btn btn-secondary btn-sm" data-evidence-id="${escapeHTML(String(a._id))}">Evidence</button>
                 <button type="button" class="btn btn-danger btn-sm" data-review-id="${escapeHTML(String(a._id))}" data-decision="confirmed" data-revoke="true" title="Confirm proxy and revoke attendance to Absent">Confirm &amp; Revoke</button>
                 <button type="button" class="btn btn-success btn-sm" data-review-id="${escapeHTML(String(a._id))}" data-decision="dismissed" data-revoke="false">Dismiss</button>`
              : `<button type="button" class="btn btn-secondary btn-sm" data-evidence-id="${escapeHTML(String(a._id))}">Evidence</button>
                 <div style="font-size:11px; color:var(--text-muted); margin-top:4px;">${escapeHTML(a.reviewedByName || 'Reviewed')}</div>`;

          return `<tr>
            <td>${scoreBadge(a.score)}<div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${escapeHTML(a.severity || 'medium')}</div></td>
            <td><strong>${escapeHTML(a.subjectId?.subjectCode || 'Subject')}</strong><div style="font-size:12px; color:var(--text-muted);">${escapeHTML(a.dateString || '')}</div></td>
            <td>${studentPills || '—'}</td>
            <td style="max-width:260px;">${signalPills || '—'}</td>
            <td>${statusBadge(a.status)}</td>
            <td style="text-align:right; white-space:nowrap;">${actions}</td>
          </tr>`;
        })
        .join('');
    } catch (err) {
      showToast('Load Error', err.message, 'error');
    }
  }

  async function loadDeviceRequests() {
    try {
      const res = await apiFetch('/fraud/device-requests');
      const list = res.data || [];
      if (list.length === 0) {
        devicesBody.innerHTML =
          '<tr><td colspan="6" style="text-align:center; padding:18px; color:var(--text-muted);">No pending device binding requests.</td></tr>';
        return;
      }

      devicesBody.innerHTML = list
        .map(
          (st) => `<tr>
            <td><strong>${escapeHTML(st.usn)}</strong> - ${escapeHTML(st.name)}</td>
            <td>${escapeHTML(st.department)} (Sem ${Number(st.semester)}-${escapeHTML(st.section)})</td>
            <td><code>${escapeHTML((st.boundDevice?.fingerprintHash || '').slice(0, 12) || 'None')}</code> <small>(${escapeHTML(st.boundDevice?.platform || '—')})</small></td>
            <td><code>${escapeHTML((st.pendingDeviceApproval?.fingerprintHash || '').slice(0, 12))}</code> <small>(${escapeHTML(st.pendingDeviceApproval?.platform || '—')})</small></td>
            <td style="font-size:12px;">${escapeHTML(fmtTime(st.pendingDeviceApproval?.requestedAt))}</td>
            <td style="text-align:right; white-space:nowrap;">
              <button type="button" class="btn btn-success btn-sm" data-dev-id="${escapeHTML(String(st._id))}" data-dev-decision="approve">Approve</button>
              <button type="button" class="btn btn-danger btn-sm" data-dev-id="${escapeHTML(String(st._id))}" data-dev-decision="reject">Reject</button>
            </td>
          </tr>`
        )
        .join('');
    } catch (err) {
      showToast('Device Queue Error', err.message, 'error');
    }
  }

  function showEvidenceModal(alertId) {
    const a = alertsCache.get(String(alertId));
    if (!a) return;
    const body = document.getElementById('evidenceDialogBody');
    const footer = document.getElementById('evidenceDialogFooter');

    const signalsHtml = (a.signals || [])
      .map(
        (s) => `<li style="margin-bottom:8px;">
          <strong>${escapeHTML(s.label)}</strong> (<code>${escapeHTML(s.code)}</code>, +${Number(s.weight)} pts)<br>
          <span style="color:var(--text-muted);">${escapeHTML(s.details || '')}</span>
        </li>`
      )
      .join('');

    body.innerHTML = `
      <div style="margin-bottom:12px;">
        <strong>Score:</strong> ${Number(a.score)}/100 (Threshold: ${Number(a.thresholdUsed || 40)}) &nbsp;|&nbsp;
        <strong>Status:</strong> ${escapeHTML(a.status)} &nbsp;|&nbsp;
        <strong>Date:</strong> ${escapeHTML(a.dateString)}
      </div>
      <div style="margin-bottom:12px;">
        <strong>Students (${(a.students || []).length}):</strong>
        ${(a.students || []).map((st) => `${escapeHTML(st.usn)} (${escapeHTML(st.name)})`).join(', ')}
      </div>
      <div style="margin-bottom:12px;">
        <strong>Triggered Fraud Signals:</strong>
        <ul style="margin:6px 0 0; padding-left:18px;">${signalsHtml}</ul>
      </div>
      <div>
        <strong>Forensic Telemetry Snapshot:</strong>
        <pre style="background:var(--surface-subtle); padding:10px; border-radius:8px; overflow:auto; font-size:12px;">${escapeHTML(JSON.stringify(a.evidence || {}, null, 2))}</pre>
      </div>
    `;

    footer.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" data-close-dialog="evidenceDialog">Close</button>`;
    if (typeof openDialog === 'function') openDialog('evidenceDialog');
  }

  async function handleReviewAlert(id, status, markAbsent) {
    try {
      const res = await apiFetch(`/fraud/alerts/${encodeURIComponent(id)}/review`, {
        method: 'PUT',
        body: {
          status,
          markAbsent,
          reviewNotes:
            status === 'confirmed'
              ? markAbsent
                ? 'Confirmed proxy via fraud review queue; attendance revoked to Absent.'
                : 'Confirmed proxy warning issued.'
              : 'Dismissed as false positive after faculty verification.'
        }
      });
      showToast('Alert Updated', res.message || `Alert marked ${status}.`, 'success');
      loadAlerts();
    } catch (err) {
      showToast('Review Error', err.message, 'error');
    }
  }

  alertsBody.addEventListener('click', (e) => {
    const evBtn = e.target.closest('[data-evidence-id]');
    if (evBtn) {
      showEvidenceModal(evBtn.getAttribute('data-evidence-id'));
      return;
    }
    const revBtn = e.target.closest('[data-review-id]');
    if (revBtn) {
      handleReviewAlert(
        revBtn.getAttribute('data-review-id'),
        revBtn.getAttribute('data-decision'),
        revBtn.getAttribute('data-revoke') === 'true'
      );
    }
  });

  devicesBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-dev-id]');
    if (!btn) return;
    const studentId = btn.getAttribute('data-dev-id');
    const decision = btn.getAttribute('data-dev-decision');
    try {
      const res = await apiFetch(`/fraud/device-requests/${encodeURIComponent(studentId)}/review`, {
        method: 'PUT',
        body: { decision }
      });
      showToast('Device Request Updated', res.message, 'success');
      loadDeviceRequests();
      loadAlerts();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  policyForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!canEditPolicy) return;
    try {
      await apiFetch('/fraud/settings', {
        method: 'PUT',
        body: {
          alertThreshold: Number(document.getElementById('policyAlertThreshold').value),
          maxFacultyDistanceMeters: Number(document.getElementById('policyMaxFacDist').value),
          ipClusterWindowSeconds: Number(document.getElementById('policyIpWindow').value),
          defaultRotationIntervalSeconds: Number(
            document.getElementById('policyRotationSec').value
          ),
          enforceDeviceBinding: document.getElementById('policyDeviceBinding').checked,
          requireProximityChallengeByDefault: document.getElementById('policyProxDefault').checked
        }
      });
      showToast('Policy Saved', 'Anti-proxy fraud thresholds updated.', 'success');
      loadSettings();
    } catch (err) {
      showToast('Save Error', err.message, 'error');
    }
  });

  statusFilter.addEventListener('change', loadAlerts);
  minScoreFilter.addEventListener('change', loadAlerts);
  document.getElementById('refreshFraudBtn')?.addEventListener('click', () => {
    loadSettings();
    loadAlerts();
    loadDeviceRequests();
  });

  loadSettings();
  loadAlerts();
  loadDeviceRequests();
});
