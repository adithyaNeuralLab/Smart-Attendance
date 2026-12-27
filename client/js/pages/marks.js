// Faculty / HoD / Admin Academic Marks Entry Grid, Bulk Excel/CSV Paste, Lock & CO/PO Controller

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin', 'hod', 'coordinator', 'teacher']);
  if (!user) return;
  if (typeof populateUserProfile === 'function') populateUserProfile();

  const canLock = user.role === 'admin' || user.role === 'hod';
  const assessSelect = document.getElementById('activeAssessmentSelect');
  const gridBody = document.getElementById('marksGridBody');
  const lockBtn = document.getElementById('lockAssessmentBtn');
  const saveBtn = document.getElementById('saveMarksGridBtn');
  const lockBadge = document.getElementById('gridLockBadge');

  const todayStr = new Date().toISOString().slice(0, 10);
  const dateInput = document.getElementById('assessDateInput');
  if (dateInput && !dateInput.value) dateInput.value = todayStr;

  let currentAssessment = null;

  document.getElementById('assessCoPoToggle')?.addEventListener('change', (e) => {
    const box = document.getElementById('coPoFieldsBox');
    if (box) box.style.display = e.target.checked ? 'grid' : 'none';
  });

  async function loadSubjects() {
    try {
      const res = await apiFetch('/subjects');
      const subjects = res.data || [];
      document.getElementById('assessSubjectSelect').innerHTML =
        '<option value="">-- Select Subject --</option>' +
        subjects
          .map(
            (s) =>
              `<option value="${escapeHTML(s._id)}">[${escapeHTML(s.subjectCode)}] ${escapeHTML(s.subjectName)} (S${Number(s.semester)}-${escapeHTML(s.section)})</option>`
          )
          .join('');
    } catch (_err) {}
  }

  async function loadAssessments(selectId = null) {
    try {
      const res = await apiFetch('/marks/assessments');
      const list = res.data || [];
      assessSelect.innerHTML =
        '<option value="">-- Select Assessment --</option>' +
        list
          .map(
            (a) =>
              `<option value="${escapeHTML(a._id)}">[${escapeHTML(a.subjectId?.subjectCode || '')}] ${escapeHTML(a.title)} (${escapeHTML(a.type)}, /${Number(a.maxMarks)})${a.locked ? ' [LOCKED]' : ''}</option>`
          )
          .join('');

      const targetId = selectId || (list[0] ? list[0]._id : '');
      if (targetId) {
        assessSelect.value = targetId;
        await loadGrid(targetId);
      }
    } catch (err) {
      showToast('Load Error', err.message, 'error');
    }
  }

  async function loadGrid(assessmentId) {
    if (!assessmentId) {
      currentAssessment = null;
      gridBody.innerHTML =
        '<tr><td colspan="5" style="text-align:center; padding:18px; color:var(--text-muted);">Select an assessment to load marks.</td></tr>';
      return;
    }

    try {
      const res = await apiFetch(`/marks/assessments/${encodeURIComponent(assessmentId)}/grid`);
      const { assessment, rows } = res.data;
      currentAssessment = assessment;

      document.getElementById('gridMarksColHeader').textContent =
        `Marks (Max ${assessment.maxMarks})`;
      lockBadge.textContent = assessment.locked
        ? `Locked by ${assessment.lockedByName || 'HoD'}`
        : `Open (Weight ${assessment.weight}%)`;
      lockBadge.className = `badge ${assessment.locked ? 'badge-danger' : 'badge-success'}`;

      saveBtn.disabled = Boolean(assessment.locked);
      if (canLock && !assessment.locked) {
        lockBtn.style.display = 'inline-flex';
      } else {
        lockBtn.style.display = 'none';
      }

      if (!rows.length) {
        gridBody.innerHTML =
          '<tr><td colspan="5" style="text-align:center; padding:18px;">No enrolled students found.</td></tr>';
        return;
      }

      const disAttr = assessment.locked ? ' disabled' : '';
      gridBody.innerHTML = rows
        .map(
          (
            r,
            idx
          ) => `<tr data-student-id="${escapeHTML(r.studentId)}" data-usn="${escapeHTML(r.usn)}">
            <td><strong>${escapeHTML(r.usn)}</strong></td>
            <td>${escapeHTML(r.name)}</td>
            <td>
              <input type="number" step="0.5" min="0" max="${Number(assessment.maxMarks)}"
                class="form-control grid-mark-input" data-row-idx="${idx}"
                value="${r.marks !== null && r.marks !== undefined ? Number(r.marks) : ''}"
                placeholder="0 - ${Number(assessment.maxMarks)}"
                style="width:110px; padding:4px 8px;"${disAttr}${r.absentFlag ? ' disabled' : ''}>
            </td>
            <td>
              <label style="display:inline-flex; align-items:center; gap:6px; font-size:12px;">
                <input type="checkbox" class="grid-absent-chk"${r.absentFlag ? ' checked' : ''}${disAttr}> AB
              </label>
            </td>
            <td>
              <input type="text" class="form-control grid-remark-input" value="${escapeHTML(r.remarks || '')}" maxlength="200" placeholder="Optional note" style="padding:4px 8px;"${disAttr}>
            </td>
          </tr>`
        )
        .join('');
    } catch (err) {
      showToast('Grid Error', err.message, 'error');
    }
  }

  // Keyboard navigation across marks grid inputs (ArrowUp / ArrowDown / Enter)
  gridBody.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('grid-mark-input')) return;
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      const idx = Number(e.target.getAttribute('data-row-idx'));
      const nextInput = gridBody.querySelector(`.grid-mark-input[data-row-idx="${idx + 1}"]`);
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = Number(e.target.getAttribute('data-row-idx'));
      const prevInput = gridBody.querySelector(`.grid-mark-input[data-row-idx="${idx - 1}"]`);
      if (prevInput) {
        prevInput.focus();
        prevInput.select();
      }
    }
  });

  gridBody.addEventListener('change', (e) => {
    if (e.target.classList.contains('grid-absent-chk')) {
      const row = e.target.closest('tr');
      const markInput = row.querySelector('.grid-mark-input');
      if (e.target.checked) {
        markInput.value = '0';
        markInput.disabled = true;
      } else {
        markInput.disabled = Boolean(currentAssessment?.locked);
      }
    }
  });

  // Bulk Excel/CSV paste parser
  document.getElementById('applyBulkPasteBtn')?.addEventListener('click', () => {
    if (!currentAssessment || currentAssessment.locked) {
      showToast('Locked or Missing', 'Select an unlocked assessment first.', 'warning');
      return;
    }
    const raw = document.getElementById('bulkPasteTextarea').value.trim();
    if (!raw) return;

    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    let applied = 0;
    let invalid = 0;

    for (const line of lines) {
      const parts = line.split(/[\t,]+/).map((p) => p.trim());
      if (parts.length < 2) continue;
      const usn = parts[0].toUpperCase();
      const scoreRaw = parts[1].toUpperCase();
      const row = gridBody.querySelector(`tr[data-usn="${CSS.escape(usn)}"]`);
      if (!row) continue;

      const markInput = row.querySelector('.grid-mark-input');
      const absChk = row.querySelector('.grid-absent-chk');

      if (scoreRaw === 'AB' || scoreRaw === 'ABSENT') {
        absChk.checked = true;
        markInput.value = '0';
        markInput.disabled = true;
        applied++;
      } else {
        const val = Number(scoreRaw);
        if (!Number.isFinite(val) || val < 0 || val > currentAssessment.maxMarks) {
          invalid++;
          continue;
        }
        absChk.checked = false;
        markInput.disabled = false;
        markInput.value = String(val);
        applied++;
      }
    }

    showToast(
      'Bulk Paste Applied',
      `Applied ${applied} row(s)${invalid > 0 ? `; skipped ${invalid} invalid (> ${currentAssessment.maxMarks})` : ''}. Click Save Marks to persist.`,
      invalid > 0 ? 'warning' : 'success'
    );
  });

  document.getElementById('clearPasteBtn')?.addEventListener('click', () => {
    document.getElementById('bulkPasteTextarea').value = '';
  });

  saveBtn.addEventListener('click', async () => {
    if (!currentAssessment) return;
    const entries = [];
    let validationErr = '';

    gridBody.querySelectorAll('tr[data-student-id]').forEach((row) => {
      const studentId = row.getAttribute('data-student-id');
      const absentFlag = row.querySelector('.grid-absent-chk').checked;
      const rawVal = row.querySelector('.grid-mark-input').value;
      const remarks = row.querySelector('.grid-remark-input').value.trim();

      if (!absentFlag && rawVal === '') return;
      const marks = absentFlag ? 0 : Number(rawVal);
      if (!Number.isFinite(marks) || marks < 0 || marks > currentAssessment.maxMarks) {
        validationErr = `Marks must be between 0 and ${currentAssessment.maxMarks}.`;
        return;
      }
      entries.push({ studentId, marks, absentFlag, remarks });
    });

    if (validationErr) {
      showToast('Validation Error', validationErr, 'error');
      return;
    }
    if (entries.length === 0) {
      showToast('Nothing to Save', 'Enter at least one student mark first.', 'warning');
      return;
    }

    try {
      const res = await apiFetch(
        `/marks/assessments/${encodeURIComponent(currentAssessment._id)}/entries`,
        {
          method: 'PUT',
          body: { entries }
        }
      );
      showToast('Marks Saved', res.message, 'success');
      loadCoPoReport();
    } catch (err) {
      showToast('Save Failed', err.message, 'error');
    }
  });

  lockBtn.addEventListener('click', async () => {
    if (!currentAssessment) return;
    try {
      const res = await apiFetch(
        `/marks/assessments/${encodeURIComponent(currentAssessment._id)}/lock`,
        {
          method: 'POST',
          body: {}
        }
      );
      showToast('Assessment Locked', res.message, 'success');
      await loadAssessments(currentAssessment._id);
    } catch (err) {
      showToast('Lock Failed', err.message, 'error');
    }
  });

  document.getElementById('createAssessmentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const coPoEnabled = document.getElementById('assessCoPoToggle').checked;
      const res = await apiFetch('/marks/assessments', {
        method: 'POST',
        body: {
          subjectId: document.getElementById('assessSubjectSelect').value,
          type: document.getElementById('assessTypeSelect').value,
          title: document.getElementById('assessTitleInput').value.trim(),
          maxMarks: Number(document.getElementById('assessMaxMarks').value),
          weight: Number(document.getElementById('assessWeight').value),
          date: document.getElementById('assessDateInput').value,
          coPoEnabled,
          courseOutcomes: coPoEnabled ? document.getElementById('assessCosInput').value : '',
          programOutcomes: coPoEnabled ? document.getElementById('assessPosInput').value : '',
          coAttainmentTargetPct: Number(document.getElementById('assessTargetPct').value) || 60
        }
      });
      showToast('Assessment Created', res.message, 'success');
      document.getElementById('assessTitleInput').value = '';
      await loadAssessments(res.data._id);
      loadCoPoReport();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  assessSelect.addEventListener('change', () => loadGrid(assessSelect.value));

  async function downloadCsv(url, filename) {
    try {
      const blob = await apiFetch(url);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      showToast('Export Failed', err.message, 'error');
    }
  }

  document.getElementById('exportMarksCsvBtn')?.addEventListener('click', () => {
    const qs = currentAssessment
      ? `?assessmentId=${encodeURIComponent(currentAssessment._id)}`
      : '';
    downloadCsv(`/marks/export/csv${qs}`, 'assessment-marks.csv');
  });

  document.getElementById('exportCoPoCsvBtn')?.addEventListener('click', () => {
    downloadCsv('/marks/export/csv?type=copo', 'co-po-nba-naac-report.csv');
  });

  async function loadCoPoReport() {
    const tbody = document.getElementById('coPoTableBody');
    try {
      const res = await apiFetch('/marks/co-po');
      const rows = res.data || [];
      if (!rows.length) {
        tbody.innerHTML =
          '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No CO/PO-mapped assessments yet.</td></tr>';
        return;
      }
      tbody.innerHTML = rows
        .map(
          (r) => `<tr>
            <td><strong>${escapeHTML(r.subjectCode)}</strong> · ${escapeHTML(r.title)}</td>
            <td><code>${escapeHTML((r.courseOutcomes || []).join(', '))}</code> / <small>${escapeHTML((r.programOutcomes || []).join(', '))}</small></td>
            <td>${Number(r.attainedStudentsPct)}% <small>(${r.studentsAttained}/${r.studentsEvaluated})</small></td>
            <td><span class="badge ${r.nbaAttainmentLevel >= 2 ? 'badge-success' : 'badge-warning'}">Level ${r.nbaAttainmentLevel}</span></td>
          </tr>`
        )
        .join('');
    } catch (_err) {}
  }

  async function loadGradeScale() {
    const tbody = document.getElementById('gradeScaleBody');
    try {
      const res = await apiFetch('/marks/grade-scale');
      const scale = res.data;
      if (scale?.name) document.getElementById('gradeScaleTitle').textContent = scale.name;
      tbody.innerHTML = (scale?.bands || [])
        .map(
          (b) => `<tr>
            <td><strong>${escapeHTML(b.grade)}</strong></td>
            <td>&ge; ${Number(b.minPercentage)}%</td>
            <td>${Number(b.gradePoint)}</td>
            <td>${escapeHTML(b.description || '')}</td>
          </tr>`
        )
        .join('');
    } catch (_err) {}
  }

  await Promise.all([loadSubjects(), loadAssessments(), loadCoPoReport(), loadGradeScale()]);
});
