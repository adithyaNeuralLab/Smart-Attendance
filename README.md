# Smart Academic Attendance & Student Monitoring Ecosystem (v3.0.0)

A comprehensive, AI-assisted, security-hardened academic attendance monitoring, prediction, multi-modal verification, leave reconciliation, and institutional governance ecosystem built with **Node.js**, **Express.js**, **MongoDB (Mongoose ODM)**, **Modular Vanilla ES6+ JavaScript**, **PWA + Offline Auto-Sync**, **Server-Sent Events (SSE)**, and **Chart.js**.

---

## Architecture Overview

```mermaid
flowchart LR
  Browser["PWA / Web Client (Admin, HoD, Faculty, Coordinator, Staff, Student, Parent)"] -->|HTTP + SSE| Express["Express API & Static Server"]
  Express --> Security["Helmet CSP + CORS + Rate Limit + NoSQLi/ReDoS Guard + 2FA/Lockout"]
  Security --> Auth["JWT Access + Rotating Refresh Tokens & Granular RBAC"]
  Auth --> Modules["Modular Controllers: Auth, Attendance, SmartModes, Timetable, Leaves, Insights, Governance, Parent, Notifications"]
  Modules --> Services["AI Prediction Engine, Geofencing, AES-256-GCM Backups, Multi-Channel Dispatcher"]
  Modules --> MongoDB["MongoDB (Local / Atlas / Embedded Fallback)"]
```

---

## What's New in v3.0.0

### 1. Multi-Modal Smart Attendance Verification (`smart-modes.html`, `student-dashboard.html`)
- **Dynamic QR + GPS Geofencing**: Faculty generate time-limited, dynamic QR codes tied to campus coordinates and radius (`Haversine` distance check). Prevents expired tokens and duplicate scans.
- **NFC / RFID Smart ID Card Terminal**: Instant tap-to-mark roll call using student card UIDs (e.g., `RFID-1MS21CS001`).
- **Consent-Gated Biometric / Face Check-In**: Privacy-respecting check-in workflow requiring explicit student opt-in consent, salted template digest, and faculty verification queue.
- **Attendance Corrections & Register Signing**: Students request corrections with reason tracking and complete audit change history; faculty and HoDs digitally countersign registers using `HMAC-SHA256` digests.
- **Offline Mode with Auto-Sync & PWA (`sw.js`, `manifest.webmanifest`)**: Queue attendance sessions locally during network outages and auto-sync upon reconnect with conflict detection.

### 2. AI Intelligence, Insights & Dedicated HoD Portal (`insights.html`, `hod-portal.html`)
- **AI Attendance Trajectory & Defaulter Prediction**: Analyzes historical velocity, consecutive absences, internal assessment scores, and configurable eligibility thresholds to project end-of-term percentages, assign risk categories (`Low Risk`, `Watchlist`, `High Risk`, `Critical Risk`), and generate personalized recovery advice.
- **Pattern & Anomaly Detection**: Flags repeated weekday absences (e.g. Monday spikes), frequent subject drops, and irregular session bursts.
- **Engagement Risk & Student Counselling**: Record faculty counselling discussions, follow-up dates, and student improvement commitments.
- **Comparative Institutional Analytics**: Department-wise, semester-wise, section-wise, subject-wise, faculty-wise, date-filtered, and year-over-year archive comparisons.
- **Dedicated HoD Portal**: Department-scoped KPIs, unsigned register queue with one-click SHA-256 countersigning, and multi-level leave approval oversight.

### 3. Smart Timetable, Calendar & Substitution Management (`timetable.html`)
- Weekly class schedules (`GET /api/timetable/today` quick-pick directly inside `attendance.html`), academic holidays & examination deadlines calendar, and Faculty Substitution / Proxy workflows granting authorized temporary roll-call access.

### 4. Parent / Guardian Portal (`parent-login.html` & `parent-dashboard.html`)
- Separate guardian credentials to monitor linked ward attendance rates, AI risk standing, subject breakdown, recent absences, and leave status.

### 5. Advanced Leave Management & Multi-Channel Alerts (`leaves.html`, `student-dashboard.html`)
- Safe medical/supporting document upload & download (`PDF`, `PNG`, `JPEG` up to 1 MB).
- Leave balances per category (`Medical`, `Academic`, `Duty`, `Personal`), multi-level escalation (`Faculty -> HoD` for $\ge 3$ days or `Duty Leave`), and automatic retroactive attendance reconciliation when approved.
- Multi-channel notification dispatcher (`Email`, `SMS`, `WhatsApp`, `In-App/Push`), live Server-Sent Events (`SSE`) dashboard updates, and Daily/Weekly summary digests.

### 6. Governance, Multi-Campus & Resilience (`governance.html`, `settings.html`)
- **Multi-Campus & Configurable Eligibility Rules**: Campus isolation and per-institution, per-department, per-semester, or per-subject minimum & condonation percentages.
- **Bulk Operations, Archiving & Custom Report Builder**: Semester promotions, section transfers, faculty reassignments, academic-year rollover, consolidated student transcripts, and saved custom report templates.
- **Enterprise Account Security**: Optional TOTP / Email OTP Two-Factor Authentication (`2FA`), failed-attempt account lockout, rotating refresh tokens, active device session revocation, suspicious IP login alerts, and email-verified password reset.
- **Encrypted Database Backups (`AES-256-GCM`)**: Encrypted snapshots on disk with retention metadata, SHA-256 checksums, and admin-controlled verification/restore.

### 7. Engineering Foundation & DevOps Modernization
- **API Versioning (`/api/v1`)**: All REST routes are canonically mounted under `/api/v1`. Legacy `/api/*` paths remain available as backwards-compatible aliases returning standard `Deprecation: true`, `Sunset`, and `Link: </api/v1/...>; rel="successor-version"` headers.
- **CSP-Compatible OpenAPI 3 Documentation (`/api/docs`)**: Interactive Swagger UI served strictly from `'self'` (zero inline `<script>` tags or `onclick=` handlers), backed by live OpenAPI 3.0.3 schema at `/api/docs/openapi.json` auto-documenting Auth, Attendance, Smart Modes, Leaves, Insights, Governance, and System routes.
- **Structured JSON Logging (`pino` + `pino-http`)**: Every HTTP request carries an `X-Request-Id` correlation header (propagated in responses and error payloads), authenticated `userId` and `userRole`, and `latencyMs`. Passwords, JWTs, refresh tokens, OTP/TOTP secrets, `Authorization` headers, cookies, and sensitive query parameters are automatically redacted (`[REDACTED]`).
- **Operational Health & Diagnostics Probes**: `GET /healthz` (liveness), `GET /readyz` (MongoDB live ping + disk free-space readiness check), and admin-only `GET /api/v1/system/info` (version, uptime, memory, DB status).
- **Centralized Error Codes (`AppError`)**: Standardized machine-readable `code`, HTTP `status`, `i18nKey`, and `requestId` across API error responses.
- **Containerization & CI Pipeline**: Multi-stage non-root `Dockerfile`, `docker-compose.yml` (`app` + `mongo:7` + persistent volumes + healthchecks), `.dockerignore`, ESLint + Prettier configs, and GitHub Actions CI (`.github/workflows/ci.yml`).

---

## Security & Vulnerability Hardening

- **Strict Content Security Policy (CSP)**: Zero inline `<script>` tags and zero inline `onclick=` handlers (`script-src 'self' https://cdn.jsdelivr.net`).
- **XSS & CSV Formula Injection Protection**: All DOM outputs escaped via `escapeHTML()`; exported CSV fields sanitize formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **NoSQL Injection & ReDoS Defense**: Recursive request sanitization strips `$`-prefixed and dotted keys; search inputs escape regex metacharacters.
- **Ticket-Authenticated SSE & Refresh Token Rotation**: Short-lived single-use SSE tickets and SHA-256 hashed refresh tokens with device tracking.
- **`npm audit`**: **0 vulnerabilities**.

---

## Modular Project Structure

```text
smart-attendance-system/
├── client/
│   ├── manifest.webmanifest       # PWA Web App Manifest
│   ├── sw.js                      # Service Worker for offline shell & PWA support
│   ├── css/                       # Modular CSS tokens, layout, components, pages, print
│   ├── js/
│   │   ├── core/                  # api, auth, nav, modal, toast, theme, utils, login-security, offline-sync, realtime
│   │   └── pages/                 # Dedicated page scripts (dashboard, attendance, smart-modes, timetable, insights, hod-portal, governance, parent-dashboard, etc.)
│   └── *.html                     # Portals for Admin, HoD, Faculty, Student, and Parent
├── server/
│   ├── config/                    # env.js, db.js, openapi.js (OpenAPI 3.0.3 spec)
│   ├── middleware/                # security.js, validate.js, authMiddleware.js, requestLogger.js, errorHandler.js
│   ├── services/                  # eligibilityService.js, notificationService.js
│   ├── utils/                     # AppError, logger (pino), attendanceMath, predictionEngine, cryptoSecurity, geoUtils, eventBus, csvExporter, auditLogger
│   ├── models/                    # 22 Mongoose models (User, Student, Campus, TimetableSlot, EligibilityRule, QrAttendanceToken, BackupRecord, etc.)
│   ├── controllers/               # auth, attendance, attendanceMode, timetable, insights, governance, leave, parent, notification, system, student, teacher, subject, analytics, report, audit
│   ├── routes/                    # apiV1Router.js + modular Express routers mounted under /api/v1 and /api
│   ├── scripts/seed.js            # Repeatable v3.0.0 demo dataset seeder
│   ├── app.js
│   └── server.js
├── tests/
│   ├── unit.test.js               # Pure logic, CSV & validator unit tests
│   ├── api.test.js                # Core v2 API & RBAC integration tests
│   ├── security.test.js           # CSP, CORS, NoSQLi, ReDoS, IDOR & CSV injection tests
│   ├── v3_features.test.js        # QR+GPS, RFID, Biometric, Offline Sync, Signing, Multi-level Leave, AI, Governance, 2FA & SSE tests
│   └── foundation.test.js         # API v1 versioning, OpenAPI CSP compliance, health/readiness probes, X-Request-Id, Pino redaction & AppError tests
├── .github/workflows/ci.yml       # GitHub Actions CI (install, lint, test, npm audit --audit-level=high)
├── Dockerfile                     # Multi-stage non-root production container
├── docker-compose.yml             # App + MongoDB 7 + persistent volumes + healthchecks
├── .dockerignore
├── eslint.config.js               # ESLint v9 flat config
├── .prettierrc.json               # Prettier formatting config
├── installer/
│   ├── src/                       # Windows launcher & setup C#/PowerShell sources
│   └── Smart-Attendance-Installer/
│       ├── Smart-Attendance-Setup.exe
│       ├── SmartAttendance.exe
│       └── INSTALL-GUIDE.txt
├── scripts/
│   └── build-installer.js
├── .env.example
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

A standalone Windows installation folder is provided in **`installer/Smart-Attendance-Installer/`**:
- **`Smart-Attendance-Setup.exe`**: Self-extracting Windows installer that installs the bundled Node.js runtime, modular server, PWA web client, and dependencies into `%LOCALAPPDATA%\SmartAttendance`, generates a unique `JWT_SECRET`, creates Desktop & Start Menu shortcuts, and launches the app at `http://localhost:5050`.
- **`SmartAttendance.exe`**: Native Windows launcher executable.
- Supports silent installation via `Smart-Attendance-Setup.exe /Q`.

To rebuild the installer folder from source on Windows:
```powershell
npm run build:installer
```

---

## DevOps & Production Operations

### Docker & Docker Compose
Run the full stack (Node.js 20 Alpine non-root container + MongoDB 7 with persistent volumes and container healthchecks):

```bash
# Build and start app + MongoDB in detached mode
JWT_SECRET="$(openssl rand -hex 32)" docker compose up -d --build

# Inspect container status and structured JSON logs
docker compose ps
docker compose logs -f app

# Stop stack (keep database & upload volumes)
docker compose down
```

### API Versioning & Interactive OpenAPI 3 Docs
- **Canonical API Base**: `/api/v1/*` (e.g., `POST /api/v1/auth/login`, `GET /api/v1/attendance/sessions`)
- **Legacy Alias**: `/api/*` remains enabled by default (`ENABLE_LEGACY_API_ALIAS=true`) and attaches `Deprecation: true`, `Sunset`, and `Link` headers pointing to `/api/v1/*`.
- **OpenAPI 3 UI**: Open `http://localhost:5050/api/docs/` (raw JSON spec at `/api/docs/openapi.json`). All Swagger UI assets are self-hosted to comply with strict `script-src 'self'` CSP.

### Health, Readiness & System Info Probes
| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /healthz` | Public | Kubernetes/Docker liveness probe (`status: "ok"`, `uptimeSeconds`) |
| `GET /readyz` | Public | Readiness probe verifying live MongoDB ping and free disk space (`200` / `503`) |
| `GET /api/v1/health` | Public | Backwards-compatible service status payload |
| `GET /api/v1/system/info` | Admin JWT | Runtime version, Node.js info, memory usage, uptime, and DB status |

### Structured Logging & Request Correlation
- Logs are emitted as structured JSON via **Pino** (`pino` + `pino-http`) with `requestId`, `userId`, `userRole`, and `latencyMs`.
- Incoming safe `X-Request-Id` headers are preserved; otherwise a UUIDv4 is generated and returned on every HTTP response and error body.
- Sensitive fields (`password`, `token`, `refreshToken`, `otp`, `totpSecret`, `Authorization`, `cookie`, and sensitive query params) are redacted automatically.

### CI/CD, Linting & Code Formatting
GitHub Actions (`.github/workflows/ci.yml`) automatically runs on pushes and pull requests:
```bash
npm ci
npm run lint
npm test
npm audit --audit-level=high
```

---

## Automated Testing & Security Verification

Run all 38 automated unit, API, security, v3.0.0 ecosystem, and engineering foundation tests:
```powershell
npm test
```

Run ESLint & Prettier checks:
```powershell
npm run lint
npm run format:check
```

Check package vulnerabilities:
```powershell
npm audit
```

---

## Sample Demo Credentials

| Role | Identifier | Password | Portal |
|---|---|---|---|
| **Administrator** | `admin@college.edu` | `admin123` | `teacher-login.html` |
| **Head of Department (CSE)** | `hod.cse@college.edu` | `hod123` | `teacher-login.html` |
| **Faculty (CSE)** | `prof.sharma@college.edu` | `teacher123` | `teacher-login.html` |
| **Faculty (ISE)** | `prof.suresh@college.edu` | `teacher123` | `teacher-login.html` |
| **Student (High Tier)** | `1MS21CS001` | `student123` | `student-login.html` |
| **Student (Low Tier)** | `1MS21CS018` | `student123` | `student-login.html` |
| **Student (Critical Tier)** | `1MS21CS020` | `student123` | `student-login.html` |
| **Parent / Guardian (Ward: `1MS21CS001`)** | `parent.aarav@college.edu` | `parent123` | `parent-login.html` |

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for full details.

