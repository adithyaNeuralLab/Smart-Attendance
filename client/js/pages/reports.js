// Institutional Reports & CSV Export Center Controller

document.addEventListener('DOMContentLoaded', async () => {
  await loadSubjectsFilter();
  await loadReportSummary();

  ['reportDept', 'reportSem', 'reportSec', 'reportSubject', 'reportStartDate', 'reportEndDate'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', loadReportSummary);
  });

  document.getElementById('resetReportFiltersBtn')?.addEventListener('click', () => {
    ['reportDept', 'reportSem', 'reportSec', 'reportSubject', 'reportStartDate', 'reportEndDate'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    loadReportSummary();
  });

  document.getElementById('exportAllCsvBtn')?.addEventListener('click', () => exportReportCsv(false));
  document.getElementById('exportDefaultersCsvBtn')?.addEventListener('click', () => exportReportCsv(true));
  document.getElementById('printReportBtn')?.addEventListener('click', () => window.print());
});

function buildFilterParams() {
  const params = new URLSearchParams();
  const map = {
    department: 'reportDept',
    semester: 'reportSem',
    section: 'reportSec',
    subjectId: 'reportSubject',
    startDate: 'reportStartDate',
    endDate: 'reportEndDate'
  };
  Object.entries(map).forEach(([k, id]) => {
    const v = document.getElementById(id)?.value;
    if (v) params.append(k, v);
  });
  return params;
}

async function loadSubjectsFilter() {
  try {
    const res = await apiFetch('/subjects');
    const subjects = res.data || [];
    const select = document.getElementById('reportSubject');
    if (!select) return;
    select.innerHTML =
      '<option value="">All Subjects</option>' +
      subjects
        .map((s) => `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)}</option>`)
        .join('');
  } catch (err) {
    console.error('Failed to load subjects:', err);
  }
}

async function loadReportSummary() {
  try {
    const params = buildFilterParams();
    const res = await apiFetch(`/reports/summary?${params.toString()}`);

    const o = res.overview || {};
    document.getElementById('repTotalStudents').textContent = o.totalStudents ?? 0;
    document.getElementById('repEligibleStudents').textContent = o.eligibleStudents ?? 0;
    document.getElementById('repDefaultersCount').textContent = o.defaultersCount ?? 0;
    document.getElementById('repOverallAvg').textContent = `${o.overallAveragePercentage ?? 0}%`;

    const printMeta = document.getElementById('reportPrintTimestamp');
    if (printMeta) {
      printMeta.textContent = `Generated on ${formatDateTime(res.generatedAt)}`;
    }

    renderSubjectSummary(res.subjectSummary || []);
    renderStudentsSummary(res.students || []);
  } catch (err) {
    showToast('Report Error', err.message || 'Could not generate report', 'error');
  }
}

function renderSubjectSummary(subjects) {
  const tbody = document.getElementById('reportSubjectsBody');
  if (!tbody) return;

  if (subjects.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:24px; color:var(--text-muted);">No subjects matched.</td></tr>';
    return;
  }

  tbody.innerHTML = subjects
    .map((s) => {
      const pct = s.averagePercentage || 0;
      const badgeClass = pct >= 90 ? 'badge-success' : pct >= 75 ? 'badge-warning' : 'badge-danger';
      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(s.subjectCode)}</strong></td>
          <td><strong>${escapeHTML(s.subjectName)}</strong></td>
          <td>${escapeHTML(s.department)} (Sem ${Number(s.semester)}-${escapeHTML(s.section)})</td>
          <td>${escapeHTML(s.teacherName)}</td>
          <td style="text-align:center;">${Number(s.sessionsCount)}</td>
          <td style="text-align:center;">${Number(s.totalPresent)} / ${Number(s.totalPresent + s.totalAbsent)}</td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${pct}%</span></td>
        </tr>
      `;
    })
    .join('');
}

function renderStudentsSummary(students) {
  const tbody = document.getElementById('reportStudentsBody');
  if (!tbody) return;

  if (students.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted);">No students matched.</td></tr>';
    return;
  }

  tbody.innerHTML = students
    .map((st) => {
      const pct = st.percentage || 0;
      const badgeClass = pct >= 90 ? 'badge-success' : pct >= 75 ? 'badge-warning' : 'badge-danger';
      const eligBadge = st.examEligible
        ? '<span class="badge badge-success">Eligible</span>'
        : '<span class="badge badge-danger">Detention Risk</span>';
      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(st.usn)}</strong></td>
          <td><strong>${escapeHTML(st.name)}</strong></td>
          <td>${escapeHTML(st.department)} (Sem ${Number(st.semester)}-${escapeHTML(st.section)})</td>
          <td style="text-align:center;">${Number(st.present)}</td>
          <td style="text-align:center;">${Number(st.absent)}</td>
          <td style="text-align:center;">${Number(st.leave)}</td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${pct}%</span></td>
          <td>${eligBadge}</td>
        </tr>
      `;
    })
    .join('');
}

async function exportReportCsv(onlyLow) {
  const params = buildFilterParams();
  if (onlyLow) params.append('onlyLow', 'true');

  try {
    const blob = await apiFetch(`/reports/export/csv?${params.toString()}`);
    const prefix = onlyLow ? 'low-attendance-defaulters' : 'attendance-report';
    downloadBlob(blob, `${prefix}-${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('Export Complete', 'CSV spreadsheet downloaded.', 'success');
  } catch (err) {
    showToast('Export Failed', err.message, 'error');
  }
}
