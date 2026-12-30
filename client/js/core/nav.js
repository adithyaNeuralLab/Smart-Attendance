// Shared Sidebar Navigation Builder (Single Source of Truth across all Staff/HoD/Admin Pages)

(function () {
  function getCurrentPageName() {
    const parts = window.location.pathname.split('/');
    return parts[parts.length - 1] || 'dashboard.html';
  }

  function renderUnifiedSidebar() {
    const nav = document.querySelector('.sidebar-nav');
    if (!nav) return;

    const current = getCurrentPageName();
    const user = typeof getUser === 'function' ? getUser() : null;
    const role = user?.role || 'teacher';

    const sections = [
      {
        label: 'Main Menu',
        items: [
          { href: 'dashboard.html', icon: 'fa-chart-pie', label: 'Dashboard' },
          { href: 'attendance.html', icon: 'fa-clipboard-check', label: 'Mark Attendance' },
          { href: 'smart-modes.html', icon: 'fa-qrcode', label: 'QR / RFID / Modes' },
          { href: 'face-kiosk.html', icon: 'fa-tablet-screen-button', label: 'Face Kiosk Mode' },
          { href: 'timetable.html', icon: 'fa-calendar-days', label: 'Timetable & Calendar' },
          { href: 'leaves.html', icon: 'fa-envelope-open-text', label: 'Leave Requests' },
          { href: 'communications.html', icon: 'fa-bullhorn', label: 'Comms, PTM & Push' }
        ]
      },
      {
        label: 'Academic Management',
        items: [
          { href: 'students.html', icon: 'fa-user-graduate', label: 'Students' },
          {
            href: 'teachers.html',
            icon: 'fa-chalkboard-teacher',
            label: 'Teachers',
            adminOnly: true
          },
          { href: 'subjects.html', icon: 'fa-book-open', label: 'Subjects & Classes' },
          { href: 'marks.html', icon: 'fa-marker', label: 'Marks & Assessments' }
        ]
      },
      {
        label: 'Intelligence & Reports',
        items: [
          { href: 'insights.html', icon: 'fa-brain', label: 'AI & Institutional Insights' },
          { href: 'analytics-lab.html', icon: 'fa-chart-area', label: 'Analytics Lab & NAAC' },
          {
            href: 'model-lab.html',
            icon: 'fa-flask',
            label: 'AI Model Lab',
            adminOnly: true
          },
          {
            href: 'hod-portal.html',
            icon: 'fa-building-columns',
            label: 'HoD Portal',
            hodOrAdmin: true
          },
          { href: 'analytics.html', icon: 'fa-chart-line', label: 'Analytics' },
          {
            href: 'low-attendance.html',
            icon: 'fa-triangle-exclamation',
            label: 'Low Attendance',
            badgeId: 'sidebarLowAlertCount'
          },
          { href: 'reports.html', icon: 'fa-file-csv', label: 'Reports & Export' }
        ]
      },
      {
        label: 'Governance & System',
        items: [
          { href: 'fraud-review.html', icon: 'fa-user-shield', label: 'Fraud & Proxy Review' },
          {
            href: 'governance.html',
            icon: 'fa-sliders',
            label: 'Rules, Campus & Backups',
            adminOnly: true
          },
          { href: 'jobs.html', icon: 'fa-gears', label: 'Jobs & Schedules', adminOnly: true },
          {
            href: 'templates.html',
            icon: 'fa-file-lines',
            label: 'Templates & DLT',
            adminOnly: true
          },
          {
            href: 'audit-logs.html',
            icon: 'fa-shield-halved',
            label: 'Audit Logs',
            adminOnly: true
          },
          { href: 'settings.html', icon: 'fa-cog', label: 'Settings & 2FA' }
        ]
      }
    ];

    nav.innerHTML = sections
      .map((sec) => {
        const visibleItems = sec.items.filter((item) => {
          if (item.adminOnly && role !== 'admin') return false;
          if (item.hodOrAdmin && role !== 'admin' && role !== 'hod') return false;
          return true;
        });
        if (visibleItems.length === 0) return '';

        const linksHtml = visibleItems
          .map((item) => {
            const activeClass = current === item.href ? ' active' : '';
            const badgeHtml = item.badgeId
              ? `<span class="nav-badge" id="${item.badgeId}" style="display:none;">!</span>`
              : '';
            return `<a href="${item.href}" class="nav-item${activeClass}"><i class="fas ${item.icon}" aria-hidden="true"></i><span>${escapeHTML(item.label)}</span>${badgeHtml}</a>`;
          })
          .join('');

        return `<div class="nav-section-label">${escapeHTML(sec.label)}</div>${linksHtml}`;
      })
      .join('');
  }

  document.addEventListener('DOMContentLoaded', renderUnifiedSidebar);
})();
