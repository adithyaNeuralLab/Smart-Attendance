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
- **Containerization & CI Pipeline**: Multi-stage non-root `Dockerfile`, `docker-compose.yml` (`app` + `mongo:7` + optional `redis` profile + persistent volumes + healthchecks), `.dockerignore`, ESLint + Prettier configs, and GitHub Actions CI (`.github/workflows/ci.yml`).

### 8. Async Background Jobs, Cron Scheduler, Caching & Idempotency (`jobs.html`)
- **Dual-Driver Job Queue (`server/services/jobQueue.js`)**: Runs on **BullMQ + Redis** when `REDIS_URL` is configured and reachable, with automatic zero-config fallback to an **in-process exponential-backoff queue** (same resilience pattern as the embedded MongoDB fallback).
- **Offloaded Heavy & Periodic Work (`server/services/jobProcessors.js`)**: Notification dispatch (`notification.dispatch`), daily/weekly digests (`digest.generate`), formula-safe async CSV exports (`report.export`), AES-256-GCM backups with retention cleanup (`backup.create`), and AI risk recalculation (`ai.risk.recalculate`).
- **Admin-Configurable Cron Scheduler (`server/services/cronScheduler.js`, `node-cron`)**: Ships with 4 persisted, live-editable schedules — nightly AI risk recomputation (`0 2 * * *`), 7:00 AM daily parent absence digest (`0 7 * * *`), Friday weekly HoD summary digest (`0 16 * * 5`), and nightly encrypted backup + retention cleanup (`30 2 * * *`).
- **Admin Job Monitoring Console (`jobs.html`, `/api/v1/jobs`)**: Track `JobRun` status, attempt counts, duration, and failure reasons; trigger on-demand jobs or manually re-run failed runs; edit and trigger cron schedules; inspect or flush analytics cache.
- **Analytics Response Caching (`server/services/cacheService.js`)**: Redis + in-memory TTL LRU fallback for heavy analytics/insights endpoints (`X-Cache: HIT|MISS`) with automatic invalidation whenever attendance or leave records change.
- **Idempotency Keys (`server/middleware/idempotency.js`)**: `Idempotency-Key` protection on `POST /api/v1/attendance/mark`, `POST /api/v1/attendance/sessions`, `POST /api/v1/attendance-modes/offline-sync`, and `POST /api/v1/leaves` replays exact responses (`X-Idempotent-Replay: true`) on retries and rejects payload mismatch with `409 Conflict`.

### 9. Anti-Proxy Attendance & Fraud Detection Engine (`fraud-review.html`, `smart-modes.html`, `settings.html`)
- **Rotating HMAC-Signed QR Codes**: QR payloads refresh every **15–30 seconds** (`POST /api/v1/attendance-modes/qr/:tokenId/rotate`) with server-signed HMAC-SHA256 nonces and live countdown; screenshots or forwarded codes expire automatically (`410 Gone`).
- **Non-Invasive Device Binding**: First student login binds the account to a hashed fingerprint (`SHA-256(userAgent | platform | stableClientSalt)` — zero invasive browser tracking). Sign-ins from a new device are queued for Faculty/HoD approval (`403 DEVICE_APPROVAL_REQUIRED`).
- **5-Signal Fraud Scoring Engine (`server/utils/fraudEngine.js`, 0–100 score)**:
  1. Same device marking attendance for multiple students in one session (`SHARED_DEVICE_MULTI_STUDENT`)
  2. Same IP address + near-identical timestamp clusters (`IP_TIMESTAMP_CLUSTER`)
  3. Impossible travel velocity between two scans (`IMPOSSIBLE_TRAVEL`)
  4. GPS spoofing indicators: `accuracy = 0`, mocked location flag, or bit-identical constant coordinates (`GPS_SPOOFING_INDICATOR`)
  5. Scan distance exceeding faculty live classroom location limit (`EXCESSIVE_FACULTY_DISTANCE`)
- **Fraud Review Queue (`fraud-review.html`, `/api/v1/fraud`)**: `FraudAlert` workflow (`open` / `dismissed` / `confirmed`) with forensic evidence inspection, one-click confirm + revoke to Absent, pending device-binding approvals, and full `AuditLog` tracking for every flag, decision, and device approval.
- **Optional 3-Digit Proximity Challenge**: Faculty can project a random 3-digit classroom code valid for **60 seconds** alongside the rotating QR.
- **Configurable False-Positive Threshold**: HoD/Admin can tune `alertThreshold` (10–95) and signal parameters directly in `settings.html` or `fraud-review.html` (`PUT /api/v1/fraud/settings`).

### 10. Privacy-Preserving On-Device Face Biometrics, Liveness & Kiosk Mode (`face-kiosk.html`, `privacy.html`)
- **Zero Raw Images on Server or Disk**: Powered by client-side `@vladmandic/face-api` (`https://cdn.jsdelivr.net`, strict CSP compliant). All 128-D face embeddings and landmark liveness metrics are computed strictly in browser memory; the backend explicitly rejects any payload containing raw images (`400 RAW_IMAGE_FORBIDDEN`).
- **Consent-Gated 3–5 Frame Enrollment (`AES-256-GCM`)**: Students opt in, capture 3–5 frames with lighting/sharpness quality verification, and only the averaged 128-D float embedding is stored encrypted via **AES-256-GCM with a unique per-student random salt** (`FaceEmbedding`). Revoking consent immediately deletes the encrypted embedding.
- **Single-Use Expiring Liveness Challenges**: Random server-issued challenges (`blink`, `turn_left`, `turn_right`, `smile`) with 90-second TTL and atomic single-use consumption (`LivenessChallenge`) defeat photo and video replay attacks.
- **Per-Campus Thresholds & Faculty Queue Routing**: Configurable `matchThreshold` (auto-verified Present) and `reviewThreshold` (low confidence auto-routed to Faculty Verification Queue), plus lighting minimum and retry limits with automatic QR/RFID fallback.
- **Classroom Face Kiosk Mode (`face-kiosk.html`)**: Offline-capable tablet walk-up interface with 1:1 or 1:N enrolled section matching, auto-reset after each scan, and automatic offline sync upon reconnect.
- **Student Privacy Dashboard & Accessibility Alternative (`privacy.html`)**: Full transparency report showing exact data held (`Raw Images Stored: 0`, encryption format, dimensions, check-in log), one-click consent revocation/deletion, and camera-free accessibility exemption for QR/RFID roll-call.

### 11. Student Engagement, What-If Planner, Goals & Recovery Plan (`student-dashboard.html`, `planner.html`)
- **Streaks & Approved-Leave Freezes**: Tracks consecutive-present classes and days, personal best streaks, and automatic **Streak Freezes** whenever an approved leave occurs.
- **Rule-Based Badges (`Badge` + `StudentBadge` + `badges.award` job)**: Automatically awards **Perfect Week**, **Comeback Kid**, **90% Club**, **Early Bird**, and **Zero Proxy Flags** with in-app achievement celebrations.
- **Opt-In Anonymized Leaderboards**: Section leaderboards are strictly opt-in (`leaderboardOptIn: false` by default), default to anonymized aliases (`anonymizedAlias: true`), and highlight only positive-standing peers (`>= 75%`) — zero shaming of low performers.
- **What-If Planner (`planner.html`)**: Students simulate planned absences and approved leaves per subject to preview projected percentages, safe-bunk margins, and exact recovery targets (`"Attend next X of Y remaining classes"`).
- **Personal Subject Goals & SVG Progress Rings**: Set custom per-subject target percentages (50–100%) with SVG circular progress rings and encouraging off-track in-app reminders.
- **Smart Recovery Plan Generator**: Merges weekly `TimetableSlot`s, remaining working days, and `AcademicEvent` holidays into a dated class-by-class attendance checklist.
- **Shareable Weekly Personal Recap Card (Zero PII)**: Renders a downloadable PNG recap card locally on HTML5 `<canvas>` with **zero PII** (no name, USN, or email) alongside optional weekly in-app notifications.

### 12. Academic Marks, Assessments, Correlation Analytics & NBA/NAAC CO/PO (`marks.html`, `student-dashboard.html`, `insights.html`)
- **Models (`Assessment`, `MarkEntry`, `GradeScale`, `SemesterResult`)**: Supports `IA1`, `IA2`, `Assignment`, `Lab`, and `Quiz` assessments with `maxMarks`, `weight`, `date`, `absentFlag`, campus-configurable CBCS `GradeScale` bands, and persisted semester SGPA/CGPA results.
- **Faculty Marks-Entry Grid (`marks.html`)**: Keyboard-navigable spreadsheet grid (`ArrowUp`/`ArrowDown`/`Enter`), **bulk paste from Excel/CSV** (`USN, Marks, AbsentFlag, Remarks`), strict validation (`0 <= marks <= maxMarks`), and **HoD Approval Lock** (`POST /api/v1/marks/assessments/:id/lock`) that freezes marks (`423 ASSESSMENT_LOCKED` on subsequent edits) with Admin-only emergency unlock.
- **Student Marks Panel & SGPA/CGPA Calculator (`student-dashboard.html`)**: Shows per-subject assessments, weighted percentage, CBCS grade, class average, and **anonymized rank band** (`Top 10%`, `Top 25%`, etc. — zero peer names/USNs ever exposed) plus an interactive SGPA/CGPA simulator (`POST /api/v1/marks/student/cgpa-simulate`).
- **Attendance vs. Marks Correlation Analytics (`insights.html`, `GET /api/v1/marks/correlation`)**: Interactive Chart.js scatter plot (`Attendance %` vs `Weighted Marks %`), overall and subject-wise **Pearson correlation coefficient (`r`)**, and an automated **HoD Attendance-Impact Insight** comparing students at `>= 75%` vs `< 75%` attendance.
- **Marks-Aware AI Risk Prediction (`predictionEngine.js`)**: Automatically computes each student's chronological **assessment trend** (`Improving` / `Declining` / `Stable`) and adjusts AI dropout/defaulter risk scores and recommendations accordingly.
- **NBA/NAAC CO/PO Mapping & Formula-Safe CSV Exports**: Optional Course-Outcome (`CO1`–`CO6`) and Program-Outcome (`PO1`–`PO12`) toggle per assessment with attainment level reporting (Level 0–3) and formula-injection-safe CSV downloads (`GET /api/v1/marks/export/csv` & `?type=copo`).

### 13. Next-Gen AI Layer: Tool-Calling Assistant, Explainable Risk & Model Lab (`ai-assistant.js`, `model-lab.html`, `insights.html`, `hod-portal.html`)
- **Natural-Language Chat Widget on All Portals (`js/core/ai-assistant.js`)**: Automatically mounted across Admin, HoD, Faculty, Coordinator, Staff, Student, and Parent portals. Powered by a pluggable LLM provider (`LLM_PROVIDER=mock|openai|gemini`, `LLM_API_KEY`, `LLM_MODEL`) with a deterministic **offline `mock` provider** enabled by default.
- **Zero Raw DB Access — Strict Role/Campus Tool Calling**: Every query executes strictly through role-allow-listed tools (`calculate_subject_skip_margin`, `get_my_attendance_summary`, `get_my_marks_and_gpa`, `get_ward_summary`, `list_low_attendance_students`, `get_student_risk_profile`, `get_attendance_marks_correlation`, `draft_student_counselling`, `generate_weekly_hod_brief`) scoped to the caller's `role`, `department`, and `campusId`.
- **Prompt-Injection Defence & External-LLM PII Redaction (`aiGuardrails.js`)**: Treats both user prompts and stored text (leave reasons, counselling notes) as untrusted data; strips instruction-override and tool-spoofing directives; enforces dedicated rate limiting (`AI_RATE_LIMIT_MAX`); logs every query, denied tool, and blocked injection to `AuditLog`; and automatically redacts PII (names, USNs, emails, phones) before calling external LLM providers unless Admin explicitly opts in (`LLM_ALLOW_EXTERNAL_PII` / `AiPolicySettings`).
- **Explainable SHAP-Like Predictions (`predictionEngine.js`)**: Every risk score includes an additive breakdown of top contributing factors (e.g., `+18 risk: 4 consecutive absences`, `+12 risk: Declining assessment trend`) displayed in `insights.html` and `student-dashboard.html`.
- **Pure-JS Logistic Regression & Admin Model Lab (`logisticRegression.js`, `model-lab.html`)**: Trains L2-regularized Logistic Regression classifiers on archived semesters (`ArchivedRecord`), persists versioned weights and exact validation metrics (`Precision`, `Recall`, `F1`, `AUC-ROC`, `Accuracy`, `Brier Score`) in `MlModelVersion`, and benchmarks them side-by-side against the rule-based engine with one-click version activation.
- **Auto-Generated Narrative Summaries**: One-click **Weekly HoD Narrative Brief** (`hod-portal.html`, `GET /api/v1/ai/summaries/hod-weekly`) and editable **Per-Student AI Counselling Draft** (`Auto-Draft with AI` inside `insights.html`, `POST /api/v1/ai/summaries/counselling-draft`).

### 14. Communications Hub, Real Web Push (VAPID), PTM Scheduler, Multi-Language i18n & DLT Templates (`communications.html`, `templates.html`)
- **Targeted Announcements (`Announcement`)**: Faculty/HoD/Admin post announcements scoped by role, department, semester, section, and subject with safe PDF/PNG/JPG attachments (`<= 1 MB`), expiry dates, pinning, read receipts, and acknowledgement-required tracking.
- **Moderated Two-Way Messaging (`MessageThread`)**: Rate-limited student/parent $\leftrightarrow$ faculty conversations with automatic profanity/abuse filtering, faculty office-hours availability notices, and HoD/Admin message redaction & thread closure logged to `AuditLog`.
- **Parent-Teacher Meeting (PTM) Scheduler (`PtmSlot`)**: Faculty publish In-Person or Online slots, parents book for their linked wards, anyone can export an RFC 5545 calendar invite (`.ics` with 15-min `VALARM`), and faculty can trigger localized PTM reminder notifications.
- **Real Web Push (VAPID) + PWA Service Worker (`webPushService.js`, `sw.js`)**: Pure-Node P-256 VAPID (RFC 8292) ES256 JWT signing, per-device subscription management (`PushSubscription`), `push` + `notificationclick` Service Worker handlers, and automatic SSE/in-app fallback.
- **Notification Preference Center (`NotificationPreference`)**: Per-channel (`inApp`, `webPush`, `email`, `sms`, `whatsapp`), per-event toggles, overnight-safe **Quiet Hours** (deferring non-security alerts), digest frequency (`immediate` / `daily` / `weekly` / `off`), and preferred language.
- **Multi-Language i18n (`client/js/core/i18n.js`, `client/locales/{en,hi,kn}.json`, `server/utils/serverI18n.js`)**: Live language switching across **English**, **Hindi (`हिन्दी`)**, and **Kannada (`ಕನ್ನಡ`)** with automatic English fallback and localized server notifications (zero hard-coded UI strings in new pages).
- **Admin Template Manager with India TRAI DLT Support (`templates.html`, `NotificationTemplate`)**: Manage localized Email/SMS/WhatsApp templates with `{{variable}}` interpolation, live preview, and validated 12–20 digit India TRAI DLT Template & Entity IDs.

### 15. Analytics Lab, Operational Dashboards, Branded PDF/XLSX Exports & NAAC/NBA Register (`analytics-lab.html`, `insights.html`)
- **Attendance Heatmaps & Cohort Trends (`analyticsLabEngine.js`)**: Daily calendar heatmaps per class/student, **Weekday $\times$ Period matrix** (`Mon–Sat` $\times$ `P1–P6`) per department, and weekly cohort attendance trends with `IntersectionObserver` lazy-loaded charts.
- **5 Operational Dashboards**:
  1. **Faculty Punctuality & Session-Start Delay** (average delay minutes, on-time `%`)
  2. **Classroom / Lab Utilization & Occupancy**
  3. **Subject Difficulty vs. Attendance** (`100 - avgMarks%` vs attendance `%`)
  4. **First-Hour vs. Mid-Day vs. Last-Hour Drop Analysis**
  5. **Dropout-Risk Cohort Funnel** (`Enrolled` $\to$ `Watchlist` $\to$ `<75%` $\to$ `<65%` $\to$ `Urgent <65% & Marks <60%`)
- **Explainable Next-Week Class-Size Forecast**: Uses historical weekday seasonality blended with the `AcademicEvent` holiday calendar to predict expected attendance per day (automatically forecasting `0` classes on institutional holidays).
- **Click-to-Drill-Down (Server-Side Paginated)**: Clicking chart bars filters a server-paginated student list (`GET /api/v1/analytics-lab/drilldown`) $\to$ click any student to inspect their RBAC & campus-scoped profile and personal calendar heatmap.
- **Scheduled PDF/XLSX Report Subscriptions (`ScheduledReportSubscription`)**: Subscribe any saved `ReportTemplate` to `daily`, `weekly`, or `monthly` background job delivery (`report.scheduled.dispatch`) with real PDF or XLSX attachments.
- **Branded Export Engine with Public QR Verification (`reportExportEngine.js`)**: Generates formula-injection-safe **XLSX (`exceljs`)** and **PDF (`pdfkit`)** reports with campus branding, headers/footers, page numbers, and an embedded **QR Verification Stamp** linking to public `GET /api/v1/reports/verify/:reportId?hash=<sha256>` with tamper detection (`409` on hash mismatch).
- **Print-Ready NAAC / NBA Attendance Register**: Dedicated A4 landscape print layout (`@media print`) with institutional header, ordered date columns (`P`/`A`/`L`), eligibility summary, and Faculty/HoD/Principal signature blocks.

### 16. WebAuthn Passkeys, Advanced PWA, Offline Conflict Diff, Mobile-First UX, Capacitor Android APK & Low-Bandwidth Mode
- **WebAuthn / Passkey Login (`@simplewebauthn/server`, `Credential`, `client/js/core/webauthn.js`)**: Register fingerprint/Face ID passkeys in `settings.html` and sign in passwordlessly from `student-login.html` or `teacher-login.html` with monotonic signature-counter replay defence; account recovery remains preserved via 2FA and Email OTP.
- **PWA Upgrades (`manifest.webmanifest`, `sw.js`, `client/js/core/pwa-ux.js`)**: Custom **Install App** prompt UX (`beforeinstallprompt`), **Background Sync API** (`sync-offline-attendance`) with fallback to `offline-sync.js`, **Periodic Background Sync** (`refresh-timetable`), 4 manifest `shortcuts`, external `any maskable` icons, and `share_target` routed to `/communications.html`.
- **Interactive Offline Conflict-Resolution Diff UI (`offline-sync.js`, `attendanceModeController.js`)**: Never silently overwrites server sessions; displays a side-by-side per-student status diff (`Server Status` vs `Local Offline`) and lets faculty pick **Keep Server**, **Overwrite Local**, or **Smart / Custom Merge**.
- **Mobile-First Redesign (`client/css/mobile.css`, `attendance.html`)**: Fixed thumb-friendly **Student Bottom Navigation Bar**, `>= 44px` touch targets, **Swipe-to-Mark Attendance Cards** (swipe right = Present, swipe left = Absent), **Vibration API haptic feedback**, and full `@media (prefers-reduced-motion: reduce)` support.
- **Capacitor Android APK Wrapper (`capacitor.config.json`, `client/js/core/capacitor-bridge.js`, `scripts/build-android-apk.js`)**: Package the PWA as a native Android APK with optional `@capacitor-mlkit/barcode-scanning` (native QR scanner) and `@capacitor/push-notifications`.
- **Low-Bandwidth Mode (`compressionMiddleware.js`, `pwa-ux.js`, `POST /api/v1/system/batch`)**: Server-side **Brotli (`br`) + Gzip** compression, strong **ETag (`304 Not Modified`)** caching, read-only **Request Batching** (up to 10 GET calls in 1 round-trip with RBAC preserved), skeleton loaders, and an image-free **Lite Mode** toggle (auto-enabled on `Save-Data` / `2g`).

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
│   ├── icons/                     # PWA maskable app icons (192x192, 512x512)
│   ├── locales/                   # JSON i18n catalogs (en.json, hi.json, kn.json)
│   ├── js/
│   │   ├── core/                  # api, auth, webauthn, pwa-ux, capacitor-bridge, i18n, ai-assistant, nav, modal, toast, theme, utils, login-security, offline-sync, realtime
│   │   └── pages/                 # Dedicated page scripts (dashboard, attendance, marks, model-lab, analytics-lab, communications, templates, smart-modes, timetable, insights, hod-portal, governance, parent-dashboard, etc.)
│   └── *.html                     # Portals for Admin, HoD, Faculty, Student, and Parent
├── server/
│   ├── config/                    # env.js, db.js, openapi.js (OpenAPI 3.0.3 spec)
│   ├── middleware/                # security.js, compressionMiddleware.js (Brotli+Gzip), validate.js, authMiddleware.js, idempotency.js, requestLogger.js, errorHandler.js
│   ├── services/                  # jobQueue.js (BullMQ/in-process), jobProcessors.js, cronScheduler.js, cacheService.js, reportExportEngine.js (exceljs + pdfkit + QR), webPushService.js, aiAssistantService.js, aiGuardrails.js, badgeService.js, eligibilityService.js, notificationService.js
│   ├── utils/                     # AppError, logger (pino), fraudEngine, faceEmbedding, engagementMath, marksMath, logisticRegression, commUtils, serverI18n, analyticsLabEngine, attendanceMath, predictionEngine, cryptoSecurity, geoUtils, eventBus, csvExporter, auditLogger
│   ├── models/                    # 47 Mongoose models (User, Student, Campus, Credential, ReportVerification, ScheduledReportSubscription, Announcement, MessageThread, PtmSlot, PushSubscription, NotificationPreference, NotificationTemplate, MlModelVersion, AiPolicySettings, Assessment, MarkEntry, GradeScale, SemesterResult, Badge, StudentBadge, StudentGoal, FaceEmbedding, LivenessChallenge, FraudAlert, FraudSettings, JobRun, CronSchedule, IdempotencyRecord, etc.)
│   ├── controllers/               # auth, webauthn, attendance, attendanceMode, biometric, fraud, engagement, marks, ai, comm, analyticsLab, timetable, insights, governance, leave, parent, notification, system, job, student, teacher, subject, analytics, report, audit
│   ├── routes/                    # apiV1Router.js + modular Express routers mounted under /api/v1 and /api
│   ├── scripts/seed.js            # Repeatable demo dataset + scheduled reports, announcements, PTM slots, DLT templates, archived semesters, baseline ML model, grade scale, assessments, marks, badges, cron schedules & fraud policy seeder
│   ├── app.js
│   └── server.js
├── tests/
│   ├── unit.test.js               # Pure logic, CSV & validator unit tests
│   ├── api.test.js                # Core v2 API & RBAC integration tests
│   ├── security.test.js           # CSP, CORS, NoSQLi, ReDoS, IDOR & CSV injection tests
│   ├── v3_features.test.js        # QR+GPS, RFID, Biometric, Offline Sync, Signing, Multi-level Leave, AI, Governance, 2FA & SSE tests
│   ├── foundation.test.js         # API v1 versioning, OpenAPI CSP compliance, health/readiness probes, X-Request-Id, Pino redaction & AppError tests
│   ├── async_jobs_cache.test.js   # Job queue retries/re-run, cron schedules, cache p95 & auto-invalidation, and Idempotency-Key replay tests
│   ├── anti_proxy_fraud.test.js   # 5 fraud signals unit tests, rotating HMAC QR, proximity challenge, device binding approvals & E2E 3-student proxy alert tests
│   ├── biometric_face.test.js     # Zero-raw-image guard, per-student AES-256-GCM embeddings, consent/revocation deletion, single-use expiring liveness, Kiosk 1:N + offline sync tests
│   ├── engagement_planner.test.js # What-If projection math, recovery plan holidays, streaks/freezes, 5 badge rules, opt-in anonymized leaderboard privacy & zero-PII recap tests
│   ├── marks_assessments.test.js  # Grade scale edge cases, SGPA/CGPA, marks lock (423), RBAC & peer privacy, correlation Pearson r, AI assessment trend & CSV formula safety tests
│   ├── ai_layer.test.js           # Tool-call RBAC authorization, prompt-injection & PII redaction, offline mock LLM, SHAP-like risk breakdown, Logistic Regression AUC/metrics & Model Lab tests
│   ├── communications_i18n.test.js # Announcement targeting/receipts, quiet hours, profanity filter & HoD moderation, PTM .ics output, VAPID Web Push, EN/HI/KN locale fallback & India DLT templates tests
│   ├── analytics_exports.test.js  # Aggregation fixtures (heatmaps/dashboards/holiday forecast), ExcelJS/PDFKit formula sanitization, public QR verify tamper detection, paginated drill-down, NAAC register & scheduled report jobs tests
│   └── passkey_pwa_mobile.test.js # WebAuthn Passkey registration/assertion/counter replay with mocked P-256 authenticator, offline conflict diff/merge strategies, Brotli/ETag 304, request batching & PWA/Capacitor tests
├── capacitor.config.json          # Capacitor Android APK wrapper configuration (BarcodeScanner & PushNotifications)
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

## Packaging as an Android APK (Capacitor Wrapper)

The PWA web client (`client/`) is pre-configured with [`capacitor.config.json`](capacitor.config.json) and [`client/js/core/capacitor-bridge.js`](client/js/core/capacitor-bridge.js) for native Android packaging with optional native Barcode/QR scanning and FCM Push Notifications:

```bash
# 1. Validate Capacitor configuration and PWA assets
node scripts/build-android-apk.js --check

# 2. Install Capacitor & native plugins (requires Android Studio / JDK 17+)
npm install -D @capacitor/cli
npm install @capacitor/core @capacitor/android @capacitor/push-notifications @capacitor-mlkit/barcode-scanning

# 3. Initialize Android project & sync client/ web bundle
npx cap add android
npm run build:android

# 4. Build Debug or Release APK via Gradle
cd android && ./gradlew assembleDebug
```

---

## DevOps & Production Operations

### Docker & Docker Compose
Run the full stack (Node.js 20 Alpine non-root container + MongoDB 7 with persistent volumes and container healthchecks):

```bash
# Build and start app + MongoDB (in-process queue & memory cache fallback — no Redis required)
JWT_SECRET="$(openssl rand -hex 32)" docker compose up -d --build

# Or start with Redis enabled for BullMQ + Redis caching
REDIS_URL="redis://redis:6379" JWT_SECRET="$(openssl rand -hex 32)" docker compose --profile redis up -d --build

# Inspect container status and structured JSON logs
docker compose ps
docker compose logs -f app

# Stop stack (keep database & upload volumes)
docker compose down
```

### Background Jobs, Cron Scheduler, Caching & Idempotency
- **Admin Job Console**: Open `http://localhost:5050/jobs.html` (or call `/api/v1/jobs` with Admin JWT) to monitor `JobRun` status, retries, errors, manual re-runs, and live cron schedules.
- **Zero-Config Development vs Production Redis**: Leave `REDIS_URL` unset in development to use the built-in in-process exponential-backoff queue and TTL LRU memory cache; set `REDIS_URL=redis://...` in production to automatically switch to **BullMQ + Redis** and Redis response caching.
- **Idempotency Protection**: Pass `Idempotency-Key: <unique-key>` on `POST /api/v1/attendance/mark`, `POST /api/v1/attendance/sessions`, `POST /api/v1/attendance-modes/offline-sync`, and `POST /api/v1/leaves` so network/offline retries return the original response (`X-Idempotent-Replay: true`) without duplicate writes.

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

Run all 80 automated unit, API, security, v3.0.0 ecosystem, engineering foundation, async jobs/cache/idempotency, anti-proxy fraud, on-device biometric, student engagement/planner, academic marks/correlation, AI assistant/Model Lab, communications/Web Push/i18n, analytics/exports/QR-verification, and WebAuthn/PWA/offline-conflict tests:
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

