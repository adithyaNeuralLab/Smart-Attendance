// Smart Timetable, Substitutions & Academic Calendar Controller

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

document.addEventListener('DOMContentLoaded', async () => {
  await loadSubjectsAndTeachers();
  loadTodaySchedule();
  loadTimetable();
  loadSubstitutions();
  loadCalendar();

  document.getElementById('slotForm')?.addEventListener('submit', handleCreateSlot);
  document.getElementById('subForm')?.addEventListener('submit', handleCreateSub);
  document.getElementById('calEventForm')?.addEventListener('submit', handleCreateCalEvent);

  document.getElementById('timetableBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-slot]');
    if (!btn) return;
    await apiFetch(`/timetable/${encodeURIComponent(btn.getAttribute('data-del-slot'))}`, { method: 'DELETE' });
    showToast('Removed', 'Timetable slot deleted.', 'success');
    loadTimetable();
    loadTodaySchedule();
  });
});

async function loadSubjectsAndTeachers() {
  try {
    const [subjRes, teachRes] = await Promise.all([
      apiFetch('/subjects'),
      apiFetch('/teachers').catch(() => ({ data: [] }))
    ]);
    const subjOpts =
      '<option value="">-- Select Subject --</option>' +
      (subjRes.data || [])
        .map((s) => `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (${escapeHTML(s.section)})</option>`)
        .join('');
    document.getElementById('slotSubject').innerHTML = subjOpts;
    document.getElementById('subSubject').innerHTML = subjOpts;

    const teachOpts =
      '<option value="">-- Select Substitute --</option>' +
      (teachRes.data || [])
        .map((t) => `<option value="${escapeHTML(t._id)}">${escapeHTML(t.name)} (${escapeHTML(t.department)})</option>`)
        .join('');
    document.getElementById('subTeacher').innerHTML = teachOpts;

    const today = new Date().toISOString().slice(0, 10);
    document.getElementById('subDate').value = today;
    document.getElementById('calStart').value = today;
    document.getElementById('calEnd').value = today;
  } catch (err) {}
}

async function loadTodaySchedule() {
  const container = document.getElementById('todaySlotsContainer');
  try {
    const res = await apiFetch('/timetable/today');
    if (res.isHoliday) {
      container.innerHTML = `<span class="badge badge-warning">Holiday Today: ${escapeHTML(res.holidays?.[0]?.title || 'Academic Holiday')}</span>`;
      return;
    }
    const slots = res.slots || [];
    if (slots.length === 0) {
      container.innerHTML = `<span style="color:var(--text-muted); font-size:13px;">No classes scheduled for ${DAY_NAMES[res.dayOfWeek]} (${res.dateString}).</span>`;
      return;
    }
    container.innerHTML = `<div style="display:flex; gap:10px; flex-wrap:wrap;">${slots
      .map(
        (sl) => `
      <a href="attendance.html?subjectId=${encodeURIComponent(sl.subjectId?._id || '')}" class="btn btn-secondary btn-sm">
        <strong>${escapeHTML(sl.startTime)}-${escapeHTML(sl.endTime)}</strong> ${escapeHTML(sl.subjectId?.subjectCode)} (${escapeHTML(sl.room)})
      </a>`
      )
      .join('')}</div>`;
  } catch (err) {
    container.textContent = 'Unable to load schedule.';
  }
}

async function loadTimetable() {
  const tbody = document.getElementById('timetableBody');
  try {
    const res = await apiFetch('/timetable');
    const slots = res.data || [];
    tbody.innerHTML = slots
      .map(
        (sl) => `
      <tr>
        <td><strong>${DAY_NAMES[sl.dayOfWeek] || sl.dayOfWeek}</strong></td>
        <td>${escapeHTML(sl.startTime)} - ${escapeHTML(sl.endTime)}</td>
        <td><strong>${escapeHTML(sl.subjectId?.subjectCode)}</strong> ${escapeHTML(sl.subjectId?.subjectName)}</td>
        <td>Sem ${Number(sl.semester)}-${escapeHTML(sl.section)}</td>
        <td>${escapeHTML(sl.room)}</td>
        <td>${escapeHTML(sl.teacherId?.name || 'Unassigned')}</td>
        <td style="text-align:right;"><button type="button" class="btn btn-danger btn-sm" data-del-slot="${escapeHTML(sl._id)}"><i class="fas fa-trash" aria-hidden="true"></i></button></td>
      </tr>`
      )
      .join('');
  } catch (err) {}
}

async function loadSubstitutions() {
  const tbody = document.getElementById('subsBody');
  try {
    const res = await apiFetch('/timetable/substitutions');
    tbody.innerHTML = (res.data || [])
      .map(
        (s) => `
      <tr>
        <td>${escapeHTML(s.dateString)}</td>
        <td>${escapeHTML(s.subjectId?.subjectCode)}</td>
        <td>${escapeHTML(s.substituteTeacherId?.name)}</td>
        <td><span class="badge badge-success">${escapeHTML(s.status)}</span></td>
      </tr>`
      )
      .join('') || '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">No substitutions</td></tr>';
  } catch (err) {}
}

async function loadCalendar() {
  const tbody = document.getElementById('calBody');
  try {
    const res = await apiFetch('/timetable/calendar');
    tbody.innerHTML = (res.data || [])
      .map(
        (ev) => `
      <tr>
        <td>${escapeHTML(ev.startDate)}</td>
        <td><span class="badge badge-neutral">${escapeHTML(ev.eventType)}</span></td>
        <td><strong>${escapeHTML(ev.title)}</strong></td>
      </tr>`
      )
      .join('') || '<tr><td colspan="3" style="text-align:center; color:var(--text-muted);">No events</td></tr>';
  } catch (err) {}
}

async function handleCreateSlot(e) {
  e.preventDefault();
  try {
    await apiFetch('/timetable', {
      method: 'POST',
      body: {
        subjectId: document.getElementById('slotSubject').value,
        dayOfWeek: Number(document.getElementById('slotDay').value),
        startTime: document.getElementById('slotStart').value,
        endTime: document.getElementById('slotEnd').value,
        room: document.getElementById('slotRoom').value
      }
    });
    showToast('Slot Added', 'Timetable slot created.', 'success');
    loadTimetable();
    loadTodaySchedule();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function handleCreateSub(e) {
  e.preventDefault();
  try {
    await apiFetch('/timetable/substitutions', {
      method: 'POST',
      body: {
        subjectId: document.getElementById('subSubject').value,
        substituteTeacherId: document.getElementById('subTeacher').value,
        dateString: document.getElementById('subDate').value,
        reason: document.getElementById('subReason').value
      }
    });
    showToast('Substitution Assigned', 'Substitute faculty authorized for selected date.', 'success');
    loadSubstitutions();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function handleCreateCalEvent(e) {
  e.preventDefault();
  try {
    await apiFetch('/timetable/calendar', {
      method: 'POST',
      body: {
        title: document.getElementById('calTitle').value,
        eventType: document.getElementById('calType').value,
        startDate: document.getElementById('calStart').value,
        endDate: document.getElementById('calEnd').value
      }
    });
    showToast('Event Added', 'Academic calendar updated.', 'success');
    document.getElementById('calEventForm').reset();
    loadCalendar();
    loadTodaySchedule();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}
