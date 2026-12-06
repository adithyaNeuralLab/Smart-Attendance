# Smart Attendance Monitoring & Analytics System (v2.0.0)

A full-stack, security-hardened academic attendance management, leave workflow, and real-time analytics platform built with **Node.js**, **Express.js**, **MongoDB (Mongoose ODM)**, **Modular Vanilla ES6+ JavaScript**, **Modern CSS3 (Adaptive Light/Dark Theme)**, and **Chart.js**.

---

## Architecture Overview

```mermaid
flowchart LR
  Browser["Web Browser (Student / Teacher / Admin)"] -->|HTTPS / HTTP| Express["Express API & Static Server"]
  Express --> Security["Helmet CSP + CORS + Rate Limit + NoSQL Sanitizer"]
  Security --> Auth["JWT Auth & RBAC Middleware"]
  Auth --> Controllers["Modular Controllers (Auth, Attendance, Students, Teachers, Subjects, Analytics, Reports, Leaves, Audit)"]
  Controllers --> MongoDB["MongoDB (Local / Atlas / Embedded Fallback)"]
```

---

## Key Features

### 1. Student Portal (`student-login.html` & `student-dashboard.html`)
- **USN Authentication**: Sign in with University Seat Number (USN) and password with visibility toggle.
- **Personal Attendance Analytics**: Overall percentage, conducted vs. attended vs. missed counts, and automated exam eligibility banner ($\ge 75\%$ threshold).
- **75% Target Advisor**: Automatically calculates either how many consecutive classes are needed to reach $75\%$ or the safe margin of classes that can be missed.
- **Interactive Chart.js Subject Visualization**: Color-coded bar chart comparing subject percentages.
- **Leave Applications**: Submit Medical, Academic/Event, Duty, or Personal leave requests and track faculty review decisions.

### 2. Teacher & Faculty Portal (`teacher-login.html` & `dashboard.html`)
- **Executive Dashboard**: 7 real-time KPI cards + 4 theme-aware Chart.js visualizations (Daily Attendance, Subject-Wise Attendance, Distribution Doughnut, Monthly Trend) + Recent Sessions feed.
- **Attendance Marking Terminal (`attendance.html`)**:
  - Live roster search filter, one-click **All Present / All Absent**, per-student **[Present] / [Absent] / [Leave]** toggles, and remarks.
  - Approved student leave requests are automatically highlighted and pre-populated.
  - Compound uniqueness index (`subjectId + dateString`) prevents duplicate sessions per subject per day.
  - Past session viewer, editor, and session deletion.
- **Leave Review Queue (`leaves.html`)**: Filter and approve/reject student leave applications with review remarks.
- **Reports & Export Center (`reports.html`)**: Filter by department, semester, section, subject, or date range; print A4 institutional reports; export formula-injection-safe `.csv` files.
- **Low Attendance Alerts (`low-attendance.html`)**: Flags students below $75\%$ with consecutive absence counts, CSV export, and printable HoD Warning Notices.

### 3. Administrator Controls (`students.html`, `teachers.html`, `subjects.html`, `audit-logs.html`)
- **Student Directory**: Search, multi-filter, column sorting, pagination, individual analytics modal, and **Bulk CSV Import**.
- **Faculty & Curriculum Management**: Manage teachers, portal credentials, subject assignments, and enrolled rosters.
- **Security & Activity Audit Logs**: Immutable trail of logins, password changes, CRUD operations, attendance updates, and leave reviews.

### 4. Modern UI/UX & Accessibility
- **Adaptive Light / Dark / System Theme**: Driven by `<meta name="color-scheme" content="light dark">`, `light-dark()` tokens, FOUC prevention, header quick toggle, and 3-state selector in `settings.html`.
- **Native `<dialog>` Modals & Confirmations**: Accessible top-layer dialogs with `Esc` and light-dismiss support, replacing blocking browser `alert()`/`confirm()`.
- **Accessible Toast Stack**: `popover="manual"` + `aria-live="polite"` notifications with dismiss controls and `prefers-reduced-motion` support.

---

## Security & Vulnerability Hardening

- **Strict Content Security Policy (CSP)**: Zero inline `<script>` tags and zero inline `onclick=` handlers (`script-src 'self' https://cdn.jsdelivr.net`).
- **XSS Protection**: All dynamic values rendered into DOM templates are escaped via `escapeHTML()`, and CSV cells neutralize formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **NoSQL Injection & ReDoS Defense**: Recursive request sanitization strips `$`-prefixed and dotted keys; all search inputs escape regex metacharacters before building `RegExp`.
- **Authentication & Authorization**:
  - `HS256` JWTs passed strictly via `Authorization: Bearer` headers (query-string tokens rejected).
  - Generic login errors prevent user/USN enumeration.
  - Rate limiting (`express-rate-limit`) on auth and API endpoints.
  - Role-Based Access Control (`admin`, `teacher`, `student`) plus teacher-subject ownership enforcement on attendance writes.
  - `npm audit`: **0 vulnerabilities**.

---

## Modular Project Structure

```text
smart-attendance-system/
├── client/
│   ├── css/
│   │   ├── style.css              # Modular CSS entrypoint
│   │   ├── tokens.css             # Light/dark color-scheme & design tokens
│   │   ├── base.css               # Reset, typography & accessibility utilities
│   │   ├── layout.css             # Sidebar, header & responsive shell
│   │   ├── components.css         # Cards, tables, badges, dialogs & toasts
│   │   ├── pages.css              # Portal & page-specific styles
│   │   └── print.css              # A4 institutional print styles
│   ├── js/
│   │   ├── core/                  # Shared modules (theme-init, theme, utils, toast, modal, api, auth)
│   │   └── pages/                 # Dedicated page controllers (one file per page)
│   └── *.html                     # Modular HTML pages (login, dashboards, attendance, leaves, reports, etc.)
├── server/
│   ├── config/                    # env.js, db.js (Local / Atlas / Embedded MongoDB fallback)
│   ├── middleware/                # security.js, validate.js, authMiddleware.js, errorHandler.js
│   ├── utils/                     # attendanceMath.js, csvExporter.js, auditLogger.js
│   ├── models/                    # User, Student, Teacher, Subject, AttendanceSession, AttendanceRecord, LeaveRequest, AuditLog
│   ├── controllers/               # auth, student, teacher, subject, attendance, analytics, report, leave, audit
│   ├── routes/                    # Modular Express routers
│   ├── scripts/seed.js            # Repeatable demo dataset seeder
│   ├── app.js                     # Express app configuration
│   └── server.js                  # HTTP server bootstrap & graceful shutdown
├── tests/
│   ├── unit.test.js               # Pure logic, CSV & validator unit tests
│   ├── api.test.js                # End-to-end API & RBAC integration tests
│   └── security.test.js           # CSP, CORS, NoSQLi, ReDoS, IDOR & CSV injection tests
├── installer/
│   ├── src/                       # Windows launcher & setup C#/PowerShell sources
│   └── Smart-Attendance-Installer/
│       ├── Smart-Attendance-Setup.exe  # Standalone Windows setup executable
│       ├── SmartAttendance.exe         # Native Windows app launcher
│       └── INSTALL-GUIDE.txt
├── scripts/
│   └── build-installer.js         # Rebuilds the standalone Windows installer folder
├── .env.example                   # Environment template
└── package.json
```

---

## Running on Localhost

### Prerequisites
- **Node.js** v18+ (tested on Node v22.18.0)
- **MongoDB** (local `mongod` on port `27017` or MongoDB Atlas URI; automatically falls back to embedded MongoDB if unreachable)

### Setup & Start
```powershell
# 1. Install dependencies
npm install

# 2. Configure environment variables
Copy-Item .env.example .env

# 3. Seed sample academic dataset (optional; server also auto-seeds empty databases)
npm run seed

# 4. Start the localhost server
npm start
```

Open **`http://localhost:5050`** in your browser.

---

## Standalone Windows `.exe` Installer

A ready-to-use standalone Windows installation folder is provided in **`installer/Smart-Attendance-Installer/`**:
- **`Smart-Attendance-Setup.exe`**: Self-extracting Windows installer that installs the bundled Node.js runtime, server, client, and dependencies into `%LOCALAPPDATA%\SmartAttendance`, generates a unique `JWT_SECRET`, creates Desktop & Start Menu shortcuts, and launches the app at `http://localhost:5050`.
- **`SmartAttendance.exe`**: Native Windows launcher executable.
- Supports silent installation via `Smart-Attendance-Setup.exe /Q`.

To rebuild the installer folder from source on Windows:
```powershell
npm run build:installer
```

---

## Automated Testing

Run the full unit, API integration, and security regression suite (22 tests):
```powershell
npm test
```

Check package vulnerabilities:
```powershell
npm audit
```

---

## Sample Demo Credentials

| Role | Identifier | Password |
|---|---|---|
| **Administrator** | `admin@college.edu` | `admin123` |
| **Faculty (CSE)** | `prof.sharma@college.edu` | `teacher123` |
| **Faculty (ISE)** | `prof.suresh@college.edu` | `teacher123` |
| **Student (High Tier)** | `1MS21CS001` | `student123` |
| **Student (Low Tier)** | `1MS21CS018` | `student123` |
| **Student (Critical Tier)** | `1MS21CS020` | `student123` |
