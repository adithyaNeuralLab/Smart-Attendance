// Admin Background Jobs, Cron Scheduler & Cache Monitor Page

document.addEventListener('DOMContentLoaded', () => {
  const user = requireAuth(['admin']);
  if (!user) return;
  if (typeof populateUserProfile === 'function') populateUserProfile();

  const statusFilter = document.getElementById('jobStatusFilter');
  const nameFilter = document.getElementById('jobNameFilter');
  const refreshBtn = document.getElementById('refreshJobsBtn');
  const flushCacheBtn = document.getElementById('flushCacheBtn');
  const jobsBody = document.getElementById('jobsBody');
  const schedulesBody = document.getElementById('schedulesBody');

  function statusBadge(status) {
    const map = {
      completed: 'badge-success',
      running: 'badge-info',
      queued: 'badge-secondary',
      retrying: 'badge-warning',
      failed: 'badge-danger'
    };
    const cls = map[status] || 'badge-secondary';
    return `<span class="badge ${cls}">${escapeHTML(status)}</span>`;
  }

  function formatStamp(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString();
  }

  async function loadJobs() {
    try {
      const qs = new URLSearchParams();
      if (statusFilter.value) qs.set('status', statusFilter.value);
      if (nameFilter.value) qs.set('name', nameFilter.value);
      qs.set('limit', '60');

      const res = await apiFetch(`/jobs?${qs.toString()}`);

      const driverLabel = res.driver?.driver === 'bullmq' ? 'BullMQ + Redis' : 'In-Process';
      document.getElementById('queueDriverVal').textContent = driverLabel;
      document.getElementById('queueSchedulerSub').textContent = res.scheduler?.enabled
        ? `${res.scheduler.activeCount} active cron schedule(s)`
        : 'Cron scheduler paused';

      document.getElementById('completedCountVal').textContent = String(
        res.summary?.completed || 0
      );
      document.getElementById('totalJobsSub').textContent = `${res.summary?.total || 0} total runs`;
      document.getElementById('failedCountVal').textContent = String(res.summary?.failed || 0);
      document.getElementById('retryingSub').textContent = `${res.summary?.retrying || 0} retrying`;

      document.getElementById('cacheHitRateVal').textContent = `${res.cache?.hitRatePercent ?? 0}%`;
      document.getElementById('cacheDriverSub').textContent =
        `${res.cache?.driver || 'memory'} | ${res.cache?.hits || 0} hits / ${res.cache?.misses || 0} misses`;

      const runs = res.data || [];
      if (runs.length === 0) {
        jobsBody.innerHTML =
          '<tr><td colspan="7" style="text-align:center; padding:18px; color:var(--text-muted);">No job runs match the selected filter.</td></tr>';
        return;
      }

      jobsBody.innerHTML = runs
        .map((run) => {
          const detailText = run.error
            ? `<span style="color:var(--danger-color);">${escapeHTML(run.error)}</span>`
            : run.result
              ? `<span style="color:var(--text-muted); font-size:12px;">${escapeHTML(JSON.stringify(run.result).slice(0, 120))}</span>`
              : '—';

          const durText =
            run.durationMs !== null && run.durationMs !== undefined ? `${run.durationMs} ms` : '—';

          return `<tr>
            <td><strong>${escapeHTML(run.name)}</strong><div style="font-size:11px; color:var(--text-muted);">${escapeHTML(run.triggeredByName || 'System')} · ${escapeHTML(run.driver || 'in-process')}</div></td>
            <td>${statusBadge(run.status)}</td>
            <td>${escapeHTML(String(run.attempts || 0))} / ${escapeHTML(String(run.maxAttempts || 3))}</td>
            <td style="font-size:12px;">${escapeHTML(formatStamp(run.startedAt || run.createdAt))}</td>
            <td style="font-size:12px;">${escapeHTML(durText)}</td>
            <td style="max-width:280px; word-break:break-word;">${detailText}</td>
            <td style="text-align:right;">
              <button type="button" class="btn btn-secondary btn-sm rerun-job-btn" data-id="${escapeHTML(String(run._id))}">
                <i class="fas fa-play" aria-hidden="true"></i> Re-run
              </button>
            </td>
          </tr>`;
        })
        .join('');
    } catch (err) {
      showToast('Load Failed', err.message, 'error');
    }
  }

  async function loadSchedules() {
    try {
      const res = await apiFetch('/jobs/schedules');
      const items = res.data || [];
      if (items.length === 0) {
        schedulesBody.innerHTML =
          '<tr><td colspan="6" style="text-align:center; padding:18px;">No cron schedules configured.</td></tr>';
        return;
      }

      schedulesBody.innerHTML = items
        .map(
          (s) => `<tr data-schedule-key="${escapeHTML(s.key)}">
            <td><strong>${escapeHTML(s.name)}</strong><div style="font-size:11px; color:var(--text-muted);">${escapeHTML(s.description || '')}</div></td>
            <td><code>${escapeHTML(s.jobName)}</code></td>
            <td><input type="text" class="form-control cron-expr-input" value="${escapeHTML(s.cronExpression)}" style="width:140px; padding:4px 8px; font-family:monospace;"></td>
            <td><label style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" class="cron-enabled-input"${s.enabled ? ' checked' : ''}> Active</label></td>
            <td style="font-size:12px;">${escapeHTML(formatStamp(s.lastRunAt))}<div style="font-size:11px; color:var(--text-muted);">${escapeHTML(s.lastStatus || 'never')}</div></td>
            <td style="text-align:right; white-space:nowrap;">
              <button type="button" class="btn btn-primary btn-sm save-schedule-btn" data-key="${escapeHTML(s.key)}">Save</button>
              <button type="button" class="btn btn-secondary btn-sm run-schedule-btn" data-key="${escapeHTML(s.key)}">Run Now</button>
            </td>
          </tr>`
        )
        .join('');
    } catch (err) {
      showToast('Schedules Error', err.message, 'error');
    }
  }

  document.querySelectorAll('.trigger-job-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const jobName = btn.getAttribute('data-job');
      try {
        await apiFetch('/jobs/trigger', {
          method: 'POST',
          body: { name: jobName, payload: {} }
        });
        showToast('Job Queued', `Enqueued background job '${jobName}'.`, 'success');
        setTimeout(loadJobs, 500);
      } catch (err) {
        showToast('Trigger Failed', err.message, 'error');
      }
    });
  });

  flushCacheBtn.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/jobs/cache/flush', { method: 'POST', body: {} });
      showToast('Cache Flushed', res.message || 'Analytics cache cleared.', 'success');
      loadJobs();
    } catch (err) {
      showToast('Flush Failed', err.message, 'error');
    }
  });

  jobsBody.addEventListener('click', async (event) => {
    const btn = event.target.closest('.rerun-job-btn');
    if (!btn) return;
    const id = btn.getAttribute('data-id');
    try {
      await apiFetch(`/jobs/${encodeURIComponent(id)}/rerun`, { method: 'POST', body: {} });
      showToast('Job Re-queued', 'Manual re-run has been enqueued.', 'success');
      setTimeout(loadJobs, 500);
    } catch (err) {
      showToast('Re-run Failed', err.message, 'error');
    }
  });

  schedulesBody.addEventListener('click', async (event) => {
    const saveBtn = event.target.closest('.save-schedule-btn');
    if (saveBtn) {
      const key = saveBtn.getAttribute('data-key');
      const row = saveBtn.closest('tr');
      const cronExpression = row.querySelector('.cron-expr-input').value.trim();
      const enabled = row.querySelector('.cron-enabled-input').checked;
      try {
        await apiFetch(`/jobs/schedules/${encodeURIComponent(key)}`, {
          method: 'PUT',
          body: { cronExpression, enabled }
        });
        showToast('Schedule Saved', `Updated schedule '${key}'.`, 'success');
        loadSchedules();
      } catch (err) {
        showToast('Save Failed', err.message, 'error');
      }
      return;
    }

    const runBtn = event.target.closest('.run-schedule-btn');
    if (runBtn) {
      const key = runBtn.getAttribute('data-key');
      try {
        await apiFetch(`/jobs/schedules/${encodeURIComponent(key)}/run`, {
          method: 'POST',
          body: {}
        });
        showToast('Schedule Triggered', `Enqueued schedule '${key}' immediately.`, 'success');
        setTimeout(() => {
          loadJobs();
          loadSchedules();
        }, 500);
      } catch (err) {
        showToast('Run Failed', err.message, 'error');
      }
    }
  });

  statusFilter.addEventListener('change', loadJobs);
  nameFilter.addEventListener('change', loadJobs);
  refreshBtn.addEventListener('click', () => {
    loadJobs();
    loadSchedules();
  });

  loadJobs();
  loadSchedules();
});
