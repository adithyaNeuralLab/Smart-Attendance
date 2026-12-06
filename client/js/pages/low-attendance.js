// Low Attendance Monitoring & Notice Controller

let lowAttendanceCache = [];

document.addEventListener('DOMContentLoaded', () => {
  loadLowAttendance();

  document.getElementById('lowSearchInput')?.addEventListener(
    'input',
    debounce(() => filterAndRenderLowList(), 220)
  );

  ['lowDeptFilter', 'lowSemFilter', 'lowSecFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', loadLowAttendance);
  });

  document.getElementById('resetLowFiltersBtn')?.addEventListener('click', resetLowFilters);
  document.getElementById('exportLowCsvBtn')?.addEventListener('click', exportDefaultersCsv);
  document.getElementById('printNoticeBtn')?.addEventListener('click', () => window.print());

  document.getElementById('lowAttendanceBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="notice"]');
    if (btn) previewWarningNotice(btn.getAttribute('data-id'));
  });
});

async function loadLowAttendance() {
  const tbody = document.getElementById('lowAttendanceBody');
  if (!tbody) return;

  const params = new URLSearchParams();
  const dept = document.getElementById('lowDeptFilter')?.value || '';
  const sem = document.getElementById('lowSemFilter')?.value || '';
  const sec = document.getElementById('lowSecFilter')?.value || '';
  if (dept) params.append('department', dept);
  if (sem) params.append('semester', sem);
  if (sec) params.append('section', sec);

  try {
    const res = await apiFetch(`/analytics/low-attendance?${params.toString()}`);
    lowAttendanceCache = res.data || [];

    const badge = document.getElementById('lowCountBadge');
    if (badge) badge.textContent = `${lowAttendanceCache.length} students at risk`;

    const sidebarBadge = document.getElementById('sidebarLowAlertCount');
    if (sidebarBadge) {
      sidebarBadge.textContent = lowAttendanceCache.length;
      sidebarBadge.style.display = lowAttendanceCache.length > 0 ? 'inline-block' : 'none';
    }

    filterAndRenderLowList();
  } catch (err) {
    console.error('Failed to load low attendance alerts:', err);
    showToast('Error', err.message || 'Could not load alerts', 'error');
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; padding:30px; color:var(--danger-color);">
          <i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Failed to scan attendance records.
        </td>
      </tr>
    `;
  }
}

function filterAndRenderLowList() {
  const tbody = document.getElementById('lowAttendanceBody');
  if (!tbody) return;

  const search = (document.getElementById('lowSearchInput')?.value || '').toLowerCase().trim();
  const filtered = lowAttendanceCache.filter((st) => {
    if (!search) return true;
    return (
      st.name.toLowerCase().includes(search) ||
      st.usn.toLowerCase().includes(search) ||
      st.email.toLowerCase().includes(search)
    );
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; padding:40px; color:var(--text-muted);">
          <div class="empty-state">
            <div class="empty-state-icon" style="background:var(--success-bg); color:var(--success-color);">
              <i class="fas fa-user-check" aria-hidden="true"></i>
            </div>
            <h4>No Low Attendance Warnings Found</h4>
            <p>All students in this filter meet or exceed the mandatory 75% attendance criterion.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((st) => {
      const pct = st.attendancePercentage;
      const isCritical = pct < 50;

      const deficitBadge = isCritical
        ? `<span class="badge badge-danger"><span class="badge-dot"></span>Critical (&lt; 50%)</span>`
        : `<span class="badge badge-warning"><span class="badge-dot"></span>Warning (&lt; 75%)</span>`;

      const consecutiveBadge =
        st.consecutiveAbsences > 0
          ? `<span class="badge badge-danger" title="Consecutive recent absences">${Number(st.consecutiveAbsences)} days</span>`
          : `<span class="badge badge-neutral">0 days</span>`;

      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace; font-size:13px;">${escapeHTML(st.usn)}</strong></td>
          <td><div style="font-weight:700;">${escapeHTML(st.name)}</div></td>
          <td><span class="badge badge-neutral">${escapeHTML(st.department)} (Sem ${Number(st.semester)}-${escapeHTML(st.section)})</span></td>
          <td style="text-align:center;"><strong>${Number(st.classesAttended)}</strong> / ${Number(st.totalEligible)}</td>
          <td style="text-align:center;">${consecutiveBadge}</td>
          <td>
            <div class="progress-container">
              <div class="progress-bar-bg">
                <div class="progress-bar-fill fill-danger" style="width: ${Math.min(pct, 100)}%;"></div>
              </div>
              <span class="progress-text" style="color:var(--danger-color);">${pct}%</span>
            </div>
          </td>
          <td>${deficitBadge}</td>
          <td>
            <div style="font-size:12px;"><a href="mailto:${escapeHTML(st.email)}"><i class="far fa-envelope" aria-hidden="true"></i> ${escapeHTML(st.email)}</a></div>
            ${st.phone ? `<div style="font-size:11.5px; color:var(--text-muted);"><a href="tel:${escapeHTML(st.phone)}"><i class="fas fa-phone-alt" aria-hidden="true"></i> ${escapeHTML(st.phone)}</a></div>` : ''}
          </td>
          <td style="text-align:right; white-space:nowrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="notice" data-id="${escapeHTML(st._id)}" title="Preview Warning Notice">
              <i class="fas fa-envelope-open-text" aria-hidden="true"></i> Notice
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetLowFilters() {
  document.getElementById('lowSearchInput').value = '';
  document.getElementById('lowDeptFilter').value = '';
  document.getElementById('lowSemFilter').value = '';
  document.getElementById('lowSecFilter').value = '';
  loadLowAttendance();
}

async function exportDefaultersCsv() {
  const params = new URLSearchParams({ onlyLow: 'true' });
  const dept = document.getElementById('lowDeptFilter')?.value || '';
  const sem = document.getElementById('lowSemFilter')?.value || '';
  const sec = document.getElementById('lowSecFilter')?.value || '';
  if (dept) params.append('department', dept);
  if (sem) params.append('semester', sem);
  if (sec) params.append('section', sec);

  try {
    const blob = await apiFetch(`/reports/export/csv?${params.toString()}`);
    downloadBlob(blob, `low-attendance-defaulters-${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('CSV Exported', 'Defaulter list downloaded successfully.', 'success');
  } catch (err) {
    showToast('Export Failed', err.message, 'error');
  }
}

function previewWarningNotice(studentId) {
  const st = lowAttendanceCache.find((s) => s._id === studentId);
  if (!st) return;

  const body = document.getElementById('noticeModalBody');
  openDialog('noticeDialog');

  const todayStr = new Date().toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  body.innerHTML = `
    <div style="background:#ffffff; border:1px solid #cbd5e1; padding:24px; border-radius:8px; font-family:serif; line-height:1.6; color:#0f172a;">
      <div style="text-align:center; border-bottom:2px solid #0f172a; padding-bottom:12px; margin-bottom:16px;">
        <h3 style="margin:0; font-size:18px; text-transform:uppercase; letter-spacing:1px;">DEPARTMENT OF ${escapeHTML(st.department.toUpperCase())}</h3>
        <p style="margin:2px 0; font-size:12.5px; color:#475569;">OFFICE OF THE HEAD OF DEPARTMENT &bull; ATTENDANCE MONITORING CELL</p>
      </div>

      <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:16px;">
        <div><strong>Ref:</strong> AMC/WARN/2026/${escapeHTML(st.usn)}</div>
        <div><strong>Date:</strong> ${escapeHTML(todayStr)}</div>
      </div>

      <div style="margin-bottom:14px; font-size:13.5px;">
        <div><strong>To:</strong></div>
        <div><strong>${escapeHTML(st.name)}</strong> (USN: ${escapeHTML(st.usn)})</div>
        <div>Semester ${Number(st.semester)}, Section ${escapeHTML(st.section)}</div>
        <div>Email: ${escapeHTML(st.email)} | Contact: ${escapeHTML(st.phone) || 'N/A'}</div>
      </div>

      <div style="font-weight:700; margin-bottom:12px; text-decoration:underline;">
        SUB: OFFICIAL WARNING NOTICE - SEVERE ATTENDANCE DEFICIT (&lt; 75%)
      </div>

      <p style="font-size:13.5px; margin-bottom:12px;">
        This official communication serves to inform you and your parents/guardians that your recorded cumulative attendance stands at
        <strong style="color:#b91c1c; font-size:15px;">${st.attendancePercentage}%</strong>, which is critically below the mandatory
        <strong>75%</strong> requirement established by the Academic Council.
      </p>

      <table style="width:100%; border-collapse:collapse; margin-bottom:16px; font-size:12.5px;">
        <tr style="background:#f1f5f9;">
          <td style="border:1px solid #cbd5e1; padding:6px 10px;"><strong>Total Eligible Classes</strong></td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px;"><strong>Classes Attended</strong></td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px;"><strong>Classes Absent</strong></td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px;"><strong>Current Percentage</strong></td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1; padding:6px 10px;">${Number(st.totalEligible)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px; color:#059669;"><strong>${Number(st.classesAttended)}</strong></td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px; color:#dc2626;"><strong>${Number(st.classesAbsent)}</strong></td>
          <td style="border:1px solid #cbd5e1; padding:6px 10px; color:#b91c1c;"><strong>${st.attendancePercentage}%</strong></td>
        </tr>
      </table>

      <p style="font-size:13.5px; margin-bottom:20px;">
        You are advised to report to the Department Coordinator immediately along with your proctor to submit explanations for your absences.
        Failure to improve your attendance above 75% will result in disallowance from appearing in the Semester End Examinations.
      </p>

      <div style="display:flex; justify-content:space-between; margin-top:30px; font-size:13px;">
        <div>
          <div style="border-top:1px solid #000; width:140px; margin-bottom:4px;"></div>
          <span>Student Signature</span>
        </div>
        <div style="text-align:right;">
          <div style="border-top:1px solid #000; width:160px; margin-bottom:4px; margin-left:auto;"></div>
          <span>Head of Department / Proctor</span>
        </div>
      </div>
    </div>
  `;
}
