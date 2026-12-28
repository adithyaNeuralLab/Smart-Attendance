// Student Dashboard Controller - Personal Analytics, Chart, Eligibility Advice & Leave Portal

let studentSubjectChart = null;
let cachedSubjectsBreakdown = [];

document.addEventListener('DOMContentLoaded', () => {
  loadStudentDashboard();
  loadMyLeaves();
  loadStudentEngagementSection();
  loadStudentMarksPanel();

  document.getElementById('runCgpaSimBtn')?.addEventListener('click', handleSimulateCgpa);

  document.getElementById('hubLeaderboardOptIn')?.addEventListener('change', async (e) => {
    try {
      await apiFetch('/engagement/preferences', {
        method: 'PUT',
        body: { leaderboardOptIn: e.target.checked, anonymizedAlias: true }
      });
      showToast(
        'Leaderboard Updated',
        e.target.checked ? 'Joined opt-in anonymized leaderboard.' : 'Opted out of leaderboard.',
        'info'
      );
      loadStudentLeaderboardPreview();
    } catch (err) {
      e.target.checked = !e.target.checked;
      showToast('Error', err.message, 'error');
    }
  });

  const leaveForm = document.getElementById('studentLeaveForm');
  if (leaveForm) {
    leaveForm.addEventListener('submit', handleApplyLeave);
  }

  const openLeaveBtn = document.getElementById('openApplyLeaveBtn');
  if (openLeaveBtn) {
    openLeaveBtn.addEventListener('click', () => {
      const today = new Date().toISOString().slice(0, 10);
      const startInput = document.getElementById('leaveStartDate');
      const endInput = document.getElementById('leaveEndDate');
      if (startInput && !startInput.value) startInput.value = today;
      if (endInput && !endInput.value) endInput.value = today;
      openDialog('studentLeaveDialog');
    });
  }

  const printBtn = document.getElementById('printStudentSummaryBtn');
  if (printBtn) {
    printBtn.addEventListener('click', () => window.print());
  }

  document.getElementById('detectGpsBtn')?.addEventListener('click', detectStudentGps);
  document.getElementById('studentQrScanForm')?.addEventListener('submit', handleQrScan);
  document
    .getElementById('bioConsentToggle')
    ?.addEventListener('change', handleBiometricConsentToggle);
  document.getElementById('submitBiometricBtn')?.addEventListener('click', handleBiometricCheckin);
  document
    .getElementById('studentCorrectionForm')
    ?.addEventListener('submit', handleSubmitCorrection);

  document.getElementById('studentLogsTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-correct-id]');
    if (!btn) return;
    document.getElementById('corrRecordId').value = btn.dataset.correctId;
    document.getElementById('corrSummaryBox').textContent =
      btn.dataset.correctLabel || 'Selected class record';
    document.getElementById('corrReason').value = '';
    openDialog('correctionDialog');
  });

  window.addEventListener('smart-attendance:realtime', (ev) => {
    if (ev.detail?.event === 'attendance_marked' || ev.detail?.event === 'leave_updated') {
      loadStudentDashboard();
      loadMyLeaves();
    }
  });
});

window.addEventListener('themechange', () => {
  if (cachedSubjectsBreakdown.length > 0) {
    renderStudentChart(cachedSubjectsBreakdown);
  }
});

async function loadStudentDashboard() {
  try {
    const res = await apiFetch('/auth/student-dashboard');
    if (!res || !res.success) throw new Error('Could not load student dashboard');

    const { student, analytics } = res;

    document.getElementById('studentFullName').textContent = student.name;
    document.getElementById('studentUSNText').textContent = student.usn;
    document.getElementById('studentDeptPill').textContent = student.department;
    document.getElementById('studentSemSecPill').textContent =
      `Semester ${student.semester} - Section ${student.section}`;
    document.getElementById('studentAvatarText').textContent = getInitials(student.name, 'ST');

    const overallPct = analytics.overallPercentage;
    document.getElementById('heroOverallPct').textContent = `${overallPct}%`;
    document.getElementById('cardStudentOverallPct').textContent = `${overallPct}%`;

    const statusBadge = document.getElementById('heroStatusBadge');
    let badgeClass = 'badge-danger';
    if (overallPct >= 90) badgeClass = 'badge-success';
    else if (overallPct >= 75) badgeClass = 'badge-warning';

    statusBadge.className = `badge ${badgeClass}`;
    statusBadge.innerHTML = `<span class="badge-dot"></span>${escapeHTML(analytics.attendanceStatus)}`;

    const noticeBox = document.getElementById('eligibilityNoticeBox');
    noticeBox.style.display = 'flex';
    const adviceText = analytics.eligibilityAdvice?.adviceText || '';

    if (overallPct >= 75) {
      noticeBox.className = 'eligibility-alert-card eligibility-good';
      noticeBox.innerHTML = `
        <i class="fas fa-circle-check" style="font-size:20px;" aria-hidden="true"></i>
        <div>
          <strong>Attendance in Good Standing:</strong> Your overall attendance is <strong>${overallPct}%</strong> (&ge; 75% required).
          ${escapeHTML(adviceText)}
        </div>
      `;
    } else {
      noticeBox.className = 'eligibility-alert-card eligibility-warning';
      noticeBox.innerHTML = `
        <i class="fas fa-triangle-exclamation" style="font-size:20px;" aria-hidden="true"></i>
        <div>
          <strong>Attendance Alert (&lt; 75%):</strong> Your cumulative attendance is <strong style="text-decoration:underline;">${overallPct}%</strong>.
          ${escapeHTML(adviceText)}
        </div>
      `;
    }

    document.getElementById('cardTotalConducted').textContent =
      analytics.totalClassesConducted || 0;
    document.getElementById('cardClassesAttended').textContent = analytics.classesAttended || 0;
    document.getElementById('cardClassesMissed').textContent = analytics.classesMissed || 0;

    renderPredictionAndBalances(student, analytics);
    renderAcademicCalendar(analytics.calendarEvents || []);

    cachedSubjectsBreakdown = analytics.subjectsBreakdown || [];
    renderSubjectBreakdownTable(cachedSubjectsBreakdown);
    renderStudentChart(cachedSubjectsBreakdown);
    renderRecentLogsTable(analytics.recentRecords || []);
  } catch (err) {
    console.error('Failed to load student dashboard:', err);
    showToast('Dashboard Error', err.message || 'Could not load attendance details', 'error');
  }
}

function renderStudentChart(subjects) {
  const ctx = document.getElementById('studentSubjectChart');
  if (!ctx || typeof Chart === 'undefined') return;
  if (studentSubjectChart) studentSubjectChart.destroy();

  const isDark = window.ThemeManager && window.ThemeManager.getEffectiveScheme() === 'dark';
  const textColor = isDark ? '#94a3b8' : '#64748b';
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.14)' : '#f1f5f9';

  const labels = subjects.length ? subjects.map((s) => s.subjectCode) : ['No Subjects'];
  const values = subjects.length ? subjects.map((s) => s.percentage) : [0];
  const barColors = values.map((v) => (v >= 90 ? '#10b981' : v >= 75 ? '#f59e0b' : '#ef4444'));

  studentSubjectChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Attendance %',
          data: values,
          backgroundColor: barColors,
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` Attendance: ${c.raw}%` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: textColor } },
        y: {
          beginAtZero: true,
          max: 100,
          ticks: { callback: (v) => `${v}%`, color: textColor },
          grid: { color: gridColor }
        }
      }
    }
  });
}

function renderSubjectBreakdownTable(subjects) {
  const tbody = document.getElementById('studentSubjectsTableBody');
  if (!tbody) return;

  if (!subjects || subjects.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; padding:30px; color:var(--text-muted);">
          No subject attendance records found for your enrollment.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = subjects
    .map((s) => {
      const pct = s.percentage;
      let badgeClass = 'badge-danger';
      let fillClass = 'fill-danger';

      if (pct >= 90) {
        badgeClass = 'badge-success';
        fillClass = 'fill-success';
      } else if (pct >= 75) {
        badgeClass = 'badge-warning';
        fillClass = 'fill-warning';
      }

      const advice = s.eligibilityAdvice || {};
      const goalHint = advice.isEligible
        ? `<span style="color:var(--success-text); font-size:12px;">Safe margin: ${Number(advice.safeBunkMargin || 0)} class(es)</span>`
        : `<span style="color:var(--danger-text); font-size:12px; font-weight:600;">Need ${Number(advice.classesNeededForTarget || 0)} class(es) for 75%</span>`;

      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(s.subjectCode)}</strong></td>
          <td><div style="font-weight:600;">${escapeHTML(s.subjectName)}</div></td>
          <td style="text-align:center;">${Number(s.totalConducted)}</td>
          <td style="text-align:center; color:var(--success-color); font-weight:700;">${Number(s.present)}</td>
          <td style="text-align:center; color:var(--danger-color); font-weight:700;">${Number(s.absent)}</td>
          <td style="text-align:center; color:var(--leave-color); font-weight:700;">${Number(s.leave)}</td>
          <td>
            <div class="progress-container">
              <div class="progress-bar-bg">
                <div class="progress-bar-fill ${fillClass}" style="width: ${Math.min(pct, 100)}%;"></div>
              </div>
              <span class="progress-text">${pct}%</span>
            </div>
          </td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(s.status)}</span></td>
          <td>${goalHint}</td>
        </tr>
      `;
    })
    .join('');
}

function renderRecentLogsTable(records) {
  const tbody = document.getElementById('studentLogsTableBody');
  if (!tbody) return;

  if (!records || records.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">
          No class attendance roll calls recorded yet.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = records
    .map((rec) => {
      const badgeClass =
        rec.status === 'Present'
          ? 'badge-success'
          : rec.status === 'Absent'
            ? 'badge-danger'
            : 'badge-leave';
      const subjCode = rec.subjectId ? escapeHTML(rec.subjectId.subjectCode) : 'Subject';
      const subjName = rec.subjectId ? escapeHTML(rec.subjectId.subjectName) : '-';

      return `
        <tr>
          <td><strong>${formatDate(rec.date)}</strong></td>
          <td><strong style="font-family:monospace; color:var(--primary-500);">${subjCode}</strong></td>
          <td>${subjName}</td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(rec.status)}</span></td>
          <td><small style="color:var(--text-muted);">${escapeHTML(rec.remarks) || '-'}</small></td>
          <td style="text-align:right;">
            ${rec.status === 'Absent' ? `<button type="button" class="btn btn-secondary btn-sm" data-correct-id="${escapeHTML(rec._id)}" data-correct-label="${subjCode} on ${formatDate(rec.date)} (${escapeHTML(rec.status)})">Correction</button>` : '<span style="color:var(--text-muted); font-size:11px;">-</span>'}
          </td>
        </tr>
      `;
    })
    .join('');
}

async function loadMyLeaves() {
  const tbody = document.getElementById('studentLeavesBody');
  const subjectSelect = document.getElementById('leaveSubjectSelect');
  try {
    const res = await apiFetch('/leaves/my');
    const leaves = res.data || [];
    const subjects = res.subjects || [];

    if (subjectSelect) {
      const opts = subjects
        .map(
          (s) =>
            `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)}</option>`
        )
        .join('');
      subjectSelect.innerHTML = '<option value="">All Subjects (Full Day)</option>' + opts;
      const bioSelect = document.getElementById('bioSubjectSelect');
      if (bioSelect) bioSelect.innerHTML = opts || '<option value="">No Subjects</option>';
    }

    if (!tbody) return;
    if (leaves.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center; padding:24px; color:var(--text-muted);">
            You have not submitted any leave applications yet.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = leaves
      .map((l) => {
        const badgeClass =
          l.status === 'Approved'
            ? 'badge-success'
            : l.status === 'Rejected'
              ? 'badge-danger'
              : 'badge-warning';
        const subj = l.subjectId ? `${escapeHTML(l.subjectId.subjectCode)}` : 'All Subjects';
        return `
          <tr>
            <td><strong>${escapeHTML(l.startDate)}</strong> &rarr; <strong>${escapeHTML(l.endDate)}</strong></td>
            <td><span class="badge badge-neutral">${escapeHTML(l.leaveType)}</span></td>
            <td>${subj}</td>
            <td>${escapeHTML(l.reason)}</td>
            <td>
              <span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(l.status)}</span>
              ${l.reviewRemarks ? `<div style="font-size:11px; color:var(--text-muted); margin-top:4px;">${escapeHTML(l.reviewRemarks)}</div>` : ''}
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    console.error('Failed to load leaves:', err);
  }
}

async function handleApplyLeave(e) {
  e.preventDefault();
  const startDate = document.getElementById('leaveStartDate').value;
  const endDate = document.getElementById('leaveEndDate').value;
  const leaveType = document.getElementById('leaveSubjectType').value;
  const subjectId = document.getElementById('leaveSubjectSelect').value || null;
  const reason = document.getElementById('leaveReason').value.trim();

  const submitBtn = document.getElementById('submitLeaveBtn');
  submitBtn.disabled = true;

  try {
    const fileInput = document.getElementById('leaveAttachmentInput');
    let attachment = null;
    if (fileInput?.files?.length) {
      const file = fileInput.files[0];
      if (file.size > 1024 * 1024) {
        throw new Error('Attachment must be under 1 MB');
      }
      const base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      attachment = { fileName: file.name, mimeType: file.type, base64Data };
    }

    await apiFetch('/leaves', {
      method: 'POST',
      body: { startDate, endDate, leaveType, subjectId, reason, attachment }
    });
    showToast(
      'Leave Submitted',
      'Your leave request has been sent to faculty for review.',
      'success'
    );
    document.getElementById('studentLeaveForm').reset();
    closeDialog('studentLeaveDialog');
    loadMyLeaves();
    loadStudentDashboard();
  } catch (err) {
    showToast('Submission Failed', err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
}

function renderPredictionAndBalances(student, analytics) {
  const pred = analytics.prediction || {};
  const riskBadge = document.getElementById('aiRiskBadge');
  const details = document.getElementById('aiPredictionDetails');
  if (riskBadge && details) {
    riskBadge.textContent = pred.riskCategory || 'Low Risk';
    riskBadge.className = `badge ${pred.riskCategory === 'Critical Risk' ? 'badge-danger' : pred.riskCategory === 'High Risk' ? 'badge-warning' : 'badge-success'}`;
    const recs = (pred.recommendations || []).map((r) => `<li>${escapeHTML(r)}</li>`).join('');
    const factors = (pred.contributingFactors || [])
      .slice(0, 3)
      .map(
        (f) =>
          `<span class="badge ${f.delta >= 0 ? 'badge-warning' : 'badge-success'}" style="margin:2px 4px 2px 0;">${escapeHTML(f.label)}</span>`
      )
      .join('');
    details.innerHTML = `Projected end-of-term: <strong>${pred.projectedEndPercentage ?? analytics.overallPercentage}%</strong> (Threshold: ${analytics.thresholdPercentage ?? 75}%)${factors ? `<div style="margin-top:6px;">${factors}</div>` : ''}<ul style="margin:6px 0 0; padding-left:16px; color:var(--text-muted); font-size:12px;">${recs}</ul>`;
  }

  const lb = student.leaveBalances || { medical: 10, academic: 8, duty: 10, personal: 5 };
  const balEl = document.getElementById('leaveBalancesRow');
  if (balEl) {
    balEl.innerHTML = `
      <span class="badge badge-info">Med: ${lb.medical ?? 10}</span>
      <span class="badge badge-info">Acad: ${lb.academic ?? 8}</span>
      <span class="badge badge-info">Duty: ${lb.duty ?? 10}</span>
      <span class="badge badge-info">Pers: ${lb.personal ?? 5}</span>
    `;
  }

  const toggle = document.getElementById('bioConsentToggle');
  if (toggle) {
    toggle.checked = Boolean(student.biometricConsent?.consented);
  }
}

function renderAcademicCalendar(events) {
  const tbody = document.getElementById('studentCalendarBody');
  if (!tbody) return;
  if (!events.length) {
    tbody.innerHTML =
      '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No upcoming academic calendar events.</td></tr>';
    return;
  }
  tbody.innerHTML = events
    .map(
      (ev) =>
        `<tr><td><strong>${escapeHTML(ev.startDate)}</strong>${ev.endDate && ev.endDate !== ev.startDate ? ` → ${escapeHTML(ev.endDate)}` : ''}</td><td><strong>${escapeHTML(ev.title)}</strong></td><td><span class="badge badge-info">${escapeHTML(ev.eventType)}</span></td><td>${escapeHTML(ev.description || '-')}</td></tr>`
    )
    .join('');
}

let lastGpsAccuracy = null;

function detectStudentGps() {
  if (!navigator.geolocation) {
    showToast('GPS Unavailable', 'Browser geolocation unavailable; using campus defaults.', 'info');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      document.getElementById('scanLat').value = pos.coords.latitude.toFixed(6);
      document.getElementById('scanLng').value = pos.coords.longitude.toFixed(6);
      lastGpsAccuracy =
        typeof pos.coords.accuracy === 'number' ? Math.round(pos.coords.accuracy) : null;
      showToast('GPS Locked', 'Coordinates updated from device GPS.', 'success');
    },
    () =>
      showToast('GPS Denied', 'Could not read GPS location; using manual coordinates.', 'warning')
  );
}

async function handleQrScan(e) {
  e.preventDefault();
  try {
    const rawVal = document.getElementById('qrTokenInput').value.trim();
    const proximityCode = document.getElementById('scanProximityCode')?.value.trim() || '';
    const deviceInfo =
      window.DeviceBinding && typeof window.DeviceBinding.getDeviceBindingPayload === 'function'
        ? window.DeviceBinding.getDeviceBindingPayload()
        : {};

    const payload = {
      ...(rawVal.startsWith('RQR1|') ? { qrPayload: rawVal } : { tokenId: rawVal }),
      lat: Number(document.getElementById('scanLat').value),
      lng: Number(document.getElementById('scanLng').value),
      ...(lastGpsAccuracy !== null ? { gpsAccuracy: lastGpsAccuracy } : {}),
      ...(proximityCode ? { proximityCode } : {}),
      ...deviceInfo
    };

    const res = await apiFetch('/attendance-modes/qr/scan', {
      method: 'POST',
      body: payload
    });
    showToast('Attendance Marked', res.message || 'QR attendance verified!', 'success');
    document.getElementById('qrTokenInput').value = '';
    const proxEl = document.getElementById('scanProximityCode');
    if (proxEl) proxEl.value = '';
    loadStudentDashboard();
  } catch (err) {
    showToast('QR Scan Failed', err.message, 'error');
  }
}

async function handleBiometricConsentToggle(e) {
  try {
    const res = await apiFetch('/attendance-modes/biometric/consent', {
      method: 'POST',
      body: { consented: e.target.checked, method: 'Face' }
    });
    showToast('Privacy Consent Updated', res.message, 'info');
  } catch (err) {
    e.target.checked = !e.target.checked;
    showToast('Error', err.message, 'error');
  }
}

async function handleBiometricCheckin() {
  const subjectId = document.getElementById('bioSubjectSelect')?.value;
  if (!subjectId) {
    showToast('Select Subject', 'Please select a subject first.', 'warning');
    return;
  }
  try {
    const res = await apiFetch('/attendance-modes/biometric/checkin', {
      method: 'POST',
      body: { subjectId, mode: 'Face', confidenceScore: 96 }
    });
    showToast('Submitted', res.message || 'Check-in awaiting faculty verification', 'success');
  } catch (err) {
    showToast('Biometric Check-In Error', err.message, 'error');
  }
}

async function handleSubmitCorrection(e) {
  e.preventDefault();
  try {
    const res = await apiFetch('/attendance-modes/corrections', {
      method: 'POST',
      body: {
        recordId: document.getElementById('corrRecordId').value,
        requestedStatus: document.getElementById('corrRequestedStatus').value,
        reason: document.getElementById('corrReason').value.trim()
      }
    });
    closeDialog('correctionDialog');
    showToast('Correction Requested', res.message, 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadStudentEngagementSection() {
  try {
    const res = await apiFetch('/engagement/me');
    const d = res.data;
    const sumEl = document.getElementById('hubStreakSummary');
    const metaEl = document.getElementById('hubStreakMeta');
    const badgesEl = document.getElementById('hubBadgesList');
    const optInEl = document.getElementById('hubLeaderboardOptIn');

    if (sumEl && d.streaks) {
      sumEl.textContent = `${d.streaks.currentClassStreak} classes · ${d.streaks.currentDayStreak} days`;
    }
    if (metaEl && d.streaks) {
      metaEl.textContent = `Best: ${d.streaks.bestClassStreak} classes | Freezes used: ${d.streaks.streakFreezesUsed}`;
    }
    if (optInEl && d.preferences) {
      optInEl.checked = Boolean(d.preferences.leaderboardOptIn);
    }
    if (badgesEl && Array.isArray(d.badges)) {
      badgesEl.innerHTML = d.badges
        .map(
          (b) =>
            `<span class="badge ${b.earned ? 'badge-success' : 'badge-neutral'}" title="${escapeHTML(b.description)}">${escapeHTML(b.name)}</span>`
        )
        .join('');
    }
    loadStudentLeaderboardPreview();
  } catch (_err) {}
}

async function loadStudentLeaderboardPreview() {
  const el = document.getElementById('hubLeaderboardPreview');
  if (!el) return;
  try {
    const res = await apiFetch('/engagement/leaderboard');
    const items = (res.data || []).slice(0, 3);
    if (!items.length) {
      el.textContent = 'Opt in to join top positive-standing peers (anonymized by default).';
      return;
    }
    el.innerHTML = items
      .map(
        (r) =>
          `<div><strong>#${r.rank}</strong> ${escapeHTML(r.displayName)} — <strong>${Number(r.attendancePercentage)}%</strong></div>`
      )
      .join('');
  } catch (_err) {}
}

async function loadStudentMarksPanel() {
  const tbody = document.getElementById('studentMarksTableBody');
  if (!tbody) return;
  try {
    const res = await apiFetch('/marks/student/me');
    const data = res.data;

    const scaleBadge = document.getElementById('studentGradeScaleBadge');
    const sgpaBadge = document.getElementById('studentSgpaBadge');
    const cgpaBadge = document.getElementById('studentCgpaBadge');

    if (scaleBadge) scaleBadge.textContent = data.gradeScaleName || 'CBCS Grade Scale';
    if (sgpaBadge) sgpaBadge.textContent = `SGPA: ${Number(data.sgpa || 0).toFixed(2)}`;
    if (cgpaBadge) cgpaBadge.textContent = `CGPA: ${Number(data.cgpa || 0).toFixed(2)}`;

    const priorCreditsSum = (data.priorSemesters || []).reduce(
      (acc, p) => acc + (Number(p.totalCredits) || 0),
      0
    );
    const priorWeighted = (data.priorSemesters || []).reduce(
      (acc, p) => acc + (Number(p.sgpa) || 0) * (Number(p.totalCredits) || 0),
      0
    );
    const priorCgpaEl = document.getElementById('simPriorCgpa');
    const priorCredEl = document.getElementById('simPriorCredits');
    if (priorCgpaEl && priorCreditsSum > 0) {
      priorCgpaEl.value = (priorWeighted / priorCreditsSum).toFixed(2);
    }
    if (priorCredEl && priorCreditsSum > 0) {
      priorCredEl.value = String(priorCreditsSum);
    }

    const subjects = data.subjects || [];
    if (!subjects.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">No published assessments for your enrolled subjects yet.</td></tr>';
      return;
    }

    tbody.innerHTML = subjects
      .map((s) => {
        const chips = (s.entries || []).length
          ? s.entries
              .map((e) => {
                const scoreText = e.absentFlag ? 'AB' : `${Number(e.marks)}/${Number(e.maxMarks)}`;
                return `<span class="badge badge-neutral" style="margin:2px 4px 2px 0;">${escapeHTML(e.type)}: ${escapeHTML(scoreText)}</span>`;
              })
              .join('')
          : '<span style="color:var(--text-muted); font-size:12px;">Pending marks</span>';

        const gradeBadge = s.passed ? 'badge-success' : 'badge-danger';
        const bandText = s.rankBand || 'Unranked';
        const classAvgText =
          s.classAverage !== null && s.classAverage !== undefined
            ? `${Number(s.classAverage).toFixed(1)}%`
            : '--';

        return `
          <tr>
            <td>
              <strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(s.subjectCode)}</strong>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHTML(s.subjectName)} (${Number(s.credits || 4)} cr)</div>
            </td>
            <td>${chips}</td>
            <td style="text-align:center;"><strong>${Number(s.weightedPercentage || 0).toFixed(1)}%</strong></td>
            <td style="text-align:center;"><span class="badge ${gradeBadge}">${escapeHTML(s.grade || '-')} (${Number(s.gradePoint || 0)})</span></td>
            <td style="text-align:center;">${escapeHTML(classAvgText)}</td>
            <td style="text-align:center;">
              <span class="badge badge-info">${escapeHTML(bandText)}</span>
              ${s.cohortSize ? `<div style="font-size:11px; color:var(--text-muted);">Cohort: ${Number(s.cohortSize)}</div>` : ''}
            </td>
          </tr>
        `;
      })
      .join('');

    renderCgpaSimulatorInputs(subjects);
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">${escapeHTML(err.message || 'Could not load marks')}</td></tr>`;
  }
}

function renderCgpaSimulatorInputs(subjects) {
  const container = document.getElementById('cgpaSimSubjectsContainer');
  if (!container) return;
  container.innerHTML = subjects
    .map(
      (s, idx) => `
        <div style="padding:8px 10px; border-radius:8px; background:var(--surface-card); border:1px solid var(--border-color); display:flex; align-items:center; justify-content:space-between; gap:8px;">
          <div style="font-size:12px;">
            <strong style="font-family:monospace;">${escapeHTML(s.subjectCode)}</strong>
            <span style="color:var(--text-muted);">(${Number(s.credits || 4)}cr)</span>
          </div>
          <input type="number" class="form-control sim-subject-pct" data-sim-idx="${idx}" data-sim-code="${escapeHTML(s.subjectCode)}" data-sim-credits="${Number(s.credits || 4)}" min="0" max="100" step="0.5" value="${Number(s.weightedPercentage || 0).toFixed(1)}" aria-label="${escapeHTML(s.subjectCode)} projected percentage" style="width:82px; padding:4px 6px; font-size:12px;">
        </div>
      `
    )
    .join('');
}

async function handleSimulateCgpa() {
  const resultBox = document.getElementById('cgpaSimResultBox');
  const inputs = Array.from(document.querySelectorAll('.sim-subject-pct'));
  if (!inputs.length) {
    showToast('No Subjects', 'No enrolled subjects available to simulate.', 'info');
    return;
  }

  const subjects = inputs.map((inp) => ({
    subjectCode: inp.dataset.simCode,
    credits: Number(inp.dataset.simCredits) || 4,
    percentage: Math.min(100, Math.max(0, Number(inp.value) || 0))
  }));

  const priorCgpa = Number(document.getElementById('simPriorCgpa')?.value);
  const priorCredits = Number(document.getElementById('simPriorCredits')?.value);
  const priorSemesters =
    Number.isFinite(priorCgpa) && Number.isFinite(priorCredits) && priorCredits > 0
      ? [{ sgpa: priorCgpa, totalCredits: priorCredits }]
      : [];

  try {
    const res = await apiFetch('/marks/student/cgpa-simulate', {
      method: 'POST',
      body: { subjects, priorSemesters }
    });
    const out = res.data;
    if (resultBox) {
      resultBox.innerHTML = `Projected SGPA: <span style="color:var(--success-color);">${Number(out.sgpa).toFixed(2)}</span> &middot; CGPA: <span style="color:var(--primary-500);">${Number(out.cgpa).toFixed(2)}</span> (${Number(out.cumulativeCredits)} cr)`;
    }
  } catch (err) {
    showToast('Simulation Failed', err.message, 'error');
  }
}
