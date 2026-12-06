// Student Dashboard Controller - Personal Analytics, Chart, Eligibility Advice & Leave Portal

let studentSubjectChart = null;
let cachedSubjectsBreakdown = [];

document.addEventListener('DOMContentLoaded', () => {
  loadStudentDashboard();
  loadMyLeaves();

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
    document.getElementById('studentSemSecPill').textContent = `Semester ${student.semester} - Section ${student.section}`;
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

    document.getElementById('cardTotalConducted').textContent = analytics.totalClassesConducted || 0;
    document.getElementById('cardClassesAttended').textContent = analytics.classesAttended || 0;
    document.getElementById('cardClassesMissed').textContent = analytics.classesMissed || 0;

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
        <td colspan="5" style="text-align:center; padding:24px; color:var(--text-muted);">
          No class attendance roll calls recorded yet.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = records
    .map((rec) => {
      const badgeClass =
        rec.status === 'Present' ? 'badge-success' : rec.status === 'Absent' ? 'badge-danger' : 'badge-leave';
      const subjCode = rec.subjectId ? escapeHTML(rec.subjectId.subjectCode) : 'Subject';
      const subjName = rec.subjectId ? escapeHTML(rec.subjectId.subjectName) : '-';

      return `
        <tr>
          <td><strong>${formatDate(rec.date)}</strong></td>
          <td><strong style="font-family:monospace; color:var(--primary-500);">${subjCode}</strong></td>
          <td>${subjName}</td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(rec.status)}</span></td>
          <td><small style="color:var(--text-muted);">${escapeHTML(rec.remarks) || '-'}</small></td>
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
      subjectSelect.innerHTML =
        '<option value="">All Subjects (Full Day)</option>' +
        subjects
          .map((s) => `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)}</option>`)
          .join('');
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
          l.status === 'Approved' ? 'badge-success' : l.status === 'Rejected' ? 'badge-danger' : 'badge-warning';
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
    await apiFetch('/leaves', {
      method: 'POST',
      body: { startDate, endDate, leaveType, subjectId, reason }
    });
    showToast('Leave Submitted', 'Your leave request has been sent to faculty for review.', 'success');
    document.getElementById('studentLeaveForm').reset();
    closeDialog('studentLeaveDialog');
    loadMyLeaves();
  } catch (err) {
    showToast('Submission Failed', err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
}
