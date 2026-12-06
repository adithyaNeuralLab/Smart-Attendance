// AI Predictions, Engagement Risk, Anomaly Detection & Comparative Analytics

let allPredictions = [];
let deptChartInstance = null;
let subjectChartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth();
  if (!user) return;
  populateUserProfile(user);

  document.getElementById('applyCmpFilterBtn')?.addEventListener('click', loadComparative);
  document.getElementById('predDeptFilter')?.addEventListener('change', renderPredictionsTable);
  document.getElementById('predRiskFilter')?.addEventListener('change', renderPredictionsTable);
  document.getElementById('exportInsightsCsvBtn')?.addEventListener('click', exportPredictionsCsv);
  document.getElementById('counsellingForm')?.addEventListener('submit', submitCounsellingNote);

  document.getElementById('predictionsTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-counsel-id]');
    if (!btn) return;
    openCounsellingModal(btn.dataset.counselId, btn.dataset.counselName);
  });

  window.addEventListener('smart-attendance:realtime', (ev) => {
    if (ev.detail?.event === 'attendance_marked' || ev.detail?.event === 'leave_updated') {
      loadInstitutionalOverview();
    }
  });

  await Promise.all([
    loadInstitutionalOverview(),
    loadAiPredictions(),
    loadComparative()
  ]);
});

async function loadInstitutionalOverview() {
  try {
    const res = await apiFetch('/insights/institutional');
    const ov = res.overview || {};
    document.getElementById('insOverallPct').textContent = `${ov.overallAttendancePct ?? 0}%`;
    document.getElementById('insTotalSessions').textContent = ov.totalSessions ?? 0;
    document.getElementById('insAtRiskCount').textContent = (ov.criticalRiskStudents || 0) + (ov.highRiskStudents || 0);
    document.getElementById('insCriticalCount').textContent = ov.criticalRiskStudents ?? 0;
    document.getElementById('insAnomalyCount').textContent = ov.anomaliesCount ?? 0;
    document.getElementById('insSignedCount').textContent = ov.signedRegisters ?? 0;
    document.getElementById('insPendingLeaves').textContent = ov.pendingLeaves ?? 0;

    renderAnomalies(res.anomalies || []);
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadAiPredictions() {
  try {
    const res = await apiFetch('/insights/ai-predictions');
    allPredictions = res.data || [];
    document.getElementById('insPredictedDefaulters').textContent = res.summary?.predictedDefaulters ?? 0;
    renderPredictionsTable();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

function renderPredictionsTable() {
  const tbody = document.getElementById('predictionsTableBody');
  if (!tbody) return;
  const dept = document.getElementById('predDeptFilter')?.value || '';
  const risk = document.getElementById('predRiskFilter')?.value || '';

  const filtered = allPredictions.filter((p) => {
    if (dept && p.department !== dept) return false;
    if (risk && p.riskCategory !== risk) return false;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted);">No students match the selected filters.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((p) => {
      let badge = 'badge-success';
      if (p.riskCategory === 'Critical Risk') badge = 'badge-danger';
      else if (p.riskCategory === 'High Risk') badge = 'badge-warning';
      else if (p.riskCategory === 'Watchlist') badge = 'badge-info';

      const recs = (p.recommendations || []).slice(0, 2).map((r) => `<li>${escapeHTML(r)}</li>`).join('');
      return `
        <tr>
          <td>
            <div style="font-weight:700;">${escapeHTML(p.name)}</div>
            <small style="color:var(--text-muted);">${escapeHTML(p.usn)} · ${escapeHTML(p.department)} S${p.semester}-${escapeHTML(p.section)}</small>
          </td>
          <td><strong>${p.currentPercentage}%</strong><br><small style="color:var(--text-muted);">Min ${p.thresholdPercentage}%</small></td>
          <td><strong style="color:${p.willMeetThreshold ? 'var(--success-color)' : 'var(--danger-color)'};">${p.projectedEndPercentage}%</strong><br><small style="color:var(--text-muted);">${escapeHTML(p.trendDirection)}</small></td>
          <td>${p.internalScore}%</td>
          <td>${p.consecutiveAbsences}</td>
          <td><span class="badge ${badge}">${escapeHTML(p.riskCategory)} (${p.riskScore})</span></td>
          <td><ul style="margin:0; padding-left:16px; font-size:12px; color:var(--text-muted);">${recs}</ul></td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-secondary btn-sm" data-counsel-id="${escapeHTML(p.studentId)}" data-counsel-name="${escapeHTML(p.name)} (${escapeHTML(p.usn)})">
              <i class="fas fa-comments" aria-hidden="true"></i> Note
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderAnomalies(anomalies) {
  const tbody = document.getElementById('anomaliesTableBody');
  if (!tbody) return;
  if (!anomalies.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px; color:var(--text-muted);">No unusual attendance patterns detected.</td></tr>';
    return;
  }
  tbody.innerHTML = anomalies
    .map((a) => {
      const sevClass = a.severity === 'High' ? 'badge-danger' : 'badge-warning';
      return `
        <tr>
          <td><strong>${escapeHTML(a.type)}</strong></td>
          <td><span class="badge ${sevClass}">${escapeHTML(a.severity)}</span></td>
          <td>${escapeHTML(a.entity)}</td>
          <td style="font-size:12px;">${escapeHTML(a.detail)}</td>
        </tr>
      `;
    })
    .join('');
}

async function loadComparative() {
  try {
    const start = document.getElementById('cmpStartDate')?.value;
    const end = document.getElementById('cmpEndDate')?.value;
    const qs = new URLSearchParams();
    if (start) qs.set('startDate', start);
    if (end) qs.set('endDate', end);

    const res = await apiFetch(`/insights/comparative${qs.toString() ? `?${qs}` : ''}`);
    renderCharts(res.byDepartment || [], res.bySubject || []);
    renderFacultyAndYoY(res.byFaculty || [], res.yearOverYear || []);
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

function renderCharts(byDept, bySubject) {
  if (typeof window.Chart !== 'function') return;

  const deptCanvas = document.getElementById('deptChart');
  if (deptCanvas) {
    if (deptChartInstance) deptChartInstance.destroy();
    deptChartInstance = new window.Chart(deptCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: byDept.map((d) => d.label),
        datasets: [{ label: 'Attendance %', data: byDept.map((d) => d.percentage), backgroundColor: '#4f46e5', borderRadius: 6 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
    });
  }

  const subjCanvas = document.getElementById('subjectChart');
  if (subjCanvas) {
    if (subjectChartInstance) subjectChartInstance.destroy();
    const topSubjects = bySubject.slice(0, 8);
    subjectChartInstance = new window.Chart(subjCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: topSubjects.map((s) => s.subjectCode),
        datasets: [{ label: 'Subject Avg %', data: topSubjects.map((s) => s.percentage), backgroundColor: '#10b981', borderRadius: 6 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } } }
    });
  }
}

function renderFacultyAndYoY(byFaculty, yoy) {
  const tbody = document.getElementById('facultyYoYBody');
  if (!tbody) return;
  const rows = [
    ...byFaculty.map((f) => ({ label: f.name, sub: f.department, count: `${f.sessions} sessions`, pct: `${f.percentage}%` })),
    ...yoy.map((y) => ({ label: `YoY Archive ${y.academicYear} (S${y.semester})`, sub: y.department, count: `${y.totalStudents} students`, pct: `${y.averagePercentage}%` }))
  ];
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px; color:var(--text-muted);">No faculty or historical archive data yet.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map((r) => `<tr><td><strong>${escapeHTML(r.label)}</strong></td><td>${escapeHTML(r.sub)}</td><td>${escapeHTML(r.count)}</td><td><span class="badge badge-info">${escapeHTML(r.pct)}</span></td></tr>`)
    .join('');
}

function openCounsellingModal(studentId, bannerText) {
  document.getElementById('counStudentId').value = studentId;
  document.getElementById('counStudentBanner').textContent = bannerText;
  document.getElementById('counNotes').value = '';
  document.getElementById('counCommitment').value = '';
  openDialog('counsellingDialog');
}

async function submitCounsellingNote(e) {
  e.preventDefault();
  try {
    const res = await apiFetch('/insights/counselling', {
      method: 'POST',
      body: {
        studentId: document.getElementById('counStudentId').value,
        category: document.getElementById('counCategory').value,
        notes: document.getElementById('counNotes').value.trim(),
        commitment: document.getElementById('counCommitment').value.trim(),
        followUpDate: document.getElementById('counFollowUp').value
      }
    });
    closeDialog('counsellingDialog');
    showToast('Saved', res.message || 'Counselling note saved', 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

function exportPredictionsCsv() {
  if (!allPredictions.length) {
    showToast('Info', 'No prediction records to export', 'info');
    return;
  }
  const headers = ['USN', 'Name', 'Department', 'Semester', 'Section', 'CurrentPct', 'ProjectedPct', 'InternalScore', 'RiskScore', 'RiskCategory'];
  const lines = [headers.join(',')];
  for (const p of allPredictions) {
    lines.push([p.usn, `"${String(p.name).replace(/"/g, '""')}"`, `"${p.department}"`, p.semester, p.section, p.currentPercentage, p.projectedEndPercentage, p.internalScore, p.riskScore, `"${p.riskCategory}"`].join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ai-attendance-predictions-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
