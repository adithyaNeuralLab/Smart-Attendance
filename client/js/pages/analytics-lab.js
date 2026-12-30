// Analytics Lab Controller — Heatmaps, 5 Operational Dashboards, Next-Week Forecast,
// IntersectionObserver Lazy Charts, Server-Paginated Drill-Down, Branded Exports & NAAC Register

let labData = null;
const chartInstances = {};
const pendingLazyCharts = new Set();
let lazyObserver = null;

const drillState = {
  page: 1,
  limit: 8,
  riskStage: '',
  subjectId: '',
  search: '',
  label: 'All Scoped Students'
};

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth();
  if (!user) return;
  populateUserProfile(user);

  const deptSel = document.getElementById('labDeptFilter');
  if (user.role === 'hod' && user.department && deptSel) {
    deptSel.value = user.department;
    deptSel.disabled = true;
  }

  document.getElementById('applyLabFiltersBtn')?.addEventListener('click', loadOverview);
  document
    .getElementById('exportPdfBtn')
    ?.addEventListener('click', () => downloadBrandedReport('pdf'));
  document
    .getElementById('exportXlsxBtn')
    ?.addEventListener('click', () => downloadBrandedReport('xlsx'));
  document.getElementById('printNaacRegisterBtn')?.addEventListener('click', () => window.print());
  document
    .getElementById('naacSubjectSelect')
    ?.addEventListener('change', (e) => loadNaacRegister(e.target.value));
  document
    .getElementById('scheduledReportForm')
    ?.addEventListener('submit', handleCreateScheduledReport);

  document.getElementById('drillPrevBtn')?.addEventListener('click', () => {
    if (drillState.page > 1) {
      drillState.page -= 1;
      loadDrilldown();
    }
  });
  document.getElementById('drillNextBtn')?.addEventListener('click', () => {
    drillState.page += 1;
    loadDrilldown();
  });
  document.getElementById('drilldownSearch')?.addEventListener('input', (e) => {
    drillState.search = e.target.value.trim();
    drillState.page = 1;
    loadDrilldown();
  });
  document.getElementById('drilldownResetBtn')?.addEventListener('click', () => {
    drillState.riskStage = '';
    drillState.subjectId = '';
    drillState.search = '';
    drillState.page = 1;
    drillState.label = 'All Scoped Students';
    document.getElementById('drilldownSearch').value = '';
    loadDrilldown();
  });

  document.getElementById('drilldownTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-profile-id]');
    if (!btn) return;
    openStudentProfile(btn.dataset.profileId);
  });

  document.getElementById('scheduledReportsBody')?.addEventListener('click', async (e) => {
    const runBtn = e.target.closest('[data-run-sched]');
    if (runBtn) {
      try {
        const res = await apiFetch(
          `/analytics-lab/scheduled-reports/${runBtn.dataset.runSched}/run-now`,
          {
            method: 'POST',
            body: {}
          }
        );
        showToast('Dispatched', res.message || 'Scheduled report queued.', 'success');
        setTimeout(loadScheduledReports, 500);
      } catch (err) {
        showToast('Error', err.message, 'error');
      }
      return;
    }
    const delBtn = e.target.closest('[data-del-sched]');
    if (delBtn) {
      await apiFetch(`/analytics-lab/scheduled-reports/${delBtn.dataset.delSched}`, {
        method: 'DELETE'
      });
      loadScheduledReports();
    }
  });

  setupLazyChartObserver();
  await Promise.all([loadOverview(), loadDrilldown(), loadScheduledReports()]);
});

function setupLazyChartObserver() {
  if (typeof IntersectionObserver !== 'function') return;
  lazyObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const chartKey = entry.target.dataset.lazyChart;
          if (chartKey && labData) {
            renderLazyChart(chartKey);
            pendingLazyCharts.delete(chartKey);
          }
        }
      });
    },
    { rootMargin: '120px' }
  );

  document.querySelectorAll('[data-lazy-chart]').forEach((canvas) => {
    pendingLazyCharts.add(canvas.dataset.lazyChart);
    lazyObserver.observe(canvas);
  });
}

async function loadOverview() {
  try {
    const qs = new URLSearchParams();
    const dept = document.getElementById('labDeptFilter')?.value || '';
    const sem = document.getElementById('labSemFilter')?.value || '';
    if (dept) qs.set('department', dept);
    if (sem) qs.set('semester', sem);

    const res = await apiFetch(`/analytics-lab/overview${qs.toString() ? `?${qs}` : ''}`);
    labData = res.data;

    renderCalendarHeatmap(labData.calendarHeatmap || []);
    renderWeekdayPeriodMatrix(labData.weekdayPeriodMatrix || []);
    renderForecastTable(labData.nextWeekForecast?.days || []);

    const hr = labData.dashboards?.hourDropAnalysis;
    const hrEl = document.getElementById('hourDropSummary');
    if (hr && hrEl) {
      hrEl.textContent = `First-hour drop vs mid-day: ${hr.firstVsMidDropPct}% | Last-hour drop vs mid-day: ${hr.lastVsMidDropPct}%`;
    }

    // Populate NAAC subject picker & load default register
    const naacSel = document.getElementById('naacSubjectSelect');
    if (naacSel && Array.isArray(labData.subjects)) {
      naacSel.innerHTML = labData.subjects
        .map(
          (s) =>
            `<option value="${escapeHTML(s._id)}">${escapeHTML(s.subjectCode)} — ${escapeHTML(s.subjectName)} (S${s.semester}-${escapeHTML(s.section)})</option>`
        )
        .join('');
      if (labData.subjects[0]) loadNaacRegister(labData.subjects[0]._id);
    }

    // Render any charts currently in viewport (or all if IntersectionObserver unavailable)
    document.querySelectorAll('[data-lazy-chart]').forEach((canvas) => {
      const rect = canvas.getBoundingClientRect();
      if (!lazyObserver || (rect.top < window.innerHeight + 120 && rect.bottom > -120)) {
        renderLazyChart(canvas.dataset.lazyChart);
      }
    });
  } catch (err) {
    showToast('Analytics Error', err.message, 'error');
  }
}

function renderCalendarHeatmap(days) {
  const el = document.getElementById('calendarHeatmapGrid');
  if (!el) return;
  if (!days.length) {
    el.innerHTML =
      '<span style="font-size:12px; color:var(--text-muted);">No attendance history yet.</span>';
    return;
  }
  const palette = ['#e2e8f0', '#ef4444', '#f59e0b', '#34d399', '#059669'];
  el.innerHTML = days
    .map((d) => {
      const bg = palette[d.intensity] || palette[0];
      return `<div title="${escapeHTML(d.dateString)} (${escapeHTML(d.weekday)}): ${d.percentage}% (${d.present}P/${d.absent}A)" style="width:42px; height:42px; border-radius:8px; background:${bg}; color:#ffffff; display:flex; flex-direction:column; align-items:center; justify-content:center; font-size:10px; font-weight:700;">
        <span>${escapeHTML(d.dateString.slice(5))}</span>
        <span>${Math.round(d.percentage)}%</span>
      </div>`;
    })
    .join('');
}

function renderWeekdayPeriodMatrix(cells) {
  const tbody = document.getElementById('weekdayPeriodMatrixBody');
  if (!tbody) return;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const map = new Map(cells.map((c) => [`${c.weekday}:${c.period}`, c]));

  tbody.innerHTML = days
    .map((day) => {
      const tds = [1, 2, 3, 4, 5, 6]
        .map((p) => {
          const c = map.get(`${day}:${p}`);
          if (!c || c.percentage === null) {
            return '<td style="text-align:center; color:var(--text-muted);">-</td>';
          }
          const color =
            c.percentage >= 85
              ? 'rgba(16,185,129,0.28)'
              : c.percentage >= 75
                ? 'rgba(245,158,11,0.25)'
                : 'rgba(239,68,68,0.28)';
          return `<td style="text-align:center; background:${color}; font-weight:700;">${Math.round(c.percentage)}%</td>`;
        })
        .join('');
      return `<tr><td><strong>${escapeHTML(day)}</strong></td>${tds}</tr>`;
    })
    .join('');
}

function renderLazyChart(key) {
  if (!labData || typeof window.Chart !== 'function') return;
  if (chartInstances[key]) {
    chartInstances[key].destroy();
  }

  if (key === 'cohortTrend') {
    const ctx = document.getElementById('cohortTrendChart')?.getContext('2d');
    if (!ctx) return;
    const rows = labData.cohortTrends || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'line',
      data: {
        labels: rows.map((r) => r.weekStart),
        datasets: [
          {
            label: 'Weekly Cohort Attendance %',
            data: rows.map((r) => r.percentage),
            borderColor: '#4f46e5',
            backgroundColor: 'rgba(79,70,229,0.14)',
            fill: true,
            tension: 0.3
          }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
    });
  } else if (key === 'dropoutFunnel') {
    const ctx = document.getElementById('dropoutFunnelChart')?.getContext('2d');
    if (!ctx) return;
    const funnel = labData.dashboards?.dropoutFunnel || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: funnel.map((f) => f.label),
        datasets: [
          {
            label: 'Students',
            data: funnel.map((f) => f.count),
            backgroundColor: ['#4f46e5', '#0ea5e9', '#f59e0b', '#f97316', '#ef4444'],
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_ev, elements) => {
          if (!elements.length) return;
          const stage = funnel[elements[0].index];
          if (!stage) return;
          drillState.riskStage = stage.stage === 'enrolled' ? '' : stage.stage;
          drillState.subjectId = '';
          drillState.page = 1;
          drillState.label = stage.label;
          loadDrilldown();
          document.getElementById('drilldownSection')?.scrollIntoView({ behavior: 'smooth' });
        }
      }
    });
  } else if (key === 'subjectDifficulty') {
    const ctx = document.getElementById('subjectDifficultyChart')?.getContext('2d');
    if (!ctx) return;
    const rows = labData.dashboards?.subjectDifficultyVsAttendance || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.subjectCode),
        datasets: [
          {
            label: 'Attendance %',
            data: rows.map((r) => r.attendancePct),
            backgroundColor: '#10b981',
            borderRadius: 6
          },
          {
            label: 'Difficulty Index (100 - Marks%)',
            data: rows.map((r) => r.difficultyIndex ?? 0),
            backgroundColor: '#f59e0b',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 100 } },
        onClick: (_ev, elements) => {
          if (!elements.length) return;
          const subj = rows[elements[0].index];
          if (!subj) return;
          drillState.subjectId = subj.subjectId;
          drillState.riskStage = '';
          drillState.page = 1;
          drillState.label = `Subject ${subj.subjectCode}`;
          loadDrilldown();
          document.getElementById('drilldownSection')?.scrollIntoView({ behavior: 'smooth' });
        }
      }
    });
  } else if (key === 'hourDrop') {
    const ctx = document.getElementById('hourDropChart')?.getContext('2d');
    if (!ctx) return;
    const buckets = labData.dashboards?.hourDropAnalysis?.buckets || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: buckets.map((b) => b.label),
        datasets: [
          {
            label: 'Attendance %',
            data: buckets.map((b) => b.percentage),
            backgroundColor: ['#f59e0b', '#10b981', '#ef4444'],
            borderRadius: 6
          }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
    });
  } else if (key === 'punctuality') {
    const ctx = document.getElementById('punctualityChart')?.getContext('2d');
    if (!ctx) return;
    const rows = labData.dashboards?.facultyPunctuality || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.facultyName),
        datasets: [
          {
            label: 'Avg Start Delay (min)',
            data: rows.map((r) => r.avgDelayMinutes),
            backgroundColor: '#6366f1',
            borderRadius: 6
          }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false }
    });
  } else if (key === 'roomUtil') {
    const ctx = document.getElementById('roomUtilChart')?.getContext('2d');
    if (!ctx) return;
    const rows = labData.dashboards?.roomUtilization || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.room),
        datasets: [
          {
            label: 'Occupancy %',
            data: rows.map((r) => r.occupancyPct),
            backgroundColor: '#0ea5e9',
            borderRadius: 6
          }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
    });
  } else if (key === 'forecast') {
    const ctx = document.getElementById('forecastChart')?.getContext('2d');
    if (!ctx) return;
    const days = labData.nextWeekForecast?.days || [];
    chartInstances[key] = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: days.map((d) => `${d.weekday} ${d.dateString.slice(5)}`),
        datasets: [
          {
            label: 'Expected Present Students',
            data: days.map((d) => d.expectedPresent),
            backgroundColor: '#10b981',
            borderRadius: 6
          }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false }
    });
  }
}

function renderForecastTable(days) {
  const tbody = document.getElementById('forecastTableBody');
  if (!tbody) return;
  tbody.innerHTML = days
    .map(
      (d) => `
      <tr>
        <td><strong>${escapeHTML(d.dateString)}</strong></td>
        <td>${escapeHTML(d.weekday)}</td>
        <td>${Number(d.scheduledClasses)}</td>
        <td>${Number(d.expectedPresent)} / ${Number(d.expectedRoster)}</td>
        <td><span class="badge ${d.isHoliday ? 'badge-neutral' : 'badge-info'}">${d.isHoliday ? 'Holiday' : `${d.predictedAttendancePct}%`}</span></td>
        <td>${d.seasonalityFactor}x</td>
        <td style="font-size:12px;">${escapeHTML(d.explanation)}</td>
      </tr>`
    )
    .join('');
}

async function loadDrilldown() {
  const tbody = document.getElementById('drilldownTableBody');
  const tag = document.getElementById('drilldownActiveTag');
  if (tag) tag.textContent = `(${drillState.label})`;

  try {
    const qs = new URLSearchParams({
      page: String(drillState.page),
      limit: String(drillState.limit)
    });
    const dept = document.getElementById('labDeptFilter')?.value || '';
    const sem = document.getElementById('labSemFilter')?.value || '';
    if (dept) qs.set('department', dept);
    if (sem) qs.set('semester', sem);
    if (drillState.riskStage) qs.set('riskStage', drillState.riskStage);
    if (drillState.subjectId) qs.set('subjectId', drillState.subjectId);
    if (drillState.search) qs.set('search', drillState.search);

    const res = await apiFetch(`/analytics-lab/drilldown?${qs}`);
    const p = res.pagination || { page: 1, totalPages: 1, total: 0 };
    document.getElementById('drilldownPageInfo').textContent =
      `Page ${p.page} of ${p.totalPages} (${p.total} students)`;
    document.getElementById('drillPrevBtn').disabled = p.page <= 1;
    document.getElementById('drillNextBtn').disabled = p.page >= p.totalPages;

    const rows = res.data || [];
    if (!rows.length) {
      tbody.innerHTML =
        '<tr><td colspan="7" style="text-align:center; padding:20px; color:var(--text-muted);">No students match the selected drill-down filter.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td style="font-family:monospace;"><strong>${escapeHTML(r.usn)}</strong></td>
          <td>${escapeHTML(r.name)}</td>
          <td>${escapeHTML(r.department)} · S${r.semester}-${escapeHTML(r.section)}</td>
          <td>${r.present} / ${r.eligibleClasses}</td>
          <td><span class="badge ${r.percentage >= 75 ? 'badge-success' : 'badge-danger'}">${r.percentage}%</span></td>
          <td>${r.internalScore}%</td>
          <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-profile-id="${escapeHTML(r.studentId)}">Inspect</button></td>
        </tr>`
      )
      .join('');
  } catch (err) {
    showToast('Drilldown Error', err.message, 'error');
  }
}

async function openStudentProfile(studentId) {
  const body = document.getElementById('studentProfileBody');
  if (!body) return;
  body.innerHTML = '<div style="padding:16px; text-align:center;">Loading student profile...</div>';
  openDialog('studentProfileDialog');
  try {
    const res = await apiFetch(`/analytics-lab/student-profile/${studentId}`);
    const d = res.data;
    const st = d.student;
    const pred = d.prediction || {};
    const factors = (pred.contributingFactors || [])
      .map(
        (f) =>
          `<span class="badge ${f.delta >= 0 ? 'badge-warning' : 'badge-success'}" style="margin:2px;">${escapeHTML(f.label)}</span>`
      )
      .join('');
    const heat = (d.calendarHeatmap || [])
      .slice(-14)
      .map(
        (day) =>
          `<span class="badge ${day.percentage >= 75 ? 'badge-success' : 'badge-danger'}" style="margin:2px;">${escapeHTML(day.dateString.slice(5))}: ${Math.round(day.percentage)}%</span>`
      )
      .join('');

    body.innerHTML = `
      <div><strong>${escapeHTML(st.name)}</strong> (${escapeHTML(st.usn)}) — ${escapeHTML(st.department)} S${st.semester}-${escapeHTML(st.section)}</div>
      <div>Attendance: <strong>${pred.currentPercentage}%</strong> | Projected: <strong>${pred.projectedEndPercentage}%</strong> | Risk: <strong>${pred.riskScore}/100 (${escapeHTML(pred.riskCategory)})</strong></div>
      <div><strong>Explainable Risk Factors:</strong><div style="margin-top:4px;">${factors || 'None'}</div></div>
      <div><strong>Recent Daily Calendar Heatmap:</strong><div style="margin-top:4px;">${heat || 'No records'}</div></div>
    `;
  } catch (err) {
    body.textContent = err.message;
  }
}

async function downloadBrandedReport(format) {
  try {
    const qs = new URLSearchParams();
    const dept = document.getElementById('labDeptFilter')?.value || '';
    const sem = document.getElementById('labSemFilter')?.value || '';
    if (dept) qs.set('department', dept);
    if (sem) qs.set('semester', sem);

    const resp = await fetch(`/api/v1/reports/export/${format}${qs.toString() ? `?${qs}` : ''}`, {
      headers: { Authorization: `Bearer ${getToken()}` }
    });
    if (!resp.ok) throw new Error(`Export failed (${resp.status})`);
    const reportId = resp.headers.get('x-report-id') || 'report';
    const verifyUrl = resp.headers.get('x-report-verify-url') || '';
    const blob = await resp.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `attendance-${reportId}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();

    const stampEl = document.getElementById('lastVerifyStamp');
    if (stampEl && verifyUrl) {
      stampEl.innerHTML = `Last export <strong>${escapeHTML(reportId)}</strong> — <a href="${escapeHTML(verifyUrl)}" target="_blank" rel="noopener">Verify SHA-256 Stamp</a>`;
    }
    showToast('Export Ready', `Generated branded ${format.toUpperCase()} (${reportId})`, 'success');
  } catch (err) {
    showToast('Export Error', err.message, 'error');
  }
}

async function loadScheduledReports() {
  try {
    const res = await apiFetch('/analytics-lab/scheduled-reports');
    const sel = document.getElementById('schedTemplateSelect');
    if (sel) {
      sel.innerHTML =
        (res.templates || [])
          .map((t) => `<option value="${escapeHTML(t._id)}">${escapeHTML(t.name)}</option>`)
          .join('') || '<option value="">No saved templates</option>';
    }
    const tbody = document.getElementById('scheduledReportsBody');
    const subs = res.data || [];
    if (!subs.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" style="text-align:center; padding:18px; color:var(--text-muted);">No scheduled PDF/XLSX report subscriptions yet.</td></tr>';
      return;
    }
    tbody.innerHTML = subs
      .map(
        (s) => `
        <tr>
          <td><strong>${escapeHTML(s.templateName)}</strong></td>
          <td>${escapeHTML(s.recipientEmail)}</td>
          <td><span class="badge badge-info">${escapeHTML(s.frequency)}</span></td>
          <td><span class="badge badge-neutral">${escapeHTML(s.format.toUpperCase())}</span></td>
          <td style="font-size:12px;">${s.lastReportId ? escapeHTML(s.lastReportId) : 'Pending'}</td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-secondary btn-sm" data-run-sched="${escapeHTML(s._id)}">Run Now</button>
            <button type="button" class="btn btn-danger btn-sm" data-del-sched="${escapeHTML(s._id)}">Remove</button>
          </td>
        </tr>`
      )
      .join('');
  } catch (_err) {}
}

async function handleCreateScheduledReport(e) {
  e.preventDefault();
  try {
    await apiFetch('/analytics-lab/scheduled-reports', {
      method: 'POST',
      body: {
        templateId: document.getElementById('schedTemplateSelect').value,
        recipientEmail: document.getElementById('schedEmail').value.trim(),
        frequency: document.getElementById('schedFreq').value,
        format: document.getElementById('schedFormat').value
      }
    });
    showToast('Subscribed', 'Scheduled PDF/XLSX report subscription created.', 'success');
    loadScheduledReports();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadNaacRegister(subjectId) {
  const container = document.getElementById('naacRegisterContent');
  if (!container) return;
  try {
    const res = await apiFetch(
      `/analytics-lab/naac-register${subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : ''}`
    );
    const d = res.data;
    const dateHeaders = (d.dates || [])
      .map(
        (dt) => `<th style="font-size:10px; text-align:center;">${escapeHTML(dt.shortLabel)}</th>`
      )
      .join('');
    const rowsHtml = (d.rows || [])
      .map((r) => {
        const cells = r.marksBySession
          .map(
            (m) =>
              `<td style="text-align:center; font-weight:600; color:${m === 'A' ? '#dc2626' : m === 'P' ? '#059669' : '#d97706'};">${escapeHTML(m)}</td>`
          )
          .join('');
        return `<tr><td>${r.slNo}</td><td style="font-family:monospace;">${escapeHTML(r.usn)}</td><td>${escapeHTML(r.name)}</td>${cells}<td style="text-align:center;"><strong>${r.present}/${r.eligibleClasses}</strong></td><td style="text-align:center;"><strong>${r.percentage}%</strong></td><td>${escapeHTML(r.eligibility)}</td></tr>`;
      })
      .join('');

    container.innerHTML = `
      <div style="text-align:center; border-bottom:2px solid var(--border-color); padding-bottom:10px; margin-bottom:12px;">
        <h3 style="margin:0; font-size:16px;">${escapeHTML(d.campus.name)} (${escapeHTML(d.campus.code)})</h3>
        <div style="font-size:12px; color:var(--text-muted);">NAAC / NBA Official Course Attendance Register — Academic Year ${escapeHTML(d.campus.academicYear)}</div>
        <div style="font-size:12.5px; margin-top:6px;"><strong>Course:</strong> ${escapeHTML(d.subject.subjectCode)} — ${escapeHTML(d.subject.subjectName)} | <strong>Dept:</strong> ${escapeHTML(d.subject.department)} | <strong>Sem ${d.subject.semester} Sec ${escapeHTML(d.subject.section)}</strong> | <strong>Faculty:</strong> ${escapeHTML(d.subject.facultyName)}</div>
      </div>
      <div class="table-responsive" tabindex="0">
        <table class="data-table" style="font-size:11px;">
          <thead><tr><th>#</th><th>USN</th><th>Student Name</th>${dateHeaders}<th>P/Elig</th><th>%</th><th>NAAC Status</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <div style="display:flex; justify-content:space-between; margin-top:28px; padding-top:16px; border-top:1px dashed var(--border-color); font-size:12px;">
        <div>___________________________<br><strong>Course Faculty Signature</strong> (${escapeHTML(d.subject.facultyName)})</div>
        <div>___________________________<br><strong>Head of Department (HoD)</strong></div>
        <div>___________________________<br><strong>Principal / NAAC Coordinator</strong></div>
      </div>
    `;
  } catch (err) {
    container.textContent = err.message;
  }
}
