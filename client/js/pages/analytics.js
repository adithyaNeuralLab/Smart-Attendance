// Attendance Analytics Controller

let analyticsDataCache = [];

document.addEventListener('DOMContentLoaded', async () => {
  await loadSubjectsFilter();
  await loadAnalytics();

  document.getElementById('analyticsSearch')?.addEventListener(
    'input',
    debounce(() => loadAnalytics(), 280)
  );

  [
    'analyticsSubject',
    'analyticsDept',
    'analyticsSem',
    'analyticsSec',
    'analyticsStatus',
    'analyticsStartDate',
    'analyticsEndDate'
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', loadAnalytics);
  });

  document.getElementById('resetAnalyticsFiltersBtn')?.addEventListener('click', resetAnalyticsFilters);

  document.getElementById('analyticsTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="report"]');
    if (btn) viewStudentReport(btn.getAttribute('data-id'));
  });
});

async function loadSubjectsFilter() {
  try {
    const res = await apiFetch('/subjects');
    const subjects = res.data || [];
    const select = document.getElementById('analyticsSubject');
    if (!select) return;

    select.innerHTML =
      '<option value="">All Subjects (Overall)</option>' +
      subjects
        .map((s) => `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)}</option>`)
        .join('');
  } catch (err) {
    console.error('Failed to load subjects for analytics:', err);
  }
}

async function loadAnalytics() {
  const tbody = document.getElementById('analyticsTableBody');
  if (!tbody) return;

  const params = new URLSearchParams();
  const map = {
    search: 'analyticsSearch',
    subjectId: 'analyticsSubject',
    department: 'analyticsDept',
    semester: 'analyticsSem',
    section: 'analyticsSec',
    status: 'analyticsStatus',
    startDate: 'analyticsStartDate',
    endDate: 'analyticsEndDate'
  };

  Object.entries(map).forEach(([key, id]) => {
    const val = document.getElementById(id)?.value;
    if (val) params.append(key, val);
  });

  try {
    const res = await apiFetch(`/analytics/students?${params.toString()}`);
    analyticsDataCache = res.data || [];

    const badge = document.getElementById('analyticsCountBadge');
    if (badge) badge.textContent = `${analyticsDataCache.length} students`;

    renderAnalyticsTable(analyticsDataCache);
  } catch (err) {
    console.error('Failed to load analytics:', err);
    showToast('Error', err.message || 'Could not calculate analytics', 'error');
    tbody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align:center; padding:30px; color:var(--danger-color);">
          <i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Failed to compute analytics.
        </td>
      </tr>
    `;
  }
}

function renderAnalyticsTable(data) {
  const tbody = document.getElementById('analyticsTableBody');
  if (!tbody) return;

  if (data.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align:center; padding:40px; color:var(--text-muted);">
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fas fa-chart-line" aria-hidden="true"></i></div>
            <h4>No Analytics Records Found</h4>
            <p>Try adjusting your search criteria or date filters.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = data
    .map((st) => {
      const pct = st.attendancePercentage;
      let badgeClass = 'badge-danger';
      let fillClass = 'fill-danger';
      let isWarning = false;

      if (pct >= 90) {
        badgeClass = 'badge-success';
        fillClass = 'fill-success';
      } else if (pct >= 75) {
        badgeClass = 'badge-warning';
        fillClass = 'fill-warning';
      } else {
        isWarning = true;
      }

      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace; font-size:13px;">${escapeHTML(st.usn)}</strong></td>
          <td>
            <div style="font-weight:600; display:flex; align-items:center; gap:6px;">
              ${escapeHTML(st.name)}
              ${isWarning ? '<i class="fas fa-triangle-exclamation" style="color:var(--danger-color); font-size:12px;" title="Low Attendance Alert (< 75%)"></i>' : ''}
            </div>
          </td>
          <td><span class="badge badge-neutral">${escapeHTML((st.department || '').substring(0, 4))} (Sem ${Number(st.semester)}-${escapeHTML(st.section)})</span></td>
          <td style="text-align:center;"><strong>${Number(st.totalEligible)}</strong></td>
          <td style="text-align:center; color:var(--success-color); font-weight:700;">${Number(st.classesAttended)}</td>
          <td style="text-align:center; color:var(--danger-color); font-weight:700;">${Number(st.classesAbsent)}</td>
          <td style="text-align:center; color:var(--leave-color); font-weight:700;">${Number(st.approvedLeaveCount)}</td>
          <td>
            <div class="progress-container">
              <div class="progress-bar-bg">
                <div class="progress-bar-fill ${fillClass}" style="width: ${Math.min(pct, 100)}%;"></div>
              </div>
              <span class="progress-text">${pct}%</span>
            </div>
          </td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(st.status)}</span></td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="report" data-id="${escapeHTML(st._id)}" title="Detailed Report">
              <i class="fas fa-file-lines" aria-hidden="true"></i> Report
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetAnalyticsFilters() {
  [
    'analyticsSearch',
    'analyticsSubject',
    'analyticsDept',
    'analyticsSem',
    'analyticsSec',
    'analyticsStatus',
    'analyticsStartDate',
    'analyticsEndDate'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  loadAnalytics();
}

async function viewStudentReport(studentId) {
  const title = document.getElementById('analyticsDetailTitle');
  const body = document.getElementById('analyticsDetailBody');

  openDialog('analyticsDetailDialog');
  body.innerHTML = '<div style="text-align:center; padding:30px;"><span class="spinner"></span><p>Loading analytics...</p></div>';

  try {
    const res = await apiFetch(`/students/${encodeURIComponent(studentId)}`);
    const student = res.data;
    const a = student.analytics;

    title.textContent = `Attendance Report: ${student.name} (${student.usn})`;
    const badgeClass =
      a.overallPercentage >= 90 ? 'badge-success' : a.overallPercentage >= 75 ? 'badge-warning' : 'badge-danger';

    body.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; background:var(--surface-subtle); padding:16px; border-radius:10px; border:1px solid var(--border-color); margin-bottom:18px;">
        <div>
          <h4 style="font-size:16px; font-weight:700;">${escapeHTML(student.name)}</h4>
          <p style="color:var(--text-muted); font-size:13px;">USN: ${escapeHTML(student.usn)} | ${escapeHTML(student.department)} (Sem ${Number(student.semester)} - Section ${escapeHTML(student.section)})</p>
          <p style="color:var(--text-muted); font-size:12px;"><i class="far fa-envelope" aria-hidden="true"></i> ${escapeHTML(student.email)} ${student.phone ? '| <i class="fas fa-phone-alt" aria-hidden="true"></i> ' + escapeHTML(student.phone) : ''}</p>
        </div>
        <div style="text-align:right;">
          <div style="font-size:26px; font-weight:800; color:var(--primary-500);">${a.overallPercentage}%</div>
          <span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(a.status)}</span>
        </div>
      </div>

      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap:12px; margin-bottom:18px; text-align:center;">
        <div style="border:1px solid var(--border-color); padding:12px; border-radius:8px;">
          <small style="color:var(--text-muted);">Total Eligible</small>
          <div style="font-size:18px; font-weight:700;">${Number(a.overallEligible)}</div>
        </div>
        <div style="border:1px solid var(--border-color); padding:12px; border-radius:8px;">
          <small style="color:var(--text-muted);">Present</small>
          <div style="font-size:18px; font-weight:700; color:var(--success-color);">${Number(a.overallPresent)}</div>
        </div>
        <div style="border:1px solid var(--border-color); padding:12px; border-radius:8px;">
          <small style="color:var(--text-muted);">Absent</small>
          <div style="font-size:18px; font-weight:700; color:var(--danger-color);">${Number(a.overallAbsent)}</div>
        </div>
        <div style="border:1px solid var(--border-color); padding:12px; border-radius:8px;">
          <small style="color:var(--text-muted);">On Leave</small>
          <div style="font-size:18px; font-weight:700; color:var(--leave-color);">${Number(a.overallLeave)}</div>
        </div>
      </div>

      <h4 style="font-size:14px; font-weight:700; margin-bottom:10px;">Subject-Wise Attendance Breakdown</h4>
      <div class="table-responsive" tabindex="0" role="region" aria-label="Subject-wise student report">
        <table class="data-table" style="font-size:12.5px;">
          <thead>
            <tr>
              <th>Subject</th>
              <th>Eligible</th>
              <th>Attended</th>
              <th>Absent</th>
              <th>Leave</th>
              <th>Percentage</th>
            </tr>
          </thead>
          <tbody>
            ${
              a.subjectsBreakdown.length > 0
                ? a.subjectsBreakdown
                    .map(
                      (sb) => `
                  <tr>
                    <td><strong>${escapeHTML(sb.subjectCode)}</strong>: ${escapeHTML(sb.subjectName)}</td>
                    <td>${Number(sb.eligibleClasses)}</td>
                    <td style="color:var(--success-color); font-weight:600;">${Number(sb.present)}</td>
                    <td style="color:var(--danger-color); font-weight:600;">${Number(sb.absent)}</td>
                    <td style="color:var(--leave-color); font-weight:600;">${Number(sb.leave)}</td>
                    <td><strong>${sb.percentage}%</strong></td>
                  </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" style="text-align:center;">No records available</td></tr>'
            }
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    body.innerHTML = `<div style="color:var(--danger-color); text-align:center;">Failed to load report: ${escapeHTML(err.message)}</div>`;
  }
}
