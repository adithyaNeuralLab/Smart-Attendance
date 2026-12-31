// Attendance Marking & Session History Controller

let currentRoster = [];
let subjectsCache = [];
let approvedLeavesSet = new Set();
let selectedSubjectId = null;
let selectedDate = null;
let swipeModeActive = false;

function getLocalDateString(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

document.addEventListener('DOMContentLoaded', async () => {
  initDatePicker();
  await loadSubjectsDropdown();
  await loadTodayTimetableQuickPick();
  await loadPastSessions();
  refreshOfflineBadge();

  document.getElementById('syncOfflineBtn')?.addEventListener('click', async () => {
    if (window.OfflineSyncManager) {
      await window.OfflineSyncManager.syncQueue();
      refreshOfflineBadge();
      await loadPastSessions();
    }
  });

  window.addEventListener('offlinesync:queuechange', refreshOfflineBadge);

  document.getElementById('todayTimetableQuickBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tt-subject]');
    if (!btn) return;
    const select = document.getElementById('selectSubject');
    if (select) {
      select.value = btn.dataset.ttSubject;
      handleLoadRoster();
    }
  });

  document.getElementById('loadSessionBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    handleLoadRoster();
  });

  document.getElementById('markAllPresentBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    markAllStatus('Present');
  });

  document.getElementById('markAllAbsentBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    markAllStatus('Absent');
  });

  document.getElementById('toggleSwipeModeBtn')?.addEventListener('click', () => {
    swipeModeActive = !swipeModeActive;
    const deck = document.getElementById('swipeAttendanceDeck');
    const tableWrap = document.getElementById('rosterTableWrapper');
    if (deck) deck.style.display = swipeModeActive ? 'flex' : 'none';
    if (tableWrap) tableWrap.style.display = swipeModeActive ? 'none' : 'block';
    const btn = document.getElementById('toggleSwipeModeBtn');
    if (btn) {
      btn.innerHTML = swipeModeActive
        ? '<i class="fas fa-table" aria-hidden="true"></i> Table View'
        : '<i class="fas fa-hand-pointer" aria-hidden="true"></i> Swipe Cards Mode';
    }
    if (swipeModeActive) renderSwipeCards();
  });

  const swipeDeck = document.getElementById('swipeAttendanceDeck');
  if (swipeDeck) {
    let touchStartX = 0;
    swipeDeck.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches && e.touches[0]) touchStartX = e.touches[0].clientX;
      },
      { passive: true }
    );
    swipeDeck.addEventListener('touchend', (e) => {
      const card = e.target.closest('.swipe-student-card');
      if (!card || !e.changedTouches?.[0]) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const idx = parseInt(card.dataset.index, 10);
      if (Number.isNaN(idx)) return;
      if (dx > 45) {
        setStudentStatus(idx, 'Present');
        window.Haptics?.tap();
        renderSwipeCards();
      } else if (dx < -45) {
        setStudentStatus(idx, 'Absent');
        window.Haptics?.warn();
        renderSwipeCards();
      }
    });
    swipeDeck.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-swipe-status]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.index, 10);
      if (Number.isNaN(idx)) return;
      setStudentStatus(idx, btn.dataset.swipeStatus);
      window.Haptics?.tap();
      renderSwipeCards();
    });
  }

  document.getElementById('saveAttendanceBtnTop')?.addEventListener('click', (e) => {
    e.preventDefault();
    confirmSaveAttendance();
  });

  document.getElementById('saveAttendanceBtnBottom')?.addEventListener('click', (e) => {
    e.preventDefault();
    confirmSaveAttendance();
  });

  // Live filter within loaded roll-call roster
  const rosterFilter = document.getElementById('rosterQuickSearch');
  if (rosterFilter) {
    rosterFilter.addEventListener('input', () => renderMarkingRoster());
  }

  // Event delegation for roll-call table
  const markingTbody = document.getElementById('attendanceMarkingBody');
  if (markingTbody) {
    markingTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('.mark-btn');
      if (!btn) return;
      e.preventDefault();
      const index = parseInt(btn.getAttribute('data-index'), 10);
      const status = btn.getAttribute('data-status');
      if (!Number.isNaN(index) && status) {
        setStudentStatus(index, status);
      }
    });

    markingTbody.addEventListener('input', (e) => {
      const input = e.target.closest('.student-remark-input');
      if (!input) return;
      const index = parseInt(input.getAttribute('data-index'), 10);
      if (!Number.isNaN(index) && currentRoster[index]) {
        currentRoster[index].remarks = input.value.trim();
      }
    });
  }

  // Event delegation for past sessions table
  const pastTbody = document.getElementById('pastSessionsBody');
  if (pastTbody) {
    pastTbody.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-action="view-session"]');
      if (viewBtn) {
        viewPastSession(viewBtn.getAttribute('data-id'));
        return;
      }
      const editBtn = e.target.closest('[data-action="edit-session"]');
      if (editBtn) {
        editPastSession(editBtn.getAttribute('data-subject-id'), editBtn.getAttribute('data-date'));
        return;
      }
      const delBtn = e.target.closest('[data-action="delete-session"]');
      if (delBtn) {
        handleDeleteSession(delBtn.getAttribute('data-id'), delBtn.getAttribute('data-label'));
      }
    });
  }

  const subjSelect = document.getElementById('selectSubject');
  if (subjSelect) {
    subjSelect.addEventListener('change', () => {
      const markingCard = document.getElementById('markingCard');
      if (subjSelect.value && markingCard && markingCard.style.display !== 'none') {
        handleLoadRoster();
      }
    });
  }

  const urlParams = new URLSearchParams(window.location.search);
  const paramSubjectId = urlParams.get('subjectId');
  const paramSessionId = urlParams.get('sessionId');

  if (paramSessionId) {
    viewPastSession(paramSessionId);
  } else if (paramSubjectId && subjSelect) {
    subjSelect.value = paramSubjectId;
    handleLoadRoster();
  }
});

function initDatePicker() {
  const dateInput = document.getElementById('selectDate');
  if (dateInput) {
    const today = getLocalDateString();
    if (!dateInput.value) dateInput.value = today;
    const user = getUser();
    if (!user || user.role !== 'admin') {
      dateInput.max = today;
    }
  }
}

async function loadSubjectsDropdown() {
  try {
    const user = getUser();
    const endpoint = user && user.role === 'teacher' ? '/subjects?mySubjects=true' : '/subjects';
    const res = await apiFetch(endpoint);
    subjectsCache = res.data || [];

    // Fallback to all subjects if teacher has none assigned yet
    if (subjectsCache.length === 0 && user && user.role === 'teacher') {
      const allRes = await apiFetch('/subjects');
      subjectsCache = allRes.data || [];
    }

    const select = document.getElementById('selectSubject');
    if (!select) return;

    select.innerHTML =
      '<option value="">-- Choose Course Subject --</option>' +
      subjectsCache
        .map(
          (s) =>
            `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (${escapeHTML(s.department)} - Sem ${Number(s.semester)} Sec ${escapeHTML(s.section)})</option>`
        )
        .join('');
  } catch (err) {
    console.error('Failed to load subjects:', err);
    showToast('Error', 'Could not load subjects dropdown', 'error');
  }
}

async function handleLoadRoster() {
  const subjectSelect = document.getElementById('selectSubject');
  const dateInput = document.getElementById('selectDate');
  const remarksInput = document.getElementById('sessionRemarks');
  const alertBanner = document.getElementById('existingSessionAlert');
  const markingCard = document.getElementById('markingCard');

  const subjectId = subjectSelect ? subjectSelect.value : '';
  let date = dateInput ? dateInput.value : '';

  if (!subjectId) {
    showToast('Select Subject', 'Please select a course subject from the dropdown.', 'warning');
    subjectSelect?.focus();
    return;
  }

  if (!date) {
    date = getLocalDateString();
    if (dateInput) dateInput.value = date;
  }

  selectedSubjectId = subjectId;
  selectedDate = date;
  approvedLeavesSet = new Set();

  const btn = document.getElementById('loadSessionBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML =
      '<span class="spinner" style="width:14px;height:14px;border-width:2px;"></span> Loading...';
  }

  try {
    let checkRes = { exists: false, approvedLeaves: [] };
    try {
      checkRes = await apiFetch(
        `/attendance/check?subjectId=${encodeURIComponent(subjectId)}&date=${encodeURIComponent(date)}`
      );
    } catch (checkErr) {
      checkRes = { exists: false, approvedLeaves: [] };
    }

    if (Array.isArray(checkRes.approvedLeaves)) {
      checkRes.approvedLeaves.forEach((l) => approvedLeavesSet.add(String(l.studentId)));
    }

    if (checkRes && checkRes.exists && checkRes.data) {
      if (alertBanner) alertBanner.style.display = 'flex';
      const metaEl = document.getElementById('existingSessionMeta');
      if (metaEl) {
        const markedByName = checkRes.data.session?.markedBy?.name || 'Faculty';
        metaEl.textContent = `Attendance for this date was recorded by ${markedByName}. Saving below will update the session.`;
      }

      if (remarksInput) {
        remarksInput.value = checkRes.data.session?.remarks || '';
      }

      const rawRecords = Array.isArray(checkRes.data.records) ? checkRes.data.records : [];
      currentRoster = rawRecords.map((r) => {
        const sObj = r.studentId && typeof r.studentId === 'object' ? r.studentId : {};
        return {
          studentId: sObj._id || r.studentId || r._id,
          name: sObj.name || 'Student',
          usn: sObj.usn || '-',
          email: sObj.email || '-',
          status: r.status || 'Present',
          remarks: r.remarks || ''
        };
      });
    } else {
      if (alertBanner) alertBanner.style.display = 'none';
      if (remarksInput) remarksInput.value = '';

      const rosterRes = await apiFetch(`/subjects/${encodeURIComponent(subjectId)}/students`);
      const students = Array.isArray(rosterRes.data) ? rosterRes.data : [];

      if (students.length === 0) {
        showToast(
          'No Students Found',
          'No enrolled students found for this subject and section.',
          'warning'
        );
        if (markingCard) markingCard.style.display = 'none';
        return;
      }

      currentRoster = students.map((s) => {
        const hasLeave = approvedLeavesSet.has(String(s._id));
        return {
          studentId: s._id,
          name: s.name || 'Student',
          usn: s.usn || '-',
          email: s.email || '-',
          status: hasLeave ? 'Leave' : 'Present',
          remarks: hasLeave ? 'Approved Leave' : ''
        };
      });
    }

    const selectedSubjObj = subjectsCache.find((s) => String(s._id) === String(subjectId));
    const titleEl = document.getElementById('markingCardTitle');
    if (titleEl) {
      const subjInfo = selectedSubjObj
        ? `${selectedSubjObj.subjectCode} - ${selectedSubjObj.subjectName}`
        : 'Class';
      titleEl.textContent = `Class Roster: ${subjInfo} (${formatDate(date)})`;
    }

    if (markingCard) {
      markingCard.style.display = 'block';
      renderMarkingRoster();
      if (swipeModeActive) renderSwipeCards();
      updateLiveMetrics();
      setTimeout(() => markingCard.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    }

    showToast(
      'Roster Loaded',
      `Loaded ${currentRoster.length} students ready for roll call.`,
      'success'
    );
  } catch (err) {
    console.error('Error loading roster:', err);
    showToast('Load Error', err.message || 'Could not load class roster', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-arrow-down" aria-hidden="true"></i> Load Students';
    }
  }
}

function renderMarkingRoster() {
  const tbody = document.getElementById('attendanceMarkingBody');
  if (!tbody) return;

  const searchQuery = (document.getElementById('rosterQuickSearch')?.value || '')
    .trim()
    .toLowerCase();

  if (!currentRoster || currentRoster.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">No students in roster.</td></tr>`;
    return;
  }

  const rowsHtml = currentRoster
    .map((st, index) => {
      if (
        searchQuery &&
        !st.name.toLowerCase().includes(searchQuery) &&
        !st.usn.toLowerCase().includes(searchQuery)
      ) {
        return '';
      }

      const isPresent = st.status === 'Present';
      const isAbsent = st.status === 'Absent';
      const isLeave = st.status === 'Leave';
      const hasApprovedLeave = approvedLeavesSet.has(String(st.studentId));

      return `
        <tr data-row-index="${index}">
          <td>${index + 1}</td>
          <td><strong style="color:var(--primary-500); font-family:monospace; font-size:13px;">${escapeHTML(st.usn)}</strong></td>
          <td>
            <div style="font-weight:600;">${escapeHTML(st.name)}</div>
            ${hasApprovedLeave ? '<span class="badge badge-leave" style="margin-top:3px; font-size:10.5px;">Approved Leave Request</span>' : ''}
          </td>
          <td><small style="color:var(--text-muted);">${escapeHTML(st.email)}</small></td>
          <td>
            <div class="mark-status-group" role="group" aria-label="Attendance status for ${escapeHTML(st.name)}">
              <button type="button" class="mark-btn ${isPresent ? 'active-present' : ''}" data-index="${index}" data-status="Present">
                <i class="fas fa-check" aria-hidden="true"></i> Present
              </button>
              <button type="button" class="mark-btn ${isAbsent ? 'active-absent' : ''}" data-index="${index}" data-status="Absent">
                <i class="fas fa-times" aria-hidden="true"></i> Absent
              </button>
              <button type="button" class="mark-btn ${isLeave ? 'active-leave' : ''}" data-index="${index}" data-status="Leave">
                <i class="far fa-calendar-minus" aria-hidden="true"></i> Leave
              </button>
            </div>
          </td>
          <td>
            <input
              type="text"
              id="remark-${index}"
              name="remark-${index}"
              class="form-control student-remark-input"
              data-index="${index}"
              style="padding:5px 8px; font-size:12px;"
              placeholder="Optional note..."
              value="${escapeHTML(st.remarks || '')}"
              aria-label="Remark for ${escapeHTML(st.name)}"
            >
          </td>
        </tr>
      `;
    })
    .filter(Boolean)
    .join('');

  tbody.innerHTML =
    rowsHtml ||
    `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">No students match your quick search.</td></tr>`;
}

function setStudentStatus(index, status) {
  if (!currentRoster || !currentRoster[index]) return;
  currentRoster[index].status = status;

  const tbody = document.getElementById('attendanceMarkingBody');
  const row = tbody?.querySelector(`tr[data-row-index="${index}"]`);
  if (row) {
    row.querySelectorAll('.mark-btn').forEach((b) => {
      const bStatus = b.getAttribute('data-status');
      b.classList.remove('active-present', 'active-absent', 'active-leave');
      if (bStatus === status) {
        if (status === 'Present') b.classList.add('active-present');
        else if (status === 'Absent') b.classList.add('active-absent');
        else if (status === 'Leave') b.classList.add('active-leave');
      }
    });
  }
  updateLiveMetrics();
}

function markAllStatus(status) {
  if (!currentRoster || currentRoster.length === 0) {
    showToast('Empty Class', 'Please load a class roster before marking all.', 'warning');
    return;
  }

  currentRoster.forEach((st) => {
    st.status = status;
  });

  renderMarkingRoster();
  updateLiveMetrics();
  showToast('Bulk Updated', `Marked all ${currentRoster.length} students as ${status}.`, 'info');
}

function updateLiveMetrics() {
  const total = currentRoster ? currentRoster.length : 0;
  let present = 0;
  let absent = 0;
  let leave = 0;

  (currentRoster || []).forEach((st) => {
    if (st.status === 'Present') present++;
    else if (st.status === 'Absent') absent++;
    else if (st.status === 'Leave') leave++;
  });

  const eligible = present + absent;
  const percentage = eligible > 0 ? ((present / eligible) * 100).toFixed(1) : '0';

  const setSafe = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setSafe('liveTotal', total);
  setSafe('livePresent', present);
  setSafe('liveAbsent', absent);
  setSafe('liveLeave', leave);
  setSafe('livePercentage', `${percentage}%`);
}

async function confirmSaveAttendance() {
  if (!selectedSubjectId || !selectedDate || currentRoster.length === 0) {
    showToast('Invalid Request', 'Please load a class roster before saving.', 'error');
    return;
  }

  let present = 0;
  let absent = 0;
  let leave = 0;
  currentRoster.forEach((r) => {
    if (r.status === 'Present') present++;
    else if (r.status === 'Absent') absent++;
    else leave++;
  });

  const ok = await confirmDialog({
    title: 'Submit Attendance Session',
    message:
      `Save attendance for ${currentRoster.length} students?\n\n` +
      `Date: ${formatDate(selectedDate)}\n` +
      `Present: ${present} | Absent: ${absent} | On Leave: ${leave}`,
    confirmText: 'Save Attendance',
    cancelText: 'Review Again'
  });

  if (!ok) return;

  const remarks = document.getElementById('sessionRemarks')?.value || '';
  const recordsPayload = currentRoster.map((r) => ({
    studentId: r.studentId,
    status: r.status,
    remarks: r.remarks
  }));

  try {
    if (!navigator.onLine && window.OfflineSyncManager) {
      throw new TypeError('Offline');
    }
    const res = await apiFetch('/attendance/sessions', {
      method: 'POST',
      body: {
        subjectId: selectedSubjectId,
        date: selectedDate,
        remarks,
        records: recordsPayload
      }
    });

    showToast('Attendance Saved!', res.message || 'Attendance stored in MongoDB.', 'success');
    await loadPastSessions();
  } catch (err) {
    if ((!navigator.onLine || err instanceof TypeError) && window.OfflineSyncManager) {
      window.OfflineSyncManager.enqueueSession({
        subjectId: selectedSubjectId,
        date: selectedDate,
        remarks,
        records: recordsPayload
      });
      refreshOfflineBadge();
      showToast(
        'Saved Offline',
        'Network unavailable. Session queued locally and will auto-sync on reconnect.',
        'warning'
      );
      return;
    }
    showToast('Failed to Save', err.message || 'Error writing attendance to database', 'error');
  }
}

function refreshOfflineBadge() {
  const badge = document.getElementById('offlineQueueBadge');
  const btn = document.getElementById('syncOfflineBtn');
  if (!window.OfflineSyncManager || !badge || !btn) return;
  const count = window.OfflineSyncManager.getQueue().length;
  badge.style.display = count > 0 ? 'inline-flex' : 'none';
  btn.style.display = count > 0 ? 'inline-flex' : 'none';
  badge.textContent = `${count} queued offline`;
}

async function loadTodayTimetableQuickPick() {
  const bar = document.getElementById('todayTimetableQuickBar');
  if (!bar) return;
  try {
    const res = await apiFetch('/timetable/today');
    const slots = res.slots || [];
    if (!slots.length) return;
    bar.style.display = 'flex';
    bar.innerHTML =
      '<span style="font-size:12px; font-weight:700; color:var(--text-muted); margin-right:4px;"><i class="fas fa-clock" aria-hidden="true"></i> Today\'s Classes:</span>' +
      slots
        .map((s) => {
          const code = s.subjectId?.subjectCode || 'Class';
          const sid = s.subjectId?._id || '';
          const subFlag = s.activeSubstitution ? ' (Proxy)' : '';
          return `<button type="button" class="btn btn-secondary btn-sm" data-tt-subject="${escapeHTML(sid)}">${escapeHTML(s.startTime)} · ${escapeHTML(code)}${subFlag}</button>`;
        })
        .join('');
  } catch (_) {}
}

async function loadPastSessions() {
  const tbody = document.getElementById('pastSessionsBody');
  if (!tbody) return;

  try {
    const res = await apiFetch('/attendance/sessions');
    const sessions = res.data || [];

    if (sessions.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align:center; padding:32px; color:var(--text-muted);">
            No attendance sessions recorded yet.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = sessions
      .map((s) => {
        const subjCode = s.subjectId ? escapeHTML(s.subjectId.subjectCode) : 'Course';
        const subjName = s.subjectId ? escapeHTML(s.subjectId.subjectName) : 'Subject';
        const subjId = s.subjectId ? escapeHTML(s.subjectId._id) : '';
        const teacherName = s.markedBy ? escapeHTML(s.markedBy.name) : 'Faculty';
        const label = `${subjCode} (${s.dateString})`;

        return `
          <tr>
            <td><strong>${formatDate(s.date)}</strong></td>
            <td><strong>${subjCode}</strong>: ${subjName}</td>
            <td><span class="badge badge-neutral">${escapeHTML(s.department)} (${Number(s.semester)}-${escapeHTML(s.section)})</span></td>
            <td><span class="badge badge-success"><span class="badge-dot"></span>${Number(s.presentCount)}</span></td>
            <td><span class="badge badge-danger"><span class="badge-dot"></span>${Number(s.absentCount)}</span></td>
            <td><span class="badge badge-leave"><span class="badge-dot"></span>${Number(s.leaveCount)}</span></td>
            <td><small><i class="fas fa-user-check" aria-hidden="true"></i> ${teacherName}</small></td>
            <td><small style="color:var(--text-muted);">${escapeHTML(s.remarks) || '-'}</small></td>
            <td style="text-align: right; white-space: nowrap;">
              <button type="button" class="btn btn-secondary btn-sm" data-action="view-session" data-id="${escapeHTML(s._id)}" title="Inspect records">
                <i class="fas fa-eye" aria-hidden="true"></i> View
              </button>
              <button type="button" class="btn btn-primary btn-sm" data-action="edit-session" data-subject-id="${subjId}" data-date="${escapeHTML(s.dateString)}" title="Edit session">
                <i class="fas fa-edit" aria-hidden="true"></i> Edit
              </button>
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-session" data-id="${escapeHTML(s._id)}" data-label="${escapeHTML(label)}" title="Delete session">
                <i class="fas fa-trash-alt" aria-hidden="true"></i>
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    console.error('Failed to load past sessions:', err);
  }
}

function editPastSession(subjectId, dateString) {
  if (!subjectId) return;
  document.getElementById('selectSubject').value = subjectId;
  document.getElementById('selectDate').value = dateString;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  handleLoadRoster();
}

async function handleDeleteSession(sessionId, label) {
  const ok = await confirmDialog({
    title: 'Delete Attendance Session',
    message: `Are you sure you want to delete the attendance session for ${label}?\nAll student roll-call records for this session will be permanently removed.`,
    confirmText: 'Delete Session',
    cancelText: 'Keep Session',
    destructive: true
  });

  if (!ok) return;

  try {
    await apiFetch(`/attendance/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    showToast('Session Deleted', `Attendance session ${label} removed.`, 'success');
    loadPastSessions();
  } catch (err) {
    showToast('Delete Failed', err.message, 'error');
  }
}

async function viewPastSession(sessionId) {
  const title = document.getElementById('sessionViewerTitle');
  const body = document.getElementById('sessionViewerBody');

  openDialog('sessionViewerDialog');
  body.innerHTML =
    '<div style="text-align:center; padding:30px;"><span class="spinner"></span><p>Loading session records...</p></div>';

  try {
    const res = await apiFetch(`/attendance/sessions/${encodeURIComponent(sessionId)}`);
    const { session, records } = res.data;
    const subj = session.subjectId;
    title.textContent = `Session: ${subj ? subj.subjectCode : ''} - ${formatDate(session.date)}`;

    body.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; background:var(--surface-subtle); padding:14px; border-radius:8px; border:1px solid var(--border-color); margin-bottom:14px;">
        <div>
          <div><strong>Course:</strong> ${subj ? escapeHTML(subj.subjectName) : '-'}</div>
          <div><strong>Class:</strong> ${escapeHTML(session.department)} (Sem ${Number(session.semester)} - Section ${escapeHTML(session.section)})</div>
          <div><strong>Marked By:</strong> ${session.markedBy ? escapeHTML(session.markedBy.name) : 'Faculty'} | <strong>Date:</strong> ${formatDate(session.date)}</div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <span class="badge badge-success">${Number(session.presentCount)} Present</span>
          <span class="badge badge-danger">${Number(session.absentCount)} Absent</span>
          <span class="badge badge-leave">${Number(session.leaveCount)} Leave</span>
        </div>
      </div>

      <div class="table-responsive" tabindex="0" role="region" aria-label="Session student records" style="max-height:360px;">
        <table class="data-table" style="font-size:12.5px;">
          <thead>
            <tr>
              <th>Sl</th>
              <th>USN</th>
              <th>Student Name</th>
              <th>Status</th>
              <th>Remarks</th>
            </tr>
          </thead>
          <tbody>
            ${records
              .map((rec, i) => {
                const bClass =
                  rec.status === 'Present'
                    ? 'badge-success'
                    : rec.status === 'Absent'
                      ? 'badge-danger'
                      : 'badge-leave';
                return `
                  <tr>
                    <td>${i + 1}</td>
                    <td><strong style="color:var(--primary-500); font-family:monospace;">${escapeHTML(rec.studentId?.usn)}</strong></td>
                    <td><strong>${escapeHTML(rec.studentId?.name)}</strong></td>
                    <td><span class="badge ${bClass}"><span class="badge-dot"></span>${escapeHTML(rec.status)}</span></td>
                    <td><small style="color:var(--text-muted);">${escapeHTML(rec.remarks) || '-'}</small></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    body.innerHTML = `<div style="color:var(--danger-color); text-align:center;">Failed to load session details: ${escapeHTML(err.message)}</div>`;
  }
}

function renderSwipeCards() {
  const deck = document.getElementById('swipeAttendanceDeck');
  if (!deck) return;
  if (!currentRoster || !currentRoster.length) {
    deck.innerHTML =
      '<div style="text-align:center; padding:18px; color:var(--text-muted);">No students loaded.</div>';
    return;
  }

  deck.innerHTML =
    '<div style="font-size:12px; color:var(--text-muted); text-align:center;">Swipe right = Present &middot; Swipe left = Absent &middot; Or tap status buttons below</div>' +
    currentRoster
      .map((st, idx) => {
        const cls =
          st.status === 'Present'
            ? 'swipe-status-present'
            : st.status === 'Absent'
              ? 'swipe-status-absent'
              : 'swipe-status-leave';
        return `
          <div class="swipe-student-card ${cls}" data-index="${idx}">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div>
                <strong>${escapeHTML(st.name)}</strong>
                <div style="font-size:12px; color:var(--text-muted); font-family:monospace;">${escapeHTML(st.usn)}</div>
              </div>
              <span class="badge ${st.status === 'Present' ? 'badge-success' : st.status === 'Absent' ? 'badge-danger' : 'badge-warning'}">${escapeHTML(st.status)}</span>
            </div>
            <div class="swipe-card-actions">
              <button type="button" class="btn ${st.status === 'Present' ? 'btn-success' : 'btn-secondary'} btn-sm" data-swipe-status="Present" data-index="${idx}">Present</button>
              <button type="button" class="btn ${st.status === 'Absent' ? 'btn-danger' : 'btn-secondary'} btn-sm" data-swipe-status="Absent" data-index="${idx}">Absent</button>
              <button type="button" class="btn ${st.status === 'Leave' ? 'btn-warning' : 'btn-secondary'} btn-sm" data-swipe-status="Leave" data-index="${idx}">Leave</button>
            </div>
          </div>
        `;
      })
      .join('');
}
