// Teacher Management Controller (Admin Only)

let teachersCache = [];
let availableSubjectsCache = [];

document.addEventListener('DOMContentLoaded', () => {
  const user = getUser();
  if (!user || user.role !== 'admin') {
    window.location.href = 'dashboard.html';
    return;
  }

  loadSubjectsForDropdown();
  loadTeachers();

  document.getElementById('searchTeacherInput')?.addEventListener(
    'input',
    debounce(() => loadTeachers(), 280)
  );
  document.getElementById('deptTeacherFilter')?.addEventListener('change', loadTeachers);
  document.getElementById('resetTeacherFiltersBtn')?.addEventListener('click', resetTeacherFilters);
  document.getElementById('openAddTeacherBtn')?.addEventListener('click', openAddTeacherModal);
  document.getElementById('teacherForm')?.addEventListener('submit', handleSaveTeacher);

  document.getElementById('teachersTableBody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-action="edit"]');
    if (editBtn) {
      openEditTeacherModal(editBtn.getAttribute('data-id'));
      return;
    }
    const delBtn = e.target.closest('[data-action="delete"]');
    if (delBtn) {
      handleDeleteTeacher(delBtn.getAttribute('data-id'), delBtn.getAttribute('data-name'));
    }
  });
});

async function loadSubjectsForDropdown() {
  try {
    const res = await apiFetch('/subjects');
    availableSubjectsCache = res.data || [];
  } catch (err) {
    console.error('Failed to load subjects for dropdown:', err);
  }
}

async function loadTeachers() {
  const tbody = document.getElementById('teachersTableBody');
  if (!tbody) return;

  const search = document.getElementById('searchTeacherInput')?.value || '';
  const dept = document.getElementById('deptTeacherFilter')?.value || '';

  const params = new URLSearchParams();
  if (search) params.append('search', search);
  if (dept) params.append('department', dept);

  try {
    const res = await apiFetch(`/teachers?${params.toString()}`);
    teachersCache = res.data || [];

    const badge = document.getElementById('teacherCountBadge');
    if (badge) badge.textContent = `${teachersCache.length} faculty`;

    renderTeachersTable(teachersCache);
  } catch (err) {
    console.error('Failed to load teachers:', err);
    showToast('Error', err.message || 'Could not load teachers list', 'error');
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align:center; padding:30px; color:var(--danger-color);">
          <i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Failed to load teachers.
        </td>
      </tr>
    `;
  }
}

function renderTeachersTable(teachers) {
  const tbody = document.getElementById('teachersTableBody');
  if (!tbody) return;

  if (teachers.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align:center; padding:40px; color:var(--text-muted);">
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fas fa-user-slash" aria-hidden="true"></i></div>
            <h4>No Teachers Found</h4>
            <p>No faculty members match your current filter.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = teachers
    .map((t) => {
      const assignedSubjectsHtml =
        t.assignedSubjects && t.assignedSubjects.length > 0
          ? t.assignedSubjects
              .map(
                (s) =>
                  `<span class="badge badge-neutral" style="margin-right:4px; margin-bottom:4px;">${escapeHTML(s.subjectCode)}: ${escapeHTML(s.subjectName)}</span>`
              )
              .join(' ')
          : '<em style="color:var(--text-light); font-size:12px;">No subjects assigned yet</em>';

      return `
        <tr>
          <td><div style="font-weight:700; font-size:14px;">${escapeHTML(t.name)}</div></td>
          <td>
            <div><i class="far fa-envelope" aria-hidden="true"></i> ${escapeHTML(t.email)}</div>
            ${t.phone ? `<small style="color:var(--text-muted);"><i class="fas fa-phone-alt" aria-hidden="true"></i> ${escapeHTML(t.phone)}</small>` : ''}
          </td>
          <td><span class="badge badge-neutral">${escapeHTML(t.department)}</span></td>
          <td>
            <div style="display:flex; flex-wrap:wrap; gap:4px; max-width:400px;">${assignedSubjectsHtml}</div>
          </td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHTML(t._id)}" title="Edit Teacher">
              <i class="fas fa-edit" aria-hidden="true"></i> Edit
            </button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHTML(t._id)}" data-name="${escapeHTML(t.name)}" title="Delete Teacher">
              <i class="fas fa-trash-alt" aria-hidden="true"></i>
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetTeacherFilters() {
  document.getElementById('searchTeacherInput').value = '';
  document.getElementById('deptTeacherFilter').value = '';
  loadTeachers();
}

function populateSubjectsSelect(selectedSubjectIds = []) {
  const select = document.getElementById('modalTeacherSubjects');
  if (!select) return;

  select.innerHTML = availableSubjectsCache
    .map((s) => {
      const isSelected = selectedSubjectIds.some((id) => (typeof id === 'string' ? id : id._id) === s._id);
      return `<option value="${escapeHTML(s._id)}" ${isSelected ? 'selected' : ''}>[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (Sem ${Number(s.semester)}-${escapeHTML(s.section)})</option>`;
    })
    .join('');
}

function openAddTeacherModal() {
  document.getElementById('teacherModalTitle').innerHTML =
    '<i class="fas fa-user-plus" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Add New Teacher</span>';
  document.getElementById('teacherEditId').value = '';
  document.getElementById('teacherForm').reset();
  document.getElementById('modalTeacherPassword').required = true;
  document.getElementById('modalTeacherPasswordLabel').textContent = 'Login Password *';
  populateSubjectsSelect([]);
  openDialog('teacherDialog');
}

function openEditTeacherModal(id) {
  const teacher = teachersCache.find((t) => t._id === id);
  if (!teacher) return;

  document.getElementById('teacherModalTitle').innerHTML =
    '<i class="fas fa-user-edit" style="color:var(--primary-500);" aria-hidden="true"></i> <span>Edit Teacher Details</span>';
  document.getElementById('teacherEditId').value = teacher._id;
  document.getElementById('modalTeacherName').value = teacher.name;
  document.getElementById('modalTeacherEmail').value = teacher.email;
  document.getElementById('modalTeacherDept').value = teacher.department;
  document.getElementById('modalTeacherPhone').value = teacher.phone || '';
  document.getElementById('modalTeacherPassword').value = '';
  document.getElementById('modalTeacherPassword').required = false;
  document.getElementById('modalTeacherPasswordLabel').textContent = 'Login Password (leave empty to keep unchanged)';

  populateSubjectsSelect(teacher.assignedSubjects || []);
  openDialog('teacherDialog');
}

async function handleSaveTeacher(e) {
  e.preventDefault();

  const editId = document.getElementById('teacherEditId').value;
  const name = document.getElementById('modalTeacherName').value.trim();
  const email = document.getElementById('modalTeacherEmail').value.trim().toLowerCase();
  const department = document.getElementById('modalTeacherDept').value;
  const phone = document.getElementById('modalTeacherPhone').value.trim();
  const password = document.getElementById('modalTeacherPassword').value;

  const select = document.getElementById('modalTeacherSubjects');
  const assignedSubjects = Array.from(select.selectedOptions).map((opt) => opt.value);

  const saveBtn = document.getElementById('saveTeacherBtn');
  saveBtn.disabled = true;

  try {
    const payload = { name, email, department, phone, assignedSubjects };
    if (password) payload.password = password;

    if (editId) {
      await apiFetch(`/teachers/${encodeURIComponent(editId)}`, { method: 'PUT', body: payload });
      showToast('Teacher Updated', `Profile for ${name} updated.`, 'success');
    } else {
      if (!password) throw new Error('Please enter a password for the new teacher account.');
      await apiFetch('/teachers', { method: 'POST', body: payload });
      showToast('Teacher Added', `Account for ${name} registered.`, 'success');
    }

    closeDialog('teacherDialog');
    loadTeachers();
  } catch (err) {
    showToast('Failed to Save', err.message, 'error');
  } finally {
    saveBtn.disabled = false;
  }
}

async function handleDeleteTeacher(id, name) {
  const ok = await confirmDialog({
    title: 'Delete Teacher',
    message: `Are you sure you want to delete teacher "${name}"?\nTheir portal login and subject assignments will be removed.`,
    confirmText: 'Delete Teacher',
    cancelText: 'Cancel',
    destructive: true
  });
  if (!ok) return;

  try {
    await apiFetch(`/teachers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast('Teacher Deleted', `Teacher "${name}" removed.`, 'success');
    loadTeachers();
  } catch (err) {
    showToast('Delete Failed', err.message, 'error');
  }
}
