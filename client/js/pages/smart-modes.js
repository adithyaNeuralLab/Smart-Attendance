// Smart Attendance Modes (QR + GPS, RFID, Biometric Queue, Corrections & Register Signing)

document.addEventListener('DOMContentLoaded', async () => {
  await loadSubjectsIntoSelects();
  loadBiometricQueue();
  loadCorrections();
  loadSigningSessions();

  document.getElementById('qrGenForm')?.addEventListener('submit', handleGenerateQr);
  document.getElementById('rfidTapForm')?.addEventListener('submit', handleRfidTap);

  document.getElementById('biometricQueueBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bio-action]');
    if (btn) handleVerifyBiometric(btn.getAttribute('data-id'), btn.getAttribute('data-bio-action'));
  });

  document.getElementById('correctionsBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-corr-action]');
    if (btn) handleReviewCorrection(btn.getAttribute('data-id'), btn.getAttribute('data-corr-action'));
  });

  document.getElementById('signingSessionsBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sign-id]');
    if (btn) handleSignRegister(btn.getAttribute('data-sign-id'));
  });
});

async function loadSubjectsIntoSelects() {
  try {
    const res = await apiFetch('/subjects');
    const subjects = res.data || [];
    const options =
      '<option value="">-- Select Subject --</option>' +
      subjects
        .map((s) => `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (Sem ${Number(s.semester)}-${escapeHTML(s.section)})</option>`)
        .join('');
    const qrSel = document.getElementById('qrSubjectSelect');
    const rfidSel = document.getElementById('rfidSubjectSelect');
    if (qrSel) qrSel.innerHTML = options;
    if (rfidSel) rfidSel.innerHTML = options;
  } catch (err) {}
}

async function handleGenerateQr(e) {
  e.preventDefault();
  try {
    const res = await apiFetch('/attendance-modes/qr/generate', {
      method: 'POST',
      body: {
        subjectId: document.getElementById('qrSubjectSelect').value,
        expiresInMinutes: Number(document.getElementById('qrExpiryMins').value),
        radiusMeters: Number(document.getElementById('qrRadiusMeters').value),
        lat: Number(document.getElementById('qrLat').value),
        lng: Number(document.getElementById('qrLng').value),
        requireGeofence: document.getElementById('qrRequireGeo').checked
      }
    });
    const d = res.data;
    document.getElementById('qrPreviewBox').style.display = 'block';
    document.getElementById('qrCodeImage').src = d.qrDataUrl;
    document.getElementById('qrTokenText').textContent = d.tokenId;
    document.getElementById('qrExpiryText').textContent = `Valid until ${formatDateTime(d.expiresAt)} | Radius: ${d.geofence?.radiusMeters}m`;
    showToast('QR Code Generated', `Dynamic QR active for ${d.subjectCode}`, 'success');
  } catch (err) {
    showToast('QR Error', err.message, 'error');
  }
}

async function handleRfidTap(e) {
  e.preventDefault();
  try {
    const res = await apiFetch('/attendance-modes/rfid/tap', {
      method: 'POST',
      body: {
        subjectId: document.getElementById('rfidSubjectSelect').value,
        rfidUid: document.getElementById('rfidUidInput').value.trim().toUpperCase()
      }
    });
    document.getElementById('rfidLastTap').innerHTML = `<span class="badge badge-success">${escapeHTML(res.message)}</span>`;
    document.getElementById('rfidUidInput').value = '';
    showToast('RFID Recorded', res.message, 'success');
  } catch (err) {
    showToast('RFID Error', err.message, 'error');
  }
}

async function loadBiometricQueue() {
  const tbody = document.getElementById('biometricQueueBody');
  try {
    const res = await apiFetch('/attendance-modes/biometric/queue');
    const items = res.data || [];
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px; color:var(--text-muted);">No biometric check-ins in queue.</td></tr>';
      return;
    }
    tbody.innerHTML = items
      .map((item) => {
        const badge = item.status === 'Verified' ? 'badge-success' : item.status === 'Rejected' ? 'badge-danger' : 'badge-warning';
        const actions =
          item.status === 'Pending'
            ? `<button type="button" class="btn btn-success btn-sm" data-bio-action="Verified" data-id="${escapeHTML(item._id)}">Verify</button>
               <button type="button" class="btn btn-danger btn-sm" data-bio-action="Rejected" data-id="${escapeHTML(item._id)}">Reject</button>`
            : '<small style="color:var(--text-muted);">Reviewed</small>';
        return `
          <tr>
            <td><strong>${escapeHTML(item.studentId?.usn)}</strong> - ${escapeHTML(item.studentId?.name)}</td>
            <td>${escapeHTML(item.subjectId?.subjectCode)}</td>
            <td>${escapeHTML(item.dateString)}</td>
            <td><span class="badge badge-neutral">${escapeHTML(item.mode)}</span></td>
            <td>${Number(item.confidenceScore)}%</td>
            <td><span class="badge ${badge}">${escapeHTML(item.status)}</span></td>
            <td style="text-align:right; white-space:nowrap;">${actions}</td>
          </tr>`;
      })
      .join('');
  } catch (err) {}
}

async function handleVerifyBiometric(id, status) {
  try {
    await apiFetch(`/attendance-modes/biometric/${encodeURIComponent(id)}/verify`, { method: 'PUT', body: { status } });
    showToast('Biometric Updated', `Check-in ${status.toLowerCase()}.`, 'success');
    loadBiometricQueue();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadCorrections() {
  const tbody = document.getElementById('correctionsBody');
  try {
    const res = await apiFetch('/attendance-modes/corrections');
    const items = res.data || [];
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">No correction requests found.</td></tr>';
      return;
    }
    tbody.innerHTML = items
      .map((c) => {
        const badge = c.status === 'Approved' ? 'badge-success' : c.status === 'Rejected' ? 'badge-danger' : 'badge-warning';
        const actions =
          c.status === 'Pending'
            ? `<button type="button" class="btn btn-success btn-sm" data-corr-action="Approved" data-id="${escapeHTML(c._id)}">Approve</button>
               <button type="button" class="btn btn-danger btn-sm" data-corr-action="Rejected" data-id="${escapeHTML(c._id)}">Reject</button>`
            : `<small style="color:var(--text-muted);">${escapeHTML(c.reviewedBy?.name || 'Reviewed')}</small>`;
        return `
          <tr>
            <td><strong>${escapeHTML(c.studentId?.usn)}</strong> - ${escapeHTML(c.studentId?.name)}</td>
            <td>${escapeHTML(c.subjectId?.subjectCode)} (${escapeHTML(c.dateString)})</td>
            <td><span class="badge badge-neutral">${escapeHTML(c.currentStatus)} &rarr; ${escapeHTML(c.requestedStatus)}</span></td>
            <td>${escapeHTML(c.reason)}</td>
            <td><span class="badge ${badge}">${escapeHTML(c.status)}</span></td>
            <td style="text-align:right; white-space:nowrap;">${actions}</td>
          </tr>`;
      })
      .join('');
  } catch (err) {}
}

async function handleReviewCorrection(id, status) {
  try {
    await apiFetch(`/attendance-modes/corrections/${encodeURIComponent(id)}/review`, { method: 'PUT', body: { status } });
    showToast('Correction Reviewed', `Request ${status.toLowerCase()}.`, 'success');
    loadCorrections();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadSigningSessions() {
  const tbody = document.getElementById('signingSessionsBody');
  try {
    const res = await apiFetch('/attendance/sessions');
    const sessions = (res.data || []).slice(0, 15);
    tbody.innerHTML = sessions
      .map((s) => {
        const facSig = s.signedByFaculty?.signatureHash
          ? `<span class="badge badge-success" title="${escapeHTML(s.signedByFaculty.signatureHash)}">${escapeHTML(s.signedByFaculty.name)}</span>`
          : '<span class="badge badge-neutral">Unsigned</span>';
        const hodSig = s.signedByHod?.signatureHash
          ? `<span class="badge badge-success" title="${escapeHTML(s.signedByHod.signatureHash)}">${escapeHTML(s.signedByHod.name)}</span>`
          : '<span class="badge badge-neutral">Pending HoD</span>';
        return `
          <tr>
            <td><strong>${escapeHTML(s.dateString)}</strong></td>
            <td>${escapeHTML(s.subjectId?.subjectCode)} - ${escapeHTML(s.subjectId?.subjectName)}</td>
            <td>${Number(s.presentCount)} / ${Number(s.absentCount)} / ${Number(s.leaveCount)}</td>
            <td>${facSig}</td>
            <td>${hodSig}</td>
            <td style="text-align:right;">
              <button type="button" class="btn btn-primary btn-sm" data-sign-id="${escapeHTML(s._id)}">
                <i class="fas fa-signature" aria-hidden="true"></i> Sign Register
              </button>
            </td>
          </tr>`;
      })
      .join('');
  } catch (err) {}
}

async function handleSignRegister(sessionId) {
  try {
    const res = await apiFetch(`/attendance-modes/sessions/${encodeURIComponent(sessionId)}/sign`, { method: 'POST', body: {} });
    showToast('Register Signed', res.message, 'success');
    loadSigningSessions();
  } catch (err) {
    showToast('Signing Error', err.message, 'error');
  }
}
