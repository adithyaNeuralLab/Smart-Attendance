// Student What-If Planner, Personal Goals (SVG Rings), Recovery Plan & Zero-PII Weekly Recap Card

document.addEventListener('DOMContentLoaded', () => {
  const user = requireAuth(['student']);
  if (!user) return;

  const whatIfBody = document.getElementById('whatIfBody');
  const goalsGrid = document.getElementById('goalsRingsGrid');
  const recoveryBody = document.getElementById('recoveryScheduleBody');
  const horizonSelect = document.getElementById('horizonDaysSelect');
  const recapCanvas = document.getElementById('weeklyRecapCanvas');

  let currentSubjects = [];
  let currentRecap = null;

  function renderSvgProgressRing(pct, targetPct, onTrack) {
    const r = 34;
    const c = 2 * Math.PI * r;
    const progress = Math.min(100, Math.max(0, Math.round((pct / Math.max(1, targetPct)) * 100)));
    const dashOffset = c - (progress / 100) * c;
    const stroke = onTrack ? '#10b981' : '#f59e0b';

    return `<svg width="84" height="84" viewBox="0 0 84 84" aria-label="${pct}% of ${targetPct}% goal">
      <circle cx="42" cy="42" r="${r}" fill="none" stroke="rgba(148,163,184,0.25)" stroke-width="8"></circle>
      <circle cx="42" cy="42" r="${r}" fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round"
        stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}"
        transform="rotate(-90 42 42)"></circle>
      <text x="42" y="45" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">${Number(pct).toFixed(0)}%</text>
    </svg>`;
  }

  function renderWeeklyRecapCanvas(recap) {
    if (!recapCanvas || !recap) return;
    const ctx = recapCanvas.getContext('2d');
    if (!ctx) return;

    const w = recapCanvas.width;
    const h = recapCanvas.height;

    // Background gradient (zero PII displayed anywhere on canvas!)
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, '#1e1b4b');
    grad.addColorStop(1, '#0f766e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle decorative circles
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.arc(w - 90, 80, 110, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 15px Inter, sans-serif';
    ctx.fillText('SMART ATTENDANCE · WEEKLY PERSONAL RECAP (PRIVACY-SAFE / NO PII)', 36, 48);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 58px Inter, sans-serif';
    ctx.fillText(`${recap.overallPercentage}%`, 36, 128);

    ctx.fillStyle = '#a7f3d0';
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText(
      `Standing: ${recap.standing}  ·  Last 7 Days: ${recap.weeklyPercentage}%`,
      36,
      166
    );

    const cards = [
      { label: 'CLASS STREAK', value: `${recap.currentClassStreak} in a row` },
      { label: 'BEST STREAK', value: `${recap.bestClassStreak} classes` },
      { label: 'BADGES UNLOCKED', value: `${recap.earnedBadgesCount} (${recap.totalPoints} pts)` },
      { label: 'WEEKLY PRESENT', value: `${recap.weekPresent} classes` }
    ];

    cards.forEach((c, idx) => {
      const cx = 36 + idx * 184;
      const cy = 210;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cx, cy, 170, 96);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 11px Inter, sans-serif';
      ctx.fillText(c.label, cx + 14, cy + 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 20px Inter, sans-serif';
      ctx.fillText(c.value, cx + 14, cy + 64);
    });

    const badgeLine =
      recap.earnedBadgeNames && recap.earnedBadgeNames.length > 0
        ? `Unlocked: ${recap.earnedBadgeNames.join(' · ')}`
        : 'Keep attending consistently to unlock your first badge!';

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 15px Inter, sans-serif';
    ctx.fillText(badgeLine.slice(0, 82), 36, 355);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 12px Inter, sans-serif';
    ctx.fillText(
      `Streak freezes used (approved leave): ${recap.streakFreezesUsed}  ·  No personal identifiers included`,
      36,
      388
    );
  }

  function renderGoals(goals) {
    if (!goals.length) {
      goalsGrid.innerHTML =
        '<div style="color:var(--text-muted);">No enrolled subjects found.</div>';
      return;
    }

    goalsGrid.innerHTML = goals
      .map(
        (
          g
        ) => `<div style="border:1px solid var(--border-color); border-radius:12px; padding:14px; display:flex; flex-direction:column; gap:10px;" data-goal-subject="${escapeHTML(g.subjectId)}">
          <div style="display:flex; align-items:center; gap:12px;">
            ${renderSvgProgressRing(g.percentage, g.targetPercentage, g.onTrack)}
            <div>
              <div style="font-weight:700; font-size:14px;">${escapeHTML(g.subjectCode)}</div>
              <div style="font-size:12px; color:var(--text-muted);">${escapeHTML(g.subjectName)}</div>
              <span class="badge ${g.onTrack ? 'badge-success' : 'badge-warning'}" style="margin-top:4px;">
                ${g.onTrack ? 'On Track' : `Goal: ${Number(g.targetPercentage)}%`}
              </span>
            </div>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <input type="number" class="form-control goal-target-input" min="50" max="100" value="${Number(g.targetPercentage)}" style="width:76px; padding:4px 8px;" aria-label="Target % for ${escapeHTML(g.subjectCode)}">
            <label style="font-size:11.5px; display:flex; align-items:center; gap:4px; flex:1;"><input type="checkbox" class="goal-rem-input"${g.reminderEnabled ? ' checked' : ''}> Remind</label>
            <button type="button" class="btn btn-primary btn-sm save-goal-btn" data-subject-id="${escapeHTML(g.subjectId)}">Save</button>
          </div>
        </div>`
      )
      .join('');
  }

  function renderWhatIfRows(projections) {
    if (!projections.length) {
      whatIfBody.innerHTML =
        '<tr><td colspan="8" style="text-align:center; padding:18px;">No subjects available.</td></tr>';
      return;
    }

    whatIfBody.innerHTML = projections
      .map((p) => {
        const badgeCls = p.isEligible ? 'badge-success' : 'badge-danger';
        return `<tr data-whatif-subject="${escapeHTML(p.subjectId)}">
          <td><strong>${escapeHTML(p.subjectCode)}</strong><div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(p.subjectName)}</div></td>
          <td><strong>${Number(p.current.percentage)}%</strong><div style="font-size:11px; color:var(--text-muted);">${p.current.present}/${p.current.present + p.current.absent}</div></td>
          <td><input type="number" class="form-control wi-abs-input" min="0" max="30" value="${Number(p.projected.absent - p.current.absent)}" style="width:72px; padding:4px 8px;"></td>
          <td><input type="number" class="form-control wi-leave-input" min="0" max="30" value="${Number(p.projected.leave - p.current.leave)}" style="width:72px; padding:4px 8px;"></td>
          <td><input type="number" class="form-control wi-target-input" min="50" max="100" value="${Number(p.targetPercentage)}" style="width:72px; padding:4px 8px;"></td>
          <td><span class="badge ${badgeCls}">${Number(p.projected.percentage)}%</span></td>
          <td><strong>${Number(p.safeBunkMargin)}</strong></td>
          <td style="font-size:12px;">${escapeHTML(p.recoverySummary)}</td>
        </tr>`;
      })
      .join('');
  }

  async function runWhatIfSimulation() {
    const scenarios = [];
    whatIfBody.querySelectorAll('tr[data-whatif-subject]').forEach((row) => {
      scenarios.push({
        subjectId: row.getAttribute('data-whatif-subject'),
        plannedAbsences: Number(row.querySelector('.wi-abs-input')?.value) || 0,
        plannedLeaves: Number(row.querySelector('.wi-leave-input')?.value) || 0,
        targetPercentage: Number(row.querySelector('.wi-target-input')?.value) || 75
      });
    });

    try {
      const res = await apiFetch('/engagement/what-if', {
        method: 'POST',
        body: {
          horizonDays: Number(horizonSelect.value) || 28,
          scenarios
        }
      });
      renderWhatIfRows(res.data || []);
    } catch (err) {
      showToast('Simulation Error', err.message, 'error');
    }
  }

  async function loadRecoveryPlan() {
    try {
      const days = Number(horizonSelect.value) || 28;
      const res = await apiFetch(`/engagement/recovery-plan?days=${days}`);
      const plan = res.data;

      document.getElementById('plannerWorkingDaysVal').textContent = String(
        plan.workingDaysRemaining
      );
      document.getElementById('plannerHolidaysSub').textContent =
        `${plan.skippedHolidays} holiday day(s) skipped`;
      document.getElementById('recoveryCalendarBadge').textContent =
        `${plan.workingDaysRemaining} working days · ${plan.holidays.length} calendar holiday(s)`;

      const sched = plan.upcomingSchedule || [];
      if (sched.length === 0) {
        recoveryBody.innerHTML =
          '<tr><td colspan="4" style="text-align:center; padding:18px; color:var(--text-muted);">No timetable slots scheduled in this window.</td></tr>';
        return;
      }

      const planMap = new Map((plan.subjectPlans || []).map((sp) => [sp.subjectId, sp]));
      recoveryBody.innerHTML = sched
        .slice(0, 15)
        .map((s) => {
          const sp = planMap.get(s.subjectId);
          const priorityBadge =
            sp && sp.currentPercentage < sp.targetPercentage
              ? '<span class="badge badge-danger">Must Attend</span>'
              : '<span class="badge badge-success">On Track</span>';
          return `<tr>
            <td><strong>${escapeHTML(s.dateString)}</strong></td>
            <td>${escapeHTML(s.startTime)}–${escapeHTML(s.endTime)} <small style="color:var(--text-muted);">(${escapeHTML(s.room)})</small></td>
            <td><strong>${escapeHTML(s.subjectCode)}</strong> - ${escapeHTML(s.subjectName)}</td>
            <td>${priorityBadge}</td>
          </tr>`;
        })
        .join('');
    } catch (err) {
      showToast('Recovery Plan Error', err.message, 'error');
    }
  }

  async function loadLeaderboard() {
    const container = document.getElementById('plannerLeaderboardList');
    try {
      const res = await apiFetch('/engagement/leaderboard');
      const items = res.data || [];
      if (items.length === 0) {
        container.innerHTML =
          '<p style="color:var(--text-muted); margin:0;">No opted-in peers yet. Opt in above to celebrate consistency!</p>';
        return;
      }
      container.innerHTML = items
        .map(
          (
            row
          ) => `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border-color);">
            <span><strong>#${row.rank}</strong> ${escapeHTML(row.displayName)} ${row.isSelf ? '<span class="badge badge-info">You</span>' : ''}</span>
            <span><strong>${Number(row.attendancePercentage)}%</strong> · <small style="color:var(--text-muted);">${Number(row.currentClassStreak)} streak</small></span>
          </div>`
        )
        .join('');
    } catch (err) {
      container.innerHTML = `<span style="color:var(--danger-color);">${escapeHTML(err.message)}</span>`;
    }
  }

  async function loadEngagementHub() {
    try {
      const res = await apiFetch('/engagement/me');
      const d = res.data;
      currentSubjects = d.goals || [];
      currentRecap = d.weeklyRecap;

      document.getElementById('plannerClassStreak').textContent = String(
        d.streaks.currentClassStreak
      );
      document.getElementById('plannerBestStreakSub').textContent =
        `Best: ${d.streaks.bestClassStreak} classes`;
      document.getElementById('plannerDayStreak').textContent = String(d.streaks.currentDayStreak);
      document.getElementById('plannerFreezeSub').textContent =
        `${d.streaks.streakFreezesUsed} streak freeze(s) via approved leave`;

      const earnedCount = (d.badges || []).filter((b) => b.earned).length;
      document.getElementById('plannerBadgesVal').textContent =
        `${earnedCount} / ${(d.badges || []).length}`;
      document.getElementById('plannerPointsSub').textContent =
        `${d.totalPoints || 0} engagement points`;

      document.getElementById('prefOptInChk').checked = Boolean(d.preferences?.leaderboardOptIn);
      document.getElementById('prefAnonChk').checked = d.preferences?.anonymizedAlias !== false;
      document.getElementById('prefAliasInput').value = d.preferences?.displayAlias || '';

      renderGoals(currentSubjects);
      renderWeeklyRecapCanvas(currentRecap);
      await runWhatIfSimulation();
    } catch (err) {
      showToast('Load Error', err.message, 'error');
    }
  }

  goalsGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.save-goal-btn');
    if (!btn) return;
    const subjectId = btn.getAttribute('data-subject-id');
    const card = btn.closest('[data-goal-subject]');
    const targetPercentage = Number(card.querySelector('.goal-target-input').value);
    const reminderEnabled = card.querySelector('.goal-rem-input').checked;
    try {
      const res = await apiFetch(`/engagement/goals/${encodeURIComponent(subjectId)}`, {
        method: 'PUT',
        body: { targetPercentage, reminderEnabled }
      });
      showToast('Goal Saved', res.message, 'success');
      loadEngagementHub();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('runWhatIfBtn')?.addEventListener('click', runWhatIfSimulation);
  horizonSelect?.addEventListener('change', () => {
    loadRecoveryPlan();
    runWhatIfSimulation();
  });

  document.getElementById('downloadRecapBtn')?.addEventListener('click', () => {
    if (!recapCanvas) return;
    const link = document.createElement('a');
    link.download = `attendance-weekly-recap-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = recapCanvas.toDataURL('image/png');
    link.click();
  });

  document.getElementById('sendRecapNotifBtn')?.addEventListener('click', async () => {
    try {
      await apiFetch('/engagement/weekly-recap?notify=true');
      showToast('Recap Sent', 'Weekly personal recap notification added to your inbox.', 'success');
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  document.getElementById('leaderboardPrefsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/engagement/preferences', {
        method: 'PUT',
        body: {
          leaderboardOptIn: document.getElementById('prefOptInChk').checked,
          anonymizedAlias: document.getElementById('prefAnonChk').checked,
          displayAlias: document.getElementById('prefAliasInput').value.trim()
        }
      });
      showToast('Preferences Saved', 'Leaderboard privacy preferences updated.', 'success');
      loadLeaderboard();
    } catch (err) {
      showToast('Error', err.message, 'error');
    }
  });

  loadEngagementHub();
  loadRecoveryPlan();
  loadLeaderboard();
});
