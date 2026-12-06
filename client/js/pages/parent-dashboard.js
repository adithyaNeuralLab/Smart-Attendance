// Parent / Guardian Dashboard Controller
document.addEventListener('DOMContentLoaded', () => {
  loadParentDashboard();
});

async function loadParentDashboard() {
  const container = document.getElementById('wardsContainer');
  try {
    const res = await apiFetch('/parent/dashboard');
    document.getElementById('parentGreeting').textContent = `Welcome, ${res.parent?.name || 'Guardian'}`;
    const wards = res.wards || [];

    if (wards.length === 0) {
      container.innerHTML = `<div class="filter-card"><p>No student records are currently linked to your guardian email.</p></div>`;
      return;
    }

    container.innerHTML = wards
      .map((w) => {
        const st = w.student;
        const sm = w.summary;
        const pred = sm.prediction || {};
        const badgeClass = sm.overallPercentage >= 90 ? 'badge-success' : sm.overallPercentage >= 75 ? 'badge-warning' : 'badge-danger';

        const monthlyRows = (w.monthlySummary || [])
          .map(
            (m) => `
          <tr>
            <td><strong>${escapeHTML(m.month)}</strong></td>
            <td style="color:var(--success-color); font-weight:700;">${Number(m.present)}</td>
            <td style="color:var(--danger-color); font-weight:700;">${Number(m.absent)}</td>
            <td style="color:var(--leave-color); font-weight:700;">${Number(m.leave)}</td>
            <td><strong>${m.percentage}%</strong></td>
          </tr>`
          )
          .join('');

        const leaveRows = (w.leaves || [])
          .map(
            (l) => `
          <tr>
            <td>${escapeHTML(l.startDate)} &rarr; ${escapeHTML(l.endDate)}</td>
            <td>${escapeHTML(l.leaveType)}</td>
            <td>${escapeHTML(l.reason)}</td>
            <td><span class="badge ${l.status === 'Approved' ? 'badge-success' : l.status === 'Rejected' ? 'badge-danger' : 'badge-warning'}">${escapeHTML(l.status)}</span></td>
          </tr>`
          )
          .join('');

        return `
          <div class="student-hero-banner" style="background:linear-gradient(135deg,#065f46,#059669);">
            <div class="student-profile-info">
              <div class="student-avatar-lg">${escapeHTML(getInitials(st.name, 'ST'))}</div>
              <div class="student-meta-details">
                <h2>${escapeHTML(st.name)}</h2>
                <p>
                  <span>USN: <strong>${escapeHTML(st.usn)}</strong></span>
                  <span class="student-meta-pill">${escapeHTML(st.department)}</span>
                  <span class="student-meta-pill">Sem ${Number(st.semester)} - Sec ${escapeHTML(st.section)}</span>
                </p>
              </div>
            </div>
            <div class="student-status-indicator-box">
              <div style="font-size:12px;">Current Attendance</div>
              <div class="big-pct">${sm.overallPercentage}%</div>
              <span class="badge ${badgeClass}" style="margin-top:4px;">${escapeHTML(sm.status)}</span>
            </div>
          </div>

          <div class="stat-cards-grid">
            <div class="stat-card"><div class="stat-content"><span class="stat-label">Present</span><span class="stat-value" style="color:var(--success-color);">${Number(sm.present)}</span></div></div>
            <div class="stat-card"><div class="stat-content"><span class="stat-label">Absent</span><span class="stat-value" style="color:var(--danger-color);">${Number(sm.absent)}</span></div></div>
            <div class="stat-card"><div class="stat-content"><span class="stat-label">AI Projected End %</span><span class="stat-value" style="color:var(--primary-500);">${pred.projectedEndPercentage ?? sm.overallPercentage}%</span><span class="stat-meta">${escapeHTML(pred.riskCategory || 'Low Risk')}</span></div></div>
            <div class="stat-card"><div class="stat-content"><span class="stat-label">Leaves Taken</span><span class="stat-value" style="color:var(--leave-color);">${Number(sm.leave)}</span></div></div>
          </div>

          <div class="table-card" style="margin-bottom:20px;">
            <div class="table-card-header"><div class="table-card-title">Monthly Attendance Summary</div></div>
            <div class="table-responsive" tabindex="0" role="region" aria-label="Monthly summary">
              <table class="data-table">
                <thead><tr><th>Month</th><th>Present</th><th>Absent</th><th>Leave</th><th>Attendance %</th></tr></thead>
                <tbody>${monthlyRows || '<tr><td colspan="5" style="text-align:center;">No monthly records yet</td></tr>'}</tbody>
              </table>
            </div>
          </div>

          <div class="table-card" style="margin-bottom:24px;">
            <div class="table-card-header"><div class="table-card-title">Leave Applications</div></div>
            <div class="table-responsive" tabindex="0" role="region" aria-label="Ward leaves">
              <table class="data-table">
                <thead><tr><th>Dates</th><th>Type</th><th>Reason</th><th>Status</th></tr></thead>
                <tbody>${leaveRows || '<tr><td colspan="4" style="text-align:center;">No leave applications</td></tr>'}</tbody>
              </table>
            </div>
          </div>
        `;
      })
      .join('');
  } catch (err) {
    container.innerHTML = `<div class="filter-card" style="color:var(--danger-color);">Failed to load guardian portal: ${escapeHTML(err.message)}</div>`;
  }
}
