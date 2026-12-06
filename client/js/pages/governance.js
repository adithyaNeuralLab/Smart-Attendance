// Governance: Multi-Campus, Eligibility Rules, Roles, Bulk Ops, Archives, Custom Reports & Encrypted Backups

document.addEventListener('DOMContentLoaded', async () => {
  const user = requireAuth(['admin']);
  if (!user) return;
  populateUserProfile(user);

  document.getElementById('campusForm')?.addEventListener('submit', createCampus);
  document.getElementById('ruleForm')?.addEventListener('submit', createRule);
  document.getElementById('bulkOpForm')?.addEventListener('submit', runBulkOp);
  document.getElementById('broadcastForm')?.addEventListener('submit', sendBroadcast);
  document.getElementById('loadDailyDigestBtn')?.addEventListener('click', () => loadDigest('daily'));
  document.getElementById('loadWeeklyDigestBtn')?.addEventListener('click', () => loadDigest('weekly'));
  document.getElementById('createBackupBtn')?.addEventListener('click', createBackup);
  document.getElementById('archiveForm')?.addEventListener('submit', createArchive);
  document.getElementById('templateForm')?.addEventListener('submit', saveTemplate);

  document.getElementById('rulesList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-rule]');
    if (!btn) return;
    await apiFetch(`/governance/eligibility-rules/${btn.dataset.delRule}`, { method: 'DELETE' });
    showToast('Deleted', 'Eligibility rule removed', 'info');
    loadRules();
  });

  document.getElementById('backupsBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-restore-backup]');
    if (!btn) return;
    const res = await apiFetch(`/governance/backups/${btn.dataset.restoreBackup}/restore`, { method: 'POST', body: {} });
    showToast('Backup Verified', res.message || 'Backup decrypted and verified', 'success');
  });

  document.getElementById('templatesBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-tpl]');
    if (!btn) return;
    await apiFetch(`/governance/report-templates/${btn.dataset.delTpl}`, { method: 'DELETE' });
    showToast('Deleted', 'Report template deleted', 'info');
    loadTemplates();
  });

  document.getElementById('rolesBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-edit-role]');
    if (!btn) return;
    const input = btn.closest('tr')?.querySelector('input[data-role-perms]');
    if (!input) return;
    const perms = input.value.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await apiFetch('/governance/roles', {
      method: 'PUT',
      body: { roleName: btn.dataset.editRole, permissions: perms }
    });
    showToast('Updated', res.message || 'Role permissions updated', 'success');
  });

  await Promise.all([loadCampuses(), loadRules(), loadBackups(), loadArchives(), loadTemplates(), loadRoles()]);
});

async function loadCampuses() {
  const box = document.getElementById('campusesList');
  try {
    const res = await apiFetch('/governance/campuses');
    const list = res.data || [];
    box.innerHTML = list.length
      ? list.map((c) => `<div style="padding:8px 0; border-bottom:1px solid var(--border-color);"><strong>${escapeHTML(c.name)}</strong> (${escapeHTML(c.code)}) · Min ${c.defaultEligibilityThreshold}%</div>`).join('')
      : 'No campuses configured.';
  } catch (err) {
    box.textContent = err.message;
  }
}

async function createCampus(e) {
  e.preventDefault();
  try {
    await apiFetch('/governance/campuses', {
      method: 'POST',
      body: {
        name: document.getElementById('campusName').value.trim(),
        code: document.getElementById('campusCode').value.trim(),
        address: document.getElementById('campusAddress').value.trim(),
        defaultEligibilityThreshold: Number(document.getElementById('campusThreshold').value) || 75
      }
    });
    e.target.reset();
    showToast('Campus Added', 'New campus configured with isolated settings', 'success');
    loadCampuses();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadRules() {
  const box = document.getElementById('rulesList');
  try {
    const res = await apiFetch('/governance/eligibility-rules');
    const list = res.data || [];
    box.innerHTML = list.length
      ? list.map((r) => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border-color);">
          <div><strong>${escapeHTML(r.scope)}</strong> ${r.department ? `(${escapeHTML(r.department)})` : ''} — Min <strong>${r.minPercentage}%</strong> / Cond. ${r.condonationMinPercentage}%</div>
          <button type="button" class="btn btn-danger btn-sm" data-del-rule="${escapeHTML(r._id)}" aria-label="Delete rule"><i class="fas fa-trash" aria-hidden="true"></i></button>
        </div>`).join('')
      : 'Default 75% institution rule applies.';
  } catch (err) {
    box.textContent = err.message;
  }
}

async function createRule(e) {
  e.preventDefault();
  try {
    await apiFetch('/governance/eligibility-rules', {
      method: 'POST',
      body: {
        scope: document.getElementById('ruleScope').value,
        department: document.getElementById('ruleDept').value.trim(),
        minPercentage: Number(document.getElementById('ruleMinPct').value),
        condonationMinPercentage: Number(document.getElementById('ruleCondPct').value),
        description: document.getElementById('ruleDesc').value.trim()
      }
    });
    e.target.reset();
    showToast('Saved', 'Eligibility rule added', 'success');
    loadRules();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function runBulkOp(e) {
  e.preventDefault();
  const ok = await confirmDialog({
    title: 'Confirm Bulk Academic Operation',
    message: 'This will update matching student records across the institution while preserving historical attendance records. Continue?',
    confirmText: 'Execute'
  });
  if (!ok) return;

  try {
    const res = await apiFetch('/governance/bulk-operations', {
      method: 'POST',
      body: {
        operation: document.getElementById('bulkOpType').value,
        department: document.getElementById('bulkDept').value.trim() || undefined,
        fromSemester: Number(document.getElementById('bulkFromSem').value) || undefined,
        toSemester: Number(document.getElementById('bulkToSem').value) || undefined,
        fromSection: document.getElementById('bulkFromSec').value.trim() || undefined,
        toSection: document.getElementById('bulkToSec').value.trim() || undefined
      }
    });
    showToast('Bulk Op Complete', res.message, 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function sendBroadcast(e) {
  e.preventDefault();
  const channels = Array.from(document.querySelectorAll('input[name="bcChan"]:checked')).map((el) => el.value);
  try {
    const res = await apiFetch('/notifications/broadcast', {
      method: 'POST',
      body: {
        title: document.getElementById('bcTitle').value.trim(),
        message: document.getElementById('bcMessage').value.trim(),
        channels
      }
    });
    e.target.reset();
    showToast('Broadcast Sent', res.message || 'Multi-channel notification queued', 'success');
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadDigest(period) {
  const out = document.getElementById('digestOutput');
  try {
    const res = await apiFetch(`/governance/digests?period=${period}`);
    const d = res.digest;
    out.innerHTML = `<strong>${escapeHTML(d.period.toUpperCase())} DIGEST:</strong> ${d.sessionsConducted} sessions · ${d.periodAttendanceRate}% attendance · ${d.pendingLeaveApplications} pending leaves`;
  } catch (err) {
    out.textContent = err.message;
  }
}

async function loadBackups() {
  const tbody = document.getElementById('backupsBody');
  try {
    const res = await apiFetch('/governance/backups');
    const list = res.data || [];
    tbody.innerHTML = list.length
      ? list.map((b) => `
        <tr>
          <td><code style="font-size:11px;">${escapeHTML(b.filename)}</code></td>
          <td>${Math.round((b.sizeBytes || 0) / 1024)} KB</td>
          <td>${b.retentionDays}d</td>
          <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-restore-backup="${escapeHTML(b._id)}">Verify &amp; Restore</button></td>
        </tr>`).join('')
      : '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No encrypted backups created yet.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function createBackup() {
  try {
    const res = await apiFetch('/governance/backups', { method: 'POST', body: { retentionDays: 30 } });
    showToast('Backup Created', res.message, 'success');
    loadBackups();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadArchives() {
  const tbody = document.getElementById('archivesBody');
  try {
    const res = await apiFetch('/governance/archives');
    const list = res.data || [];
    tbody.innerHTML = list.length
      ? list.map((a) => `
        <tr>
          <td><strong>${escapeHTML(a.academicYear)}</strong></td>
          <td>${escapeHTML(a.department)} Sem ${a.semester}</td>
          <td>${a.summaryStats?.totalStudents ?? 0}</td>
          <td><span class="badge badge-success">${a.summaryStats?.averagePercentage ?? 0}%</span></td>
        </tr>`).join('')
      : '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No semester archives yet.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function createArchive(e) {
  e.preventDefault();
  try {
    const res = await apiFetch('/governance/archives', {
      method: 'POST',
      body: {
        academicYear: document.getElementById('archYear').value.trim(),
        department: document.getElementById('archDept').value.trim(),
        semester: Number(document.getElementById('archSem').value)
      }
    });
    showToast('Archived', res.message, 'success');
    loadArchives();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadTemplates() {
  const tbody = document.getElementById('templatesBody');
  try {
    const res = await apiFetch('/governance/report-templates');
    const list = res.data || [];
    tbody.innerHTML = list.length
      ? list.map((t) => `
        <tr>
          <td><strong>${escapeHTML(t.name)}</strong></td>
          <td>${escapeHTML(t.scheduleFrequency)}</td>
          <td>${escapeHTML(t.groupBy)}</td>
          <td style="text-align:right;"><button type="button" class="btn btn-danger btn-sm" data-del-tpl="${escapeHTML(t._id)}"><i class="fas fa-trash" aria-hidden="true"></i></button></td>
        </tr>`).join('')
      : '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No custom report templates saved.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function saveTemplate(e) {
  e.preventDefault();
  try {
    await apiFetch('/governance/report-templates', {
      method: 'POST',
      body: {
        name: document.getElementById('tplName').value.trim(),
        scheduleFrequency: document.getElementById('tplFreq').value,
        fields: ['usn', 'name', 'department', 'semester', 'percentage'],
        groupBy: 'department'
      }
    });
    e.target.reset();
    showToast('Saved', 'Custom report template saved', 'success');
    loadTemplates();
  } catch (err) {
    showToast('Error', err.message, 'error');
  }
}

async function loadRoles() {
  const tbody = document.getElementById('rolesBody');
  try {
    const res = await apiFetch('/governance/roles');
    const roles = res.data || [];
    tbody.innerHTML = roles
      .map((r) => `
        <tr>
          <td><strong>${escapeHTML(r.displayName)}</strong><br><small style="color:var(--text-muted);">${escapeHTML(r.roleName)}</small></td>
          <td><input type="text" class="form-control" data-role-perms value="${escapeHTML((r.permissions || []).join(', '))}" style="font-size:12px;"></td>
          <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-edit-role="${escapeHTML(r.roleName)}">Save</button></td>
        </tr>`)
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="3">${escapeHTML(err.message)}</td></tr>`;
  }
}
