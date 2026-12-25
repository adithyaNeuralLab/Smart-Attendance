// Classroom Face Kiosk Mode Controller (Tablet Walk-Up, Auto-Reset, Offline-Capable)

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin', 'hod', 'coordinator', 'teacher']);
  if (!user) return;
  if (typeof populateUserProfile === 'function') populateUserProfile();

  const KIOSK_QUEUE_KEY = 'sa_offline_face_kiosk_queue_v1';
  const videoEl = document.getElementById('kioskVideo');
  const placeholderEl = document.getElementById('kioskCamPlaceholder');
  const challengeBanner = document.getElementById('kioskChallengeBanner');
  const challengeText = document.getElementById('kioskChallengeText');
  const resultBanner = document.getElementById('kioskResultBanner');
  const qualityMeter = document.getElementById('kioskQualityMeter');
  const retryMeter = document.getElementById('kioskRetryMeter');
  const subjectSelect = document.getElementById('kioskSubjectSelect');
  const usnInput = document.getElementById('kioskUsnInput');
  const startBtn = document.getElementById('startKioskBtn');
  const scanBtn = document.getElementById('scanStudentBtn');
  const stopBtn = document.getElementById('stopKioskBtn');
  const syncBtn = document.getElementById('syncKioskQueueBtn');
  const queueCountEl = document.getElementById('kioskQueueCount');
  const offlineBadge = document.getElementById('kioskOfflineBadge');
  const sessionLogEl = document.getElementById('kioskSessionLog');

  let kioskConfig = {
    matchThreshold: 80,
    reviewThreshold: 60,
    maxRetryAttempts: 3,
    minLightingScore: 30,
    requireLiveness: true
  };
  let consecutiveFailures = 0;
  let qualityInterval = null;
  let resetTimer = null;
  let sessionItems = [];

  const canEditCfg = user.role === 'admin' || user.role === 'hod';
  if (!canEditCfg) {
    document.querySelectorAll('#campusFaceConfigForm input').forEach((el) => (el.disabled = true));
    const saveBtn = document.getElementById('saveCampusFaceCfgBtn');
    if (saveBtn) saveBtn.style.display = 'none';
  }

  function getOfflineQueue() {
    try {
      const raw = localStorage.getItem(KIOSK_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  function saveOfflineQueue(items) {
    try {
      localStorage.setItem(KIOSK_QUEUE_KEY, JSON.stringify(items));
    } catch (_e) {}
    queueCountEl.textContent = String(items.length);
    syncBtn.style.display = items.length > 0 ? 'inline-flex' : 'none';
  }

  function updateOnlineState() {
    const online = navigator.onLine;
    offlineBadge.textContent = online ? 'Online' : 'Offline (Local Queue)';
    offlineBadge.className = `badge ${online ? 'badge-success' : 'badge-warning'}`;
    if (online && getOfflineQueue().length > 0) {
      syncOfflineQueue();
    }
  }

  async function syncOfflineQueue() {
    const queued = getOfflineQueue();
    if (!queued.length || !navigator.onLine) return;
    try {
      const res = await apiFetch('/biometric/kiosk/offline-sync', {
        method: 'POST',
        body: { checkins: queued }
      });
      saveOfflineQueue([]);
      showToast(
        'Kiosk Sync Complete',
        res.message || `Synced ${queued.length} check-ins.`,
        'success'
      );
    } catch (err) {
      showToast('Sync Pending', err.message, 'warning');
    }
  }

  function appendSessionLog(entry) {
    sessionItems.unshift(entry);
    sessionItems = sessionItems.slice(0, 20);
    sessionLogEl.innerHTML = sessionItems
      .map(
        (
          item
        ) => `<li style="padding:6px 0; border-bottom:1px solid var(--border-color); display:flex; justify-content:space-between; gap:8px;">
          <span><strong>${escapeHTML(item.label)}</strong></span>
          <span class="badge ${escapeHTML(item.badgeClass)}">${escapeHTML(item.status)}</span>
        </li>`
      )
      .join('');
  }

  function showResult(text, type) {
    resultBanner.style.display = 'block';
    resultBanner.textContent = text;
    resultBanner.style.background =
      type === 'success'
        ? 'rgba(16, 185, 129, 0.16)'
        : type === 'warning'
          ? 'rgba(245, 158, 11, 0.18)'
          : 'rgba(239, 68, 68, 0.16)';
  }

  function scheduleAutoReset() {
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      usnInput.value = '';
      resultBanner.style.display = 'none';
      challengeBanner.style.display = 'none';
      scanBtn.disabled = false;
    }, 3000);
  }

  async function loadSubjects() {
    try {
      const res = await apiFetch('/subjects');
      const subjects = res.data || [];
      subjectSelect.innerHTML =
        '<option value="">-- Select Subject --</option>' +
        subjects
          .map(
            (s) =>
              `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (Sem ${Number(s.semester)}-${escapeHTML(s.section)})</option>`
          )
          .join('');
    } catch (_err) {}
  }

  async function loadCampusFaceConfig() {
    try {
      const res = await apiFetch('/biometric/config');
      if (res.data) {
        kioskConfig = res.data;
        document.getElementById('cfgMatchThresh').value = kioskConfig.matchThreshold ?? 80;
        document.getElementById('cfgReviewThresh').value = kioskConfig.reviewThreshold ?? 60;
        document.getElementById('cfgMaxRetries').value = kioskConfig.maxRetryAttempts ?? 3;
        document.getElementById('cfgMinLight').value = kioskConfig.minLightingScore ?? 30;
        document.getElementById('cfgRequireLiveness').checked =
          kioskConfig.requireLiveness !== false;
        retryMeter.textContent = `Retries: ${consecutiveFailures} / ${kioskConfig.maxRetryAttempts ?? 3}`;
      }
    } catch (_err) {}
  }

  function stopKiosk() {
    if (qualityInterval) {
      clearInterval(qualityInterval);
      qualityInterval = null;
    }
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
    if (window.OnDeviceFaceEngine) window.OnDeviceFaceEngine.stopCamera(videoEl);
    videoEl.style.display = 'none';
    placeholderEl.style.display = 'block';
    challengeBanner.style.display = 'none';
    startBtn.disabled = false;
    scanBtn.disabled = true;
    stopBtn.disabled = true;
  }

  startBtn.addEventListener('click', async () => {
    if (!subjectSelect.value) {
      showToast(
        'Select Subject',
        'Choose a classroom subject before starting Kiosk Mode.',
        'warning'
      );
      return;
    }
    try {
      await window.OnDeviceFaceEngine.startCamera(videoEl);
      placeholderEl.style.display = 'none';
      videoEl.style.display = 'block';
      startBtn.disabled = true;
      scanBtn.disabled = false;
      stopBtn.disabled = false;
      consecutiveFailures = 0;
      retryMeter.textContent = `Retries: 0 / ${kioskConfig.maxRetryAttempts}`;

      qualityInterval = setInterval(() => {
        const q = window.OnDeviceFaceEngine.assessFrameQuality(videoEl);
        qualityMeter.textContent = `Lighting: ${q.brightness}/100 | Quality: ${q.ok ? 'Good' : 'Low'}`;
      }, 500);
    } catch (err) {
      showToast('Camera Error', err.message, 'error');
    }
  });

  stopBtn.addEventListener('click', stopKiosk);
  syncBtn.addEventListener('click', syncOfflineQueue);

  scanBtn.addEventListener('click', async () => {
    const subjectId = subjectSelect.value;
    if (!subjectId) return;

    if (consecutiveFailures >= (kioskConfig.maxRetryAttempts || 3)) {
      showResult('Max retries reached. Please switch to QR or RFID Smart Card fallback.', 'error');
      return;
    }

    scanBtn.disabled = true;
    resultBanner.style.display = 'none';

    try {
      const qCheck = window.OnDeviceFaceEngine.assessFrameQuality(videoEl);
      if (qCheck.brightness < (kioskConfig.minLightingScore || 30)) {
        consecutiveFailures++;
        retryMeter.textContent = `Retries: ${consecutiveFailures} / ${kioskConfig.maxRetryAttempts}`;
        showResult(
          'Lighting too dim for reliable matching. Adjust lighting or use QR/RFID.',
          'warning'
        );
        scanBtn.disabled = false;
        return;
      }

      let challengeType = 'blink';
      let livenessToken = '';

      if (navigator.onLine) {
        const chalRes = await apiFetch('/biometric/liveness/challenge', {
          method: 'POST',
          body: { mode: 'kiosk' }
        });
        challengeType = chalRes.data.challengeType;
        livenessToken = chalRes.data.livenessToken;
        challengeText.textContent = chalRes.data.instruction;
      } else {
        const localTypes = ['blink', 'turn_left', 'turn_right', 'smile'];
        challengeType = localTypes[Math.floor(Math.random() * localTypes.length)];
        challengeText.textContent = `Offline Liveness: ${challengeType.replace('_', ' ')}`;
      }
      challengeBanner.style.display = 'block';

      const capture = await window.OnDeviceFaceEngine.runLivenessAndCapture(
        videoEl,
        challengeType,
        {
          timeoutMs: 9000
        }
      );

      if (!capture.passed || !capture.embedding) {
        consecutiveFailures++;
        retryMeter.textContent = `Retries: ${consecutiveFailures} / ${kioskConfig.maxRetryAttempts}`;
        showResult('Liveness challenge not completed. Retry or switch to QR/RFID.', 'warning');
        challengeBanner.style.display = 'none';
        scanBtn.disabled = false;
        return;
      }

      if (!navigator.onLine) {
        const q = getOfflineQueue();
        q.push({
          subjectId,
          usn: usnInput.value.trim().toUpperCase(),
          date: new Date().toISOString().slice(0, 10),
          embedding: capture.embedding,
          livenessPassed: true,
          challengeType
        });
        saveOfflineQueue(q);
        consecutiveFailures = 0;
        showResult(
          'Queued offline (embedding only, 0 images). Auto-resetting for next student...',
          'warning'
        );
        appendSessionLog({
          label: usnInput.value.trim().toUpperCase() || 'Offline Student',
          status: 'Queued Offline',
          badgeClass: 'badge-warning'
        });
        scheduleAutoReset();
        return;
      }

      const res = await apiFetch('/biometric/kiosk/checkin', {
        method: 'POST',
        body: {
          subjectId,
          usn: usnInput.value.trim().toUpperCase(),
          embedding: capture.embedding,
          livenessToken,
          livenessResult: { challengeType, passed: true },
          lightingScore: capture.quality.brightness
        }
      });

      consecutiveFailures = 0;
      retryMeter.textContent = `Retries: 0 / ${kioskConfig.maxRetryAttempts}`;
      showResult(
        `${res.message} Auto-resetting in 3s...`,
        res.autoVerified ? 'success' : 'warning'
      );
      appendSessionLog({
        label: `${res.student?.usn || 'Student'} - ${res.student?.name || ''}`,
        status: res.autoVerified
          ? `Verified ${res.confidenceScore}%`
          : `Queue ${res.confidenceScore}%`,
        badgeClass: res.autoVerified ? 'badge-success' : 'badge-warning'
      });
      scheduleAutoReset();
    } catch (err) {
      consecutiveFailures++;
      retryMeter.textContent = `Retries: ${consecutiveFailures} / ${kioskConfig.maxRetryAttempts}`;
      showResult(err.message || 'Check-in failed. Try again or use QR/RFID.', 'error');
      challengeBanner.style.display = 'none';
      scanBtn.disabled = false;
    }
  });

  document.getElementById('campusFaceConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!canEditCfg) return;
    try {
      const res = await apiFetch('/biometric/config', {
        method: 'PUT',
        body: {
          matchThreshold: Number(document.getElementById('cfgMatchThresh').value),
          reviewThreshold: Number(document.getElementById('cfgReviewThresh').value),
          maxRetryAttempts: Number(document.getElementById('cfgMaxRetries').value),
          minLightingScore: Number(document.getElementById('cfgMinLight').value),
          requireLiveness: document.getElementById('cfgRequireLiveness').checked
        }
      });
      showToast('Saved', res.message, 'success');
      loadCampusFaceConfig();
    } catch (err) {
      showToast('Save Failed', err.message, 'error');
    }
  });

  window.addEventListener('online', updateOnlineState);
  window.addEventListener('offline', updateOnlineState);
  window.addEventListener('beforeunload', stopKiosk);

  saveOfflineQueue(getOfflineQueue());
  updateOnlineState();
  await Promise.all([loadSubjects(), loadCampusFaceConfig()]);
});
