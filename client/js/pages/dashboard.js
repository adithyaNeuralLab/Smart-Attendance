// Dashboard Metrics and Theme-Aware Chart.js Controller

let dailyChartInstance = null;
let subjectChartInstance = null;
let distributionChartInstance = null;
let trendChartInstance = null;
let cachedChartsData = null;

function getChartColors() {
  const isDark = window.ThemeManager && window.ThemeManager.getEffectiveScheme() === 'dark';
  return {
    textColor: isDark ? '#94a3b8' : '#64748b',
    gridColor: isDark ? 'rgba(148, 163, 184, 0.14)' : '#f1f5f9',
    borderColor: isDark ? '#111827' : '#ffffff'
  };
}

document.addEventListener('DOMContentLoaded', () => {
  loadDashboardData();
});

window.addEventListener('themechange', () => {
  if (cachedChartsData) {
    renderDailyChart(cachedChartsData.dailyChart);
    renderSubjectWiseChart(cachedChartsData.subjectWiseChart);
    renderDistributionChart(cachedChartsData.distributionChart);
    renderMonthlyTrendChart(cachedChartsData.monthlyTrendChart);
  }
});

async function loadDashboardData() {
  try {
    const res = await apiFetch('/analytics/dashboard');
    if (!res || !res.success) throw new Error('Failed to load dashboard data');

    const { stats, charts, recentSessions } = res;
    cachedChartsData = charts;

    document.getElementById('cardTotalStudents').textContent = stats.totalStudents || 0;
    document.getElementById('cardTotalTeachers').textContent = stats.totalTeachers || 0;
    document.getElementById('cardTotalSubjects').textContent = stats.totalSubjects || 0;
    document.getElementById('cardTotalRecords').textContent = stats.totalAttendanceRecords || 0;
    document.getElementById('cardAvgAttendance').textContent = `${stats.avgAttendancePercentage || 0}%`;
    document.getElementById('cardLowAttendance').textContent = stats.lowAttendanceCount || 0;

    const pendingLeavesEl = document.getElementById('cardPendingLeaves');
    if (pendingLeavesEl) {
      pendingLeavesEl.textContent = stats.pendingLeavesCount || 0;
    }

    const sidebarBadge = document.getElementById('sidebarLowAlertCount');
    if (sidebarBadge) {
      sidebarBadge.textContent = stats.lowAttendanceCount || 0;
      sidebarBadge.style.display = stats.lowAttendanceCount > 0 ? 'inline-block' : 'none';
    }

    renderDailyChart(charts.dailyChart);
    renderSubjectWiseChart(charts.subjectWiseChart);
    renderDistributionChart(charts.distributionChart);
    renderMonthlyTrendChart(charts.monthlyTrendChart);
    renderRecentSessions(recentSessions);
  } catch (err) {
    console.error('Dashboard load error:', err);
    showToast('Dashboard Error', err.message || 'Could not load metrics', 'error');

    const tbody = document.getElementById('recentSessionsTableBody');
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center; padding:30px; color:var(--danger-color);">
            <i class="fas fa-exclamation-circle" aria-hidden="true"></i> Failed to load dashboard records. Make sure the server is running.
          </td>
        </tr>
      `;
    }
  }
}

function renderDailyChart(data) {
  const ctx = document.getElementById('dailyAttendanceChart');
  if (!ctx) return;
  if (dailyChartInstance) dailyChartInstance.destroy();

  const colors = getChartColors();
  const labels = data?.labels?.length ? data.labels : ['No Data'];
  const present = data?.present?.length ? data.present : [0];
  const absent = data?.absent?.length ? data.absent : [0];
  const leave = data?.leave?.length ? data.leave : [0];

  dailyChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Present', data: present, backgroundColor: '#10b981', borderRadius: 4 },
        { label: 'Absent', data: absent, backgroundColor: '#ef4444', borderRadius: 4 },
        { label: 'On Leave', data: leave, backgroundColor: '#8b5cf6', borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
          labels: { color: colors.textColor, boxWidth: 12, font: { family: 'Inter', size: 11 } }
        },
        tooltip: { padding: 10, cornerRadius: 6 }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: colors.textColor } },
        y: { beginAtZero: true, grid: { color: colors.gridColor }, ticks: { stepSize: 5, color: colors.textColor } }
      }
    }
  });
}

function renderSubjectWiseChart(data) {
  const ctx = document.getElementById('subjectWiseChart');
  if (!ctx) return;
  if (subjectChartInstance) subjectChartInstance.destroy();

  const colors = getChartColors();
  const labels = data?.labels?.length ? data.labels : ['No Data'];
  const percentages = data?.percentages?.length ? data.percentages : [0];
  const barColors = percentages.map((p) => (p >= 75 ? '#2563eb' : '#ef4444'));

  subjectChartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{ label: 'Attendance %', data: percentages, backgroundColor: barColors, borderRadius: 4 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` Attendance: ${c.raw}%` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: colors.textColor } },
        y: {
          beginAtZero: true,
          max: 100,
          ticks: { callback: (val) => `${val}%`, color: colors.textColor },
          grid: { color: colors.gridColor }
        }
      }
    }
  });
}

function renderDistributionChart(data) {
  const ctx = document.getElementById('attendanceDistributionChart');
  if (!ctx) return;
  if (distributionChartInstance) distributionChartInstance.destroy();

  const colors = getChartColors();
  const hasData = data?.data?.some((v) => v > 0);
  const chartValues = hasData ? data.data : [0, 0, 0, 0];
  const chartLabels = ['Below 50%', '50% - 74%', '75% - 89%', '90% - 100%'];

  distributionChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: chartLabels,
      datasets: [
        {
          data: chartValues,
          backgroundColor: ['#ef4444', '#f59e0b', '#3b82f6', '#10b981'],
          borderWidth: 2,
          borderColor: colors.borderColor
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '65%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: colors.textColor, boxWidth: 12, font: { family: 'Inter', size: 11 } }
        },
        tooltip: { callbacks: { label: (c) => ` ${c.label}: ${c.raw} student(s)` } }
      }
    }
  });
}

function renderMonthlyTrendChart(data) {
  const ctx = document.getElementById('monthlyTrendChart');
  if (!ctx) return;
  if (trendChartInstance) trendChartInstance.destroy();

  const colors = getChartColors();
  const labels = data?.labels?.length ? data.labels : ['Current Month'];
  const values = data?.percentages?.length ? data.percentages : [0];

  trendChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Overall Attendance Trend %',
          data: values,
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.14)',
          fill: true,
          tension: 0.35,
          pointRadius: 4,
          pointBackgroundColor: '#3b82f6'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { color: colors.textColor } },
        y: {
          beginAtZero: true,
          max: 100,
          ticks: { callback: (val) => `${val}%`, color: colors.textColor },
          grid: { color: colors.gridColor }
        }
      }
    }
  });
}

function renderRecentSessions(sessions) {
  const tbody = document.getElementById('recentSessionsTableBody');
  if (!tbody) return;

  if (!sessions || sessions.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align:center; padding:32px; color:var(--text-muted);">
          No attendance sessions recorded yet. Click "Mark Attendance" above to record class attendance.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = sessions
    .map((s) => {
      const subjectName = s.subjectId
        ? `<strong>${escapeHTML(s.subjectId.subjectCode)}</strong> - ${escapeHTML(s.subjectId.subjectName)}`
        : 'Unknown Subject';
      const deptAbbr = String(s.department || '')
        .split(/\s+/)
        .filter((w) => w && w !== '&' && w.toLowerCase() !== 'and')
        .map((w) => w[0].toUpperCase())
        .join('') || 'DEPT';
      const classInfo = `${escapeHTML(deptAbbr)} (Sem ${Number(s.semester)}-${escapeHTML(s.section)})`;
      const markedBy = s.markedBy ? escapeHTML(s.markedBy.name) : 'System';

      return `
        <tr>
          <td style="white-space:nowrap;"><strong>${formatDate(s.date)}</strong></td>
          <td>${subjectName}</td>
          <td><span class="badge badge-neutral" title="${escapeHTML(s.department)}">${classInfo}</span></td>
          <td><span class="badge badge-success"><span class="badge-dot"></span>${Number(s.presentCount)}</span></td>
          <td><span class="badge badge-danger"><span class="badge-dot"></span>${Number(s.absentCount)}</span></td>
          <td><span class="badge badge-leave"><span class="badge-dot"></span>${Number(s.leaveCount)}</span></td>
          <td><small style="color:var(--text-muted); white-space:nowrap;"><i class="fas fa-user-circle" aria-hidden="true"></i> ${markedBy}</small></td>
          <td style="text-align:right; white-space:nowrap;">
            <a href="attendance.html?sessionId=${encodeURIComponent(s._id)}" class="btn btn-secondary btn-sm" title="Review attendance">
              <i class="fas fa-eye" aria-hidden="true"></i> View
            </a>
          </td>
        </tr>
      `;
    })
    .join('');
}
