// Subject and Curriculum Management Controller

let subjectsCache = [];
let teachersListCache = [];

document.addEventListener('DOMContentLoaded', () => {
  const user = getUser();
  if (user && user.role === 'admin') {
    loadTeachersList();
  }
  loadSubjects();

  ['deptSubjectFilter', 'semSubjectFilter', 'secSubjectFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', loadSubjects);
  });

  document.getElementById('resetSubjectFiltersBtn')?.addEventListener('click', resetSubjectFilters);
  document.getElementById('openAddSubjectBtn')?.addEventListener('click', openAddSubjectModal);
  document.getElementById('subjectForm')?.addEventListener('submit', handleSaveSubject);

  document.getElementById('subjectsTableBody')?.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('[data-action="students"]');
    if (viewBtn) {
      viewSubjectStudents(
        viewBtn.getAttribute('data-id'),
        viewBtn.getAttribute('data-name'),
        viewBtn.getAttribute('data-code')
      );
      return;
    }
    const editBtn = e.target.closest('[data-action="edit"]');
    if (editBtn) {
      openEditSubjectModal(editBtn.getAttribute('data-id'));
      return;
    }
    const delBtn = e.target.closest('[data-action="delete"]');
    if (delBtn) {
      handleDeleteSubject(delBtn.getAttribute('data-id'), delBtn.getAttribute('data-name'));
    }
  });
});

async function loadTeachersList() {
  try {
    const res = await apiFetch('/teachers');
    teachersListCache = res.data || [];
    populateTeacherDropdown();
  } catch (err) {
    console.error('Failed to load teachers for subject assignment:', err);
  }
}

function populateTeacherDropdown(selectedId = '') {
  const select = document.getElementById('modalSubjectTeacher');
  if (!select) return;

  select.innerHTML =
    '<option value="">-- No Teacher Assigned --</option>' +
    teachersListCache
      .map(
        (t) =>
          `<option value="${escapeHTML(t._id)}" ${selectedId === t._id ? 'selected' : ''}>${escapeHTML(t.name)} (${escapeHTML(t.department)})</option>`
      )
      .join('');
}

async function loadSubjects() {
  const tbody = document.getElementById('subjectsTableBody');
  if (!tbody) return;

  const dept = document.getElementById('deptSubjectFilter')?.value || '';
  const sem = document.getElementById('semSubjectFilter')?.value || '';
  const sec = document.getElementById('secSubjectFilter')?.value || '';

  const params = new URLSearchParams();
  if (dept) params.append('department', dept);
  if (sem) params.append('semester', sem);
  if (sec) params.append('section', sec);

  try {
    const res = await apiFetch(`/subjects?${params.toString()}`);
    subjectsCache = res.data || [];

    const badge = document.getElementById('subjectCountBadge');
    if (badge) badge.textContent = `${subjectsCache.length} subjects`;

    renderSubjectsTable(subjectsCache);
  } catch (err) {
    console.error('Failed to load subjects:', err);
    showToast('Error', err.message || 'Could not load subjects', 'error');
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding:30px; color:var(--danger-color);">
          <i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Failed to load subjects.
        </td>
      </tr>
    `;
  }
}

function renderSubjectsTable(subjects) {
  const tbody = document.getElementById('subjectsTableBody');
  if (!tbody) return;

  if (subjects.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding:40px; color:var(--text-muted);">
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fas fa-book" aria-hidden="true"></i></div>
            <h4>No Subjects Found</h4>
            <p>No course subjects match your filter selection.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  const currentUser = getUser();
  const isAdmin = currentUser && currentUser.role === 'admin';

  tbody.innerHTML = subjects
    .map((s) => {
      const teacherInfo = s.teacherId
        ? `<div style="font-weight:600; font-size:13px;"><i class="fas fa-user-tie" aria-hidden="true"></i> ${escapeHTML(s.teacherId.name)}</div><small style="color:var(--text-muted);">${escapeHTML(s.teacherId.email)}</small>`
        : '<em style="color:var(--text-light); font-size:12px;">Unassigned</em>';

      const adminButtons = isAdmin
        ? `
          <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHTML(s._id)}" title="Edit Subject">
            <i class="fas fa-edit" aria-hidden="true"></i>
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHTML(s._id)}" data-name="${escapeHTML(s.subjectName)}" title="Delete Subject">
            <i class="fas fa-trash-alt" aria-hidden="true"></i>
          </button>
        `
        : '';

      return `
        <tr>
          <td><strong style="color:var(--primary-500); font-family:monospace; font-size:14px;">${escapeHTML(s.subjectCode)}</strong></td>
          <td><div style="font-weight:600;">${escapeHTML(s.subjectName)}</div></td>
          <td><span style="font-size:12.5px;">${escapeHTML(s.department)}</span></td>
          <td><span class="badge badge-neutral">Sem ${Number(s.semester)} - Section ${escapeHTML(s.section)}</span></td>
          <td>${teacherInfo}</td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="students" data-id="${escapeHTML(s._id)}" data-name="${escapeHTML(s.subjectName)}" data-code="${escapeHTML(s.subjectCode)}" title="View Registered Students">
              <i class="fas fa-users" aria-hidden="true"></i> Students
            </button>
            <a href="attendance.html?subjectId=${encodeURIComponent(s._id)}" class="btn btn-primary btn-sm" title="Mark Attendance for this class">
              <i class="fas fa-check" aria-hidden="true"></i> Attendance
            </a>
            ${adminButtons}
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetSubjectFilters() {
  document.getElementById('deptSubjectFilter').value = '';
  document.getElementById('semSubjectFilter').value = '';
  document.getElementById('secSubjectFilter').value = '';
  loadSubjects();
}

function openAddSubjectModal() {
  document.getElementById('subjectModalTitle').innerHTML =
    '<i class="fas fa-book" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Add New Subject</span>';
  document.getElementById('subjectEditId').value = '';
  document.getElementById('subjectForm').reset();
  populateTeacherDropdown('');
  openDialog('subjectDialog');
}

function openEditSubjectModal(id) {
  const subj = subjectsCache.find((s) => s._id === id);
  if (!subj) return;

  document.getElementById('subjectModalTitle').innerHTML =
    '<i class="fas fa-edit" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Edit Subject</span>';
  document.getElementById('subjectEditId').value = subj._id;
  document.getElementById('modalSubjectName').value = subj.subjectName;
  document.getElementById('modalSubjectCode').value = subj.subjectCode;
  document.getElementById('modalSubjectDept').value = subj.department;
  document.getElementById('modalSubjectSem').value = subj.semester;
  document.getElementById('modalSubjectSec').value = subj.section;

  const currentTeacherId = subj.teacherId ? subj.teacherId._id || subj.teacherId : '';
  populateTeacherDropdown(currentTeacherId);
  openDialog('subjectDialog');
}

async function handleSaveSubject(e) {
  e.preventDefault();

  const editId = document.getElementById('subjectEditId').value;
  const subjectName = document.getElementById('modalSubjectName').value.trim();
  const subjectCode = document.getElementById('modalSubjectCode').value.trim().toUpperCase();
  const department = document.getElementById('modalSubjectDept').value;
  const semester = document.getElementById('modalSubjectSem').value;
  const section = document.getElementById('modalSubjectSec').value.trim().toUpperCase();
  const teacherId = document.getElementById('modalSubjectTeacher').value || null;

  const saveBtn = document.getElementById('saveSubjectBtn');
  saveBtn.disabled = true;

  try {
    const payload = { subjectName, subjectCode, department, semester, section, teacherId };

    if (editId) {
      await apiFetch(`/subjects/${encodeURIComponent(editId)}`, { method: 'PUT', body: payload });
      showToast('Subject Updated', `Subject ${subjectName} updated.`, 'success');
    } else {
      await apiFetch('/subjects', { method: 'POST', body: payload });
      showToast('Subject Created', `Subject ${subjectName} registered.`, 'success');
    }

    closeDialog('subjectDialog');
    loadSubjects();
  } catch (err) {
    showToast('Failed to Save', err.message, 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

async function handleDeleteSubject(id, name) {
  const ok = await confirmDialog({
    title: 'Delete Subject',
    message: `Are you sure you want to delete subject "${name}"?\nNote: Deletion is blocked if attendance sessions are already linked to this course.`,
    confirmText: 'Delete Subject',
    cancelText: 'Cancel',
    destructive: true
  });
  if (!ok) return;

  try {
    await apiFetch(`/subjects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast('Subject Deleted', `Subject "${name}" deleted.`, 'success');
    loadSubjects();
  } catch (err) {
    showToast('Cannot Delete Subject', err.message, 'error');
  }
}

async function viewSubjectStudents(id, name, code) {
  const title = document.getElementById('subjectStudentsModalTitle');
  const body = document.getElementById('subjectStudentsModalBody');

  openDialog('subjectStudentsDialog');
  title.textContent = `Enrolled Students: ${code} - ${name}`;
  body.innerHTML = '<div style="text-align:center; padding:30px;"><span class="spinner"></span><p>Loading roster...</p></div>';

  try {
    const res = await apiFetch(`/subjects/${encodeURIComponent(id)}/students`);
    const students = res.data || [];

    if (students.length === 0) {
      body.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fas fa-users-slash" aria-hidden="true"></i></div>
          <h4>No Students Registered</h4>
          <p>No students match ${escapeHTML(res.subject.department)}, Semester ${Number(res.subject.semester)}, Section ${escapeHTML(res.subject.section)}.</p>
        </div>
      `;
      return;
    }

    body.innerHTML = `
      <div style="margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><strong>Department:</strong> ${escapeHTML(res.subject.department)} | <strong>Class:</strong> Sem ${Number(res.subject.semester)} - Section ${escapeHTML(res.subject.section)}</div>
        <span class="badge badge-success">${students.length} Enrolled</span>
      </div>
      <div class="table-responsive" tabindex="0" role="region" aria-label="Enrolled students" style="max-height:360px;">
        <table class="data-table" style="font-size:12.5px;">
          <thead>
            <tr>
              <th>Sl</th>
              <th>USN</th>
              <th>Student Name</th>
              <th>Email</th>
              <th>Phone</th>
            </tr>
          </thead>
          <tbody>
            ${students
              .map(
                (st, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td><strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(st.usn)}</strong></td>
                <td><strong>${escapeHTML(st.name)}</strong></td>
                <td>${escapeHTML(st.email)}</td>
                <td>${escapeHTML(st.phone) || '-'}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    body.innerHTML = `<div style="color:var(--danger-color); text-align:center;">Failed to load roster: ${escapeHTML(err.message)}</div>`;
  }
}
