// Student Privacy & On-Device Face Biometrics Dashboard Controller

document.addEventListener('DOMContentLoaded', () => {
  const user = requireAuth(['student']);
  if (!user) return;

  const videoEl = document.getElementById('enrollVideo');
  const placeholderEl = document.getElementById('enrollCameraPlaceholder');
  const startCamBtn = document.getElementById('startEnrollCamBtn');
  const captureBtn = document.getElementById('captureEnrollBtn');
  const stopCamBtn = document.getElementById('stopEnrollCamBtn');
  const lightingEl = document.getElementById('enrollLightingStatus');
  const progressEl = document.getElementById('enrollProgressText');

  let qualityTimer = null;
  let currentPrivacy = null;

  function fmtStamp(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
  }

  async function loadPrivacyDashboard() {
    try {
      const res = await apiFetch('/biometric/privacy');
      const d = res.data;
      currentPrivacy = d;

      document.getElementById('rawImagesVal').textContent = String(
        d.dataHeld?.rawImagesStored ?? 0
      );
      document.getElementById('consentStateVal').textContent = d.consent?.consented
        ? 'Granted'
        : 'Not Granted';
      document.getElementById('consentDateSub').textContent = d.consent?.consented
        ? `Consented: ${fmtStamp(d.consent.consentedAt)}`
        : d.consent?.revokedAt
          ? `Revoked: ${fmtStamp(d.consent.revokedAt)}`
          : 'Opt-in required';

      document.getElementById('enrolledStateVal').textContent = d.consent?.enrolled
        ? 'Active'
        : 'None';
      document.getElementById('encryptionInfoSub').textContent =
        d.dataHeld?.storageFormat || 'None';

      document.getElementById('campusThresholdVal').textContent =
        `${d.campusPolicy?.matchThreshold ?? 80}%`;
      document.getElementById('campusPolicySub').textContent =
        `Review queue: ${d.campusPolicy?.reviewThreshold ?? 60}%–${d.campusPolicy?.matchThreshold ?? 80}% | Retries: ${d.campusPolicy?.maxRetryAttempts ?? 3}`;

      document.getElementById('accessibilityExemptChk').checked = Boolean(
        d.consent?.accessibilityExempt
      );
      document.getElementById('accessibilityReasonInput').value =
        d.consent?.accessibilityReason || '';

      const rows = [
        ['Raw Photos / Video Frames Stored', '0 (Strictly prohibited on server & disk)'],
        [
          'Biometric Consent Status',
          d.consent?.consented ? 'Granted (Opt-In)' : 'Revoked / Not Granted'
        ],
        ['Storage Format', d.dataHeld?.storageFormat || 'None'],
        [
          'Embedding Vector Dimensions',
          d.dataHeld?.dimensions ? `${d.dataHeld.dimensions}-D float vector` : 'None'
        ],
        [
          'Enrollment Frames Averaged',
          d.dataHeld?.frameCount ? `${d.dataHeld.frameCount} frames` : '0'
        ],
        ['Model Version', d.dataHeld?.modelVersion || 'None'],
        ['Enrolled Timestamp', fmtStamp(d.consent?.enrolledAt)],
        [
          'Accessibility Camera Exemption',
          d.consent?.accessibilityExempt
            ? `Enabled (${d.consent.accessibilityReason || 'QR/RFID fallback active'})`
            : 'Disabled'
        ]
      ];

      document.getElementById('dataHeldBody').innerHTML = rows
        .map(
          ([k, v]) =>
            `<tr><td><strong>${escapeHTML(k)}</strong></td><td>${escapeHTML(String(v))}</td></tr>`
        )
        .join('');

      const checkins = d.recentCheckins || [];
      const tbody = document.getElementById('recentBiometricBody');
      if (checkins.length === 0) {
        tbody.innerHTML =
          '<tr><td colspan="6" style="text-align:center; padding:18px; color:var(--text-muted);">No biometric check-ins recorded yet.</td></tr>';
      } else {
        tbody.innerHTML = checkins
          .map((c) => {
            const cls =
              c.status === 'Verified'
                ? 'badge-success'
                : c.status === 'Rejected'
                  ? 'badge-danger'
                  : 'badge-warning';
            return `<tr>
              <td>${escapeHTML(c.dateString)}</td>
              <td>${escapeHTML(c.subjectId?.subjectCode || 'Subject')}</td>
              <td><strong>${Number(c.confidenceScore)}%</strong></td>
              <td>${c.livenessVerified ? escapeHTML(c.livenessChallengeType || 'Passed') : '—'}</td>
              <td><span class="badge ${cls}">${escapeHTML(c.status)}</span></td>
              <td style="font-size:12px; color:var(--text-muted);">${escapeHTML(c.remarks || '')}</td>
            </tr>`;
          })
          .join('');
      }
    } catch (err) {
      showToast('Load Failed', err.message, 'error');
    }
  }

  function stopCameraUi() {
    if (qualityTimer) {
      clearInterval(qualityTimer);
      qualityTimer = null;
    }
    if (window.OnDeviceFaceEngine) {
      window.OnDeviceFaceEngine.stopCamera(videoEl);
    }
    videoEl.style.display = 'none';
    placeholderEl.style.display = 'block';
    captureBtn.disabled = true;
    stopCamBtn.disabled = true;
    startCamBtn.disabled = false;
  }

  document.getElementById('grantConsentBtn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/biometric/consent', {
        method: 'POST',
        body: { consented: true }
      });
      showToast('Consent Granted', res.message, 'success');
      loadPrivacyDashboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('revokeConsentBtn')?.addEventListener('click', async () => {
    try {
      stopCameraUi();
      const res = await apiFetch('/biometric/consent', {
        method: 'POST',
        body: { consented: false }
      });
      showToast('Embedding Deleted', res.message, 'info');
      loadPrivacyDashboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('accessibilityForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/biometric/consent', {
        method: 'POST',
        body: {
          accessibilityExempt: document.getElementById('accessibilityExemptChk').checked,
          accessibilityReason: document.getElementById('accessibilityReasonInput').value.trim()
        }
      });
      showToast('Saved', res.message, 'success');
      loadPrivacyDashboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  startCamBtn?.addEventListener('click', async () => {
    if (!currentPrivacy?.consent?.consented) {
      showToast('Consent Required', 'Please grant biometric consent first.', 'warning');
      return;
    }
    try {
      progressEl.textContent = 'Starting camera...';
      await window.OnDeviceFaceEngine.startCamera(videoEl);
      placeholderEl.style.display = 'none';
      videoEl.style.display = 'block';
      startCamBtn.disabled = true;
      captureBtn.disabled = false;
      stopCamBtn.disabled = false;
      progressEl.textContent = 'Camera ready — look at the lens';

      qualityTimer = setInterval(() => {
        const q = window.OnDeviceFaceEngine.assessFrameQuality(videoEl);
        lightingEl.textContent = `Lighting: ${q.brightness}/100 | Sharpness: ${q.sharpness}/100`;
      }, 500);
    } catch (err) {
      showToast('Camera Unavailable', err.message, 'warning');
      progressEl.textContent = 'Camera unavailable — use QR/RFID fallback';
    }
  });

  stopCamBtn?.addEventListener('click', stopCameraUi);

  captureBtn?.addEventListener('click', async () => {
    captureBtn.disabled = true;
    try {
      const captured = await window.OnDeviceFaceEngine.captureEnrollmentFrames(videoEl, 4, {
        onFrame: (st) => {
          progressEl.textContent = st.message;
        }
      });

      progressEl.textContent = 'Encrypting & saving embedding...';
      const res = await apiFetch('/biometric/enroll', {
        method: 'POST',
        body: {
          embeddings: captured.embeddings,
          qualityMetrics: captured.qualityMetrics
        }
      });
      showToast('Enrolled Successfully', res.message, 'success');
      progressEl.textContent = 'Enrolled (0 raw images stored)';
      stopCameraUi();
      loadPrivacyDashboard();
    } catch (err) {
      showToast('Enrollment Error', err.message, 'error');
      progressEl.textContent = err.message;
      captureBtn.disabled = false;
    }
  });

  window.addEventListener('beforeunload', stopCameraUi);
  loadPrivacyDashboard();
});
