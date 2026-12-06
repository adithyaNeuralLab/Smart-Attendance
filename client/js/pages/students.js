// Student Management Controller (Pagination, Sorting, Bulk CSV Import & Native Dialogs)

let studentsCache = [];
let currentPage = 1;
let totalPages = 1;
let currentSortBy = 'usn';
let currentSortOrder = 'asc';

document.addEventListener('DOMContentLoaded', () => {
  loadStudents();

  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener(
      'input',
      debounce(() => {
        currentPage = 1;
        loadStudents();
      }, 280)
    );
  }

  ['deptFilter', 'semFilter', 'secFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      currentPage = 1;
      loadStudents();
    });
  });

  document.getElementById('resetStudentFiltersBtn')?.addEventListener('click', resetFilters);
  document.getElementById('openAddStudentBtn')?.addEventListener('click', openAddStudentModal);
  document.getElementById('openBulkImportBtn')?.addEventListener('click', () => openDialog('bulkImportDialog'));
  document.getElementById('bulkImportForm')?.addEventListener('submit', handleBulkImport);
  document.getElementById('studentForm')?.addEventListener('submit', handleSaveStudent);

  document.getElementById('prevStudentsPageBtn')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      loadStudents();
    }
  });
  document.getElementById('nextStudentsPageBtn')?.addEventListener('click', () => {
    if (currentPage < totalPages) {
      currentPage++;
      loadStudents();
    }
  });

  // Sortable table headers
  document.querySelectorAll('[data-sort-field]').forEach((th) => {
    th.addEventListener('click', () => {
      const field = th.getAttribute('data-sort-field');
      if (currentSortBy === field) {
        currentSortOrder = currentSortOrder === 'asc' ? 'desc' : 'asc';
      } else {
        currentSortBy = field;
        currentSortOrder = 'asc';
      }
      currentPage = 1;
      loadStudents();
    });
  });

  // Event delegation on table rows
  const tbody = document.getElementById('studentsTableBody');
  if (tbody) {
    tbody.addEventListener('click', (e) => {
      const detailsBtn = e.target.closest('[data-action="details"]');
      if (detailsBtn) {
        viewStudentDetails(detailsBtn.getAttribute('data-id'));
        return;
      }
      const editBtn = e.target.closest('[data-action="edit"]');
      if (editBtn) {
        openEditStudentModal(editBtn.getAttribute('data-id'));
        return;
      }
      const delBtn = e.target.closest('[data-action="delete"]');
      if (delBtn) {
        handleDeleteStudent(delBtn.getAttribute('data-id'), delBtn.getAttribute('data-name'));
      }
    });
  }
});

async function loadStudents() {
  const tbody = document.getElementById('studentsTableBody');
  if (!tbody) return;

  const search = document.getElementById('searchInput')?.value || '';
  const dept = document.getElementById('deptFilter')?.value || '';
  const sem = document.getElementById('semFilter')?.value || '';
  const sec = document.getElementById('secFilter')?.value || '';

  const params = new URLSearchParams({
    page: String(currentPage),
    limit: '25',
    sortBy: currentSortBy,
    sortOrder: currentSortOrder
  });
  if (search) params.append('search', search);
  if (dept) params.append('department', dept);
  if (sem) params.append('semester', sem);
  if (sec) params.append('section', sec);

  try {
    const res = await apiFetch(`/students?${params.toString()}`);
    studentsCache = res.data || [];
    totalPages = res.totalPages || 1;
    currentPage = res.page || 1;

    const countBadge = document.getElementById('studentCountBadge');
    if (countBadge) countBadge.textContent = `${res.total ?? studentsCache.length} students`;

    const pageInfo = document.getElementById('studentsPageInfo');
    if (pageInfo) pageInfo.textContent = `Page ${currentPage} of ${totalPages} (${res.total ?? studentsCache.length} total)`;

    const prevBtn = document.getElementById('prevStudentsPageBtn');
    const nextBtn = document.getElementById('nextStudentsPageBtn');
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

    renderStudentsTable(studentsCache);
  } catch (err) {
    console.error('Failed to load students:', err);
    showToast('Error', err.message || 'Could not load student list', 'error');
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align:center; padding:30px; color:var(--danger-color);">
          <i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Failed to load students.
        </td>
      </tr>
    `;
  }
}

function renderStudentsTable(students) {
  const tbody = document.getElementById('studentsTableBody');
  if (!tbody) return;

  if (students.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align:center; padding:40px; color:var(--text-muted);">
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fas fa-user-slash" aria-hidden="true"></i></div>
            <h4>No Students Found</h4>
            <p>No student records matched your search or filters.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  const currentUser = getUser();
  const isAdmin = currentUser && currentUser.role === 'admin';

  tbody.innerHTML = students
    .map((s) => {
      const stats = s.stats || { attendancePercentage: 0, eligibleClasses: 0, present: 0 };
      const pct = stats.attendancePercentage || 0;

      let badgeClass = 'badge-danger';
      let fillClass = 'fill-danger';
      let statusText = 'Low Attendance';

      if (pct >= 90) {
        badgeClass = 'badge-success';
        fillClass = 'fill-success';
        statusText = 'Excellent';
      } else if (pct >= 75) {
        badgeClass = 'badge-warning';
        fillClass = 'fill-warning';
        statusText = 'Good';
      }

      const adminButtons = isAdmin
        ? `
          <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHTML(s._id)}" title="Edit Student">
            <i class="fas fa-edit" aria-hidden="true"></i>
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHTML(s._id)}" data-name="${escapeHTML(s.name)}" title="Delete Student">
            <i class="fas fa-trash-alt" aria-hidden="true"></i>
          </button>
        `
        : '';

      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace; font-size:13px;">${escapeHTML(s.usn)}</strong></td>
          <td><div style="font-weight:600;">${escapeHTML(s.name)}</div></td>
          <td><span style="font-size:12.5px;">${escapeHTML(s.department)}</span></td>
          <td><span class="badge badge-neutral">Sem ${Number(s.semester)} - ${escapeHTML(s.section)}</span></td>
          <td>
            <div style="font-size:12px;"><i class="far fa-envelope" aria-hidden="true"></i> ${escapeHTML(s.email)}</div>
            ${s.phone ? `<div style="font-size:11.5px; color:var(--text-muted);"><i class="fas fa-phone-alt" aria-hidden="true"></i> ${escapeHTML(s.phone)}</div>` : ''}
          </td>
          <td>
            <div class="progress-container">
              <div class="progress-bar-bg">
                <div class="progress-bar-fill ${fillClass}" style="width: ${Math.min(pct, 100)}%;"></div>
              </div>
              <span class="progress-text">${pct}%</span>
            </div>
            <small style="color:var(--text-muted); font-size:11px;">${Number(stats.present || 0)}/${Number(stats.eligibleClasses || 0)} classes</small>
          </td>
          <td><span class="badge ${badgeClass}"><span class="badge-dot"></span>${statusText}</span></td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="details" data-id="${escapeHTML(s._id)}" title="View Full Report">
              <i class="fas fa-chart-pie" aria-hidden="true"></i> Details
            </button>
            ${adminButtons}
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetFilters() {
  document.getElementById('searchInput').value = '';
  document.getElementById('deptFilter').value = '';
  document.getElementById('semFilter').value = '';
  document.getElementById('secFilter').value = '';
  currentPage = 1;
  loadStudents();
}

function openAddStudentModal() {
  document.getElementById('studentModalTitle').innerHTML =
    '<i class="fas fa-user-plus" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Add New Student</span>';
  document.getElementById('studentEditId').value = '';
  document.getElementById('studentForm').reset();
  openDialog('studentDialog');
}

function openEditStudentModal(id) {
  const student = studentsCache.find((s) => s._id === id);
  if (!student) return;

  document.getElementById('studentModalTitle').innerHTML =
    '<i class="fas fa-user-edit" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Edit Student Details</span>';
  document.getElementById('studentEditId').value = student._id;
  document.getElementById('modalStudentName').value = student.name;
  document.getElementById('modalStudentUSN').value = student.usn;
  document.getElementById('modalStudentEmail').value = student.email;
  document.getElementById('modalStudentDept').value = student.department;
  document.getElementById('modalStudentSem').value = student.semester;
  document.getElementById('modalStudentSec').value = student.section;
  document.getElementById('modalStudentPhone').value = student.phone || '';
  openDialog('studentDialog');
}

async function handleSaveStudent(e) {
  e.preventDefault();

  const editId = document.getElementById('studentEditId').value;
  const name = document.getElementById('modalStudentName').value.trim();
  const usn = document.getElementById('modalStudentUSN').value.trim().toUpperCase();
  const email = document.getElementById('modalStudentEmail').value.trim().toLowerCase();
  const department = document.getElementById('modalStudentDept').value;
  const semester = document.getElementById('modalStudentSem').value;
  const section = document.getElementById('modalStudentSec').value.trim().toUpperCase();
  const phone = document.getElementById('modalStudentPhone').value.trim();

  const saveBtn = document.getElementById('saveStudentBtn');
  saveBtn.disabled = true;

  try {
    const payload = { name, usn, email, department, semester, section, phone };

    if (editId) {
      await apiFetch(`/students/${encodeURIComponent(editId)}`, { method: 'PUT', body: payload });
      showToast('Student Updated', `Student ${name} updated successfully.`, 'success');
    } else {
      await apiFetch('/students', { method: 'POST', body: payload });
      showToast('Student Added', `Student ${name} registered successfully.`, 'success');
    }

    closeDialog('studentDialog');
    loadStudents();
  } catch (err) {
    showToast('Failed to Save', err.message || 'Please check form input', 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

async function handleBulkImport(e) {
  e.preventDefault();
  const rawText = document.getElementById('bulkCsvInput')?.value || '';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    showToast('Empty Input', 'Paste at least one CSV student line.', 'warning');
    return;
  }

  const students = lines
    .filter((line) => !line.toLowerCase().startsWith('usn,'))
    .map((line) => {
      const [usn, name, email, department, semester, section, phone] = line.split(',').map((c) => (c || '').trim());
      return { usn, name, email, department, semester: Number(semester), section, phone };
    });

  const submitBtn = document.getElementById('submitBulkImportBtn');
  submitBtn.disabled = true;

  try {
    const res = await apiFetch('/students/bulk', {
      method: 'POST',
      body: { students }
    });
    showToast('Bulk Import Complete', res.message, res.importedCount > 0 ? 'success' : 'warning');
    if (res.importedCount > 0) {
      closeDialog('bulkImportDialog');
      document.getElementById('bulkImportForm').reset();
      loadStudents();
    }
  } catch (err) {
    showToast('Import Failed', err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
}

async function handleDeleteStudent(id, name) {
  const ok = await confirmDialog({
    title: 'Delete Student',
    message: `Are you sure you want to delete student "${name}"?\nAll associated attendance records and leave requests will be permanently removed.`,
    confirmText: 'Delete Student',
    cancelText: 'Cancel',
    destructive: true
  });
  if (!ok) return;

  try {
    await apiFetch(`/students/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast('Student Deleted', `Student "${name}" has been removed.`, 'success');
    loadStudents();
  } catch (err) {
    showToast('Delete Failed', err.message, 'error');
  }
}

async function viewStudentDetails(id) {
  const body = document.getElementById('detailModalBody');
  const title = document.getElementById('detailStudentName');

  openDialog('studentDetailDialog');
  body.innerHTML = '<div style="text-align:center; padding:30px;"><span class="spinner"></span><p>Loading analytics...</p></div>';

  try {
    const res = await apiFetch(`/students/${encodeURIComponent(id)}`);
    const student = res.data;
    const a = student.analytics;

    title.textContent = `${student.name} (${student.usn})`;
    const badgeClass =
      a.overallPercentage >= 90 ? 'badge-success' : a.overallPercentage >= 75 ? 'badge-warning' : 'badge-danger';

    body.innerHTML = `
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap:12px; margin-bottom:16px;">
        <div style="background:var(--surface-subtle); border:1px solid var(--border-color); border-radius:8px; padding:12px; text-align:center;">
          <small style="color:var(--text-muted);">Overall</small>
          <div style="font-size:20px; font-weight:800; color:var(--primary-500);">${a.overallPercentage}%</div>
          <span class="badge ${badgeClass}"><span class="badge-dot"></span>${escapeHTML(a.status)}</span>
        </div>
        <div style="background:var(--surface-subtle); border:1px solid var(--border-color); border-radius:8px; padding:12px; text-align:center;">
          <small style="color:var(--text-muted);">Attended</small>
          <div style="font-size:20px; font-weight:800; color:var(--success-color);">${Number(a.overallPresent)}</div>
          <small style="color:var(--text-muted);">of ${Number(a.overallEligible)} eligible</small>
        </div>
        <div style="background:var(--surface-subtle); border:1px solid var(--border-color); border-radius:8px; padding:12px; text-align:center;">
          <small style="color:var(--text-muted);">Absent</small>
          <div style="font-size:20px; font-weight:800; color:var(--danger-color);">${Number(a.overallAbsent)}</div>
          <small style="color:var(--text-muted);">Unexcused</small>
        </div>
        <div style="background:var(--surface-subtle); border:1px solid var(--border-color); border-radius:8px; padding:12px; text-align:center;">
          <small style="color:var(--text-muted);">Approved Leave</small>
          <div style="font-size:20px; font-weight:800; color:var(--leave-color);">${Number(a.overallLeave)}</div>
          <small style="color:var(--text-muted);">Exempt</small>
        </div>
      </div>

      <h4 style="font-size:14px; font-weight:700; margin-bottom:8px;">Subject-Wise Breakdown</h4>
      <div class="table-responsive" tabindex="0" role="region" aria-label="Subject-wise student breakdown" style="margin-bottom:16px;">
        <table class="data-table" style="font-size:12.5px;">
          <thead>
            <tr>
              <th>Subject</th>
              <th>Eligible</th>
              <th>Present</th>
              <th>Absent</th>
              <th>Leave</th>
              <th>%</th>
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
                : '<tr><td colspan="6" style="text-align:center;">No subject records found</td></tr>'
            }
          </tbody>
        </table>
      </div>

      <h4 style="font-size:14px; font-weight:700; margin-bottom:8px;">Recent Class Log History</h4>
      <div class="table-responsive" tabindex="0" role="region" aria-label="Recent student logs" style="max-height:200px;">
        <table class="data-table" style="font-size:12px;">
          <thead>
            <tr>
              <th>Date</th>
              <th>Subject</th>
              <th>Status</th>
              <th>Marked At</th>
            </tr>
          </thead>
          <tbody>
            ${
              a.recentRecords.length > 0
                ? a.recentRecords
                    .map((rec) => {
                      const statBadge =
                        rec.status === 'Present'
                          ? 'badge-success'
                          : rec.status === 'Absent'
                          ? 'badge-danger'
                          : 'badge-leave';
                      return `
                        <tr>
                          <td>${formatDate(rec.date)}</td>
                          <td>${rec.subjectId ? escapeHTML(rec.subjectId.subjectCode) : 'Subject'}</td>
                          <td><span class="badge ${statBadge}"><span class="badge-dot"></span>${escapeHTML(rec.status)}</span></td>
                          <td><small style="color:var(--text-muted);">${formatDate(rec.markedAt)}</small></td>
                        </tr>`;
                    })
                    .join('')
                : '<tr><td colspan="4" style="text-align:center;">No log entries</td></tr>'
            }
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    body.innerHTML = `<div style="color:var(--danger-color); text-align:center;">Failed to load student details: ${escapeHTML(err.message)}</div>`;
  }
}
