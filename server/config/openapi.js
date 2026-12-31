const pkg = require('../../package.json');
const { ROUTE_MOUNTS } = require('../routes/apiV1Router');

const PUBLIC_AUTH_PATHS = new Set([
  'POST /auth/login',
  'POST /auth/teacher-login',
  'POST /auth/parent-login',
  'POST /auth/student-login',
  'POST /auth/2fa/verify',
  'POST /auth/refresh',
  'POST /auth/forgot-password',
  'POST /auth/reset-password',
  'POST /auth/setup-admin',
  'POST /auth/logout',
  'GET /notifications/stream',
  'GET /realtime/stream',
  'GET /reports/verify/{reportId}',
  'POST /webauthn/login/options',
  'POST /webauthn/login/verify'
]);

const OPERATION_OVERRIDES = {
  // Auth
  'POST /auth/login': {
    summary: 'Authenticate staff, HoD, faculty, or administrator',
    requestBody: { $ref: '#/components/requestBodies/EmailLoginBody' },
    responses: {
      200: {
        description: 'Authenticated with JWT access & refresh tokens',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } }
      },
      401: { $ref: '#/components/responses/UnauthorizedError' }
    }
  },
  'POST /auth/teacher-login': {
    summary: 'Faculty / HoD / Admin portal login',
    requestBody: { $ref: '#/components/requestBodies/EmailLoginBody' }
  },
  'POST /auth/parent-login': {
    summary: 'Parent / Guardian portal login',
    requestBody: { $ref: '#/components/requestBodies/EmailLoginBody' }
  },
  'POST /auth/student-login': {
    summary: 'Student portal login using USN and password',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['usn', 'password'],
            properties: {
              usn: { type: 'string', example: '1MS21CS001' },
              password: { type: 'string', format: 'password', example: 'student123' }
            }
          }
        }
      }
    }
  },
  'POST /auth/2fa/verify': {
    summary: 'Verify TOTP or Email OTP two-factor challenge'
  },
  'POST /auth/2fa/setup': {
    summary: 'Initialize two-factor authentication secret for current user'
  },
  'POST /auth/2fa/toggle': {
    summary: 'Enable or disable two-factor authentication'
  },
  'POST /auth/refresh': {
    summary: 'Rotate refresh token and issue a fresh JWT access token'
  },
  'POST /auth/forgot-password': {
    summary: 'Initiate password reset OTP flow'
  },
  'POST /auth/reset-password': {
    summary: 'Complete password reset using OTP token'
  },
  'POST /auth/setup-admin': {
    summary: 'One-time bootstrap of initial administrator account'
  },
  'POST /auth/logout': {
    summary: 'Revoke refresh token session and log out'
  },
  'GET /auth/me': {
    summary: 'Get authenticated user profile'
  },
  'PUT /auth/change-password': {
    summary: 'Change current account password'
  },
  'PUT /auth/profile': {
    summary: 'Update current user profile details'
  },
  'GET /auth/sessions': {
    summary: 'List active authenticated device sessions'
  },
  'DELETE /auth/sessions/{id}': {
    summary: 'Revoke an active device session by ID'
  },
  'GET /auth/student-dashboard': {
    summary: 'Get student personal attendance dashboard and eligibility advice'
  },

  // Attendance
  'GET /attendance/check': {
    summary: 'Check whether an attendance session already exists for subject/date'
  },
  'POST /attendance/mark': {
    summary: 'Mark attendance session (supports Idempotency-Key for safe offline retries)',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/AttendanceSessionInput' }
        }
      }
    }
  },
  'POST /attendance/sessions': {
    summary: 'Create an attendance session with student status records',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/AttendanceSessionInput' }
        }
      }
    }
  },
  'GET /attendance/sessions': {
    summary: 'List attendance sessions with filters'
  },
  'GET /attendance/sessions/{id}': {
    summary: 'Get attendance session details and student records by ID'
  },
  'PUT /attendance/sessions/{id}': {
    summary: 'Update attendance records for an existing session'
  },
  'DELETE /attendance/sessions/{id}': {
    summary: 'Delete an attendance session and its records'
  },

  // Attendance Modes
  'POST /attendance-modes/qr/generate': {
    summary:
      'Generate dynamic or rotating HMAC-signed QR token with optional GPS geofence & 3-digit proximity code'
  },
  'POST /attendance-modes/qr/{tokenId}/rotate': {
    summary:
      'Rotate HMAC-signed QR nonce (15-30s TTL) and optionally refresh 3-digit proximity challenge'
  },
  'POST /attendance-modes/qr/scan': {
    summary: 'Submit student QR scan with GPS coordinates for verification'
  },
  'POST /attendance-modes/rfid/tap': {
    summary: 'Record NFC/RFID smart ID card tap attendance'
  },
  'POST /attendance-modes/biometric/consent': {
    summary: 'Record or revoke explicit student biometric check-in consent'
  },
  'POST /attendance-modes/biometric/checkin': {
    summary: 'Submit consent-gated biometric check-in for verification'
  },
  'GET /attendance-modes/biometric/queue': {
    summary: 'List pending biometric check-ins awaiting faculty review'
  },
  'PUT /attendance-modes/biometric/{id}/verify': {
    summary: 'Approve or reject a pending biometric check-in'
  },
  'POST /attendance-modes/offline-sync': {
    summary: 'Sync offline queued attendance sessions with conflict detection'
  },
  'POST /attendance-modes/sessions/{id}/sign': {
    summary: 'Digitally sign or HoD-countersign an attendance register (HMAC-SHA256)'
  },
  'POST /attendance-modes/corrections': {
    summary: 'Request an attendance correction (student)'
  },
  'GET /attendance-modes/corrections': {
    summary: 'List attendance correction requests'
  },
  'PUT /attendance-modes/corrections/{id}/review': {
    summary: 'Approve or reject an attendance correction request'
  },

  // Leaves
  'POST /leaves': {
    summary: 'Apply for student leave with optional supporting attachment',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/LeaveRequestInput' }
        }
      }
    }
  },
  'GET /leaves/my': {
    summary: 'List authenticated student leave requests and leave balances'
  },
  'GET /leaves': {
    summary: 'List leave requests for faculty/HoD/admin review'
  },
  'PUT /leaves/{id}/review': {
    summary: 'Approve, escalate to HoD, or reject a leave request'
  },
  'GET /leaves/{id}/attachment': {
    summary: 'Download supporting medical/academic leave attachment'
  },

  // Insights
  'GET /insights/ai-predictions': {
    summary: 'Compute AI attendance trajectory and defaulter risk predictions'
  },
  'GET /insights/anomalies': {
    summary: 'Detect weekday absence spikes and attendance anomalies'
  },
  'GET /insights/engagement-risk': {
    summary: 'Evaluate student engagement risk scores'
  },
  'POST /insights/counselling': {
    summary: 'Record faculty counselling note and follow-up commitment'
  },
  'GET /insights/counselling/{studentId}': {
    summary: 'Get counselling history for a specific student'
  },
  'GET /insights/comparative': {
    summary: 'Comparative institutional analytics across departments/semesters/sections'
  },
  'GET /insights/hod-portal': {
    summary: 'Department-scoped HoD portal KPIs, unsigned registers, and escalations'
  },
  'GET /insights/institutional': {
    summary: 'High-level institutional attendance insights'
  },

  // Governance
  'GET /governance/campuses': {
    summary: 'List configured institutional campuses'
  },
  'POST /governance/campuses': {
    summary: 'Create a new campus (Admin only)'
  },
  'GET /governance/eligibility-rules': {
    summary: 'List attendance eligibility and condonation rules'
  },
  'POST /governance/eligibility-rules': {
    summary: 'Create or configure an eligibility rule (Admin only)'
  },
  'DELETE /governance/eligibility-rules/{id}': {
    summary: 'Delete an eligibility rule (Admin only)'
  },
  'GET /governance/roles': {
    summary: 'Inspect RBAC role and permission matrix (Admin only)'
  },
  'PUT /governance/roles': {
    summary: 'Update RBAC role permissions (Admin only)'
  },
  'POST /governance/bulk-operations': {
    summary: 'Execute bulk semester promotions, section transfers, or reassignments'
  },
  'GET /governance/archives': {
    summary: 'List archived academic year snapshots'
  },
  'POST /governance/archives': {
    summary: 'Create an academic archive snapshot (Admin only)'
  },
  'GET /governance/transcript/{studentId}': {
    summary: 'Generate consolidated student attendance transcript'
  },
  'GET /governance/report-templates': {
    summary: 'List saved custom report templates'
  },
  'POST /governance/report-templates': {
    summary: 'Save a custom report template'
  },
  'DELETE /governance/report-templates/{id}': {
    summary: 'Delete a saved custom report template'
  },
  'GET /governance/backups': {
    summary: 'List encrypted AES-256-GCM database backups (Admin only)'
  },
  'POST /governance/backups': {
    summary: 'Create an encrypted AES-256-GCM database backup (Admin only)'
  },
  'POST /governance/backups/{id}/restore': {
    summary: 'Verify and restore an encrypted backup snapshot (Admin only)'
  },
  'GET /governance/digests': {
    summary: 'Generate daily/weekly automated attendance digests'
  },

  // System
  'GET /system/info': {
    summary: 'Admin-only system version, uptime, memory, and database diagnostics',
    responses: {
      200: {
        description: 'System runtime and database diagnostics',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/SystemInfoResponse' } }
        }
      },
      401: { $ref: '#/components/responses/UnauthorizedError' },
      403: { $ref: '#/components/responses/ForbiddenError' }
    }
  },

  // Jobs, Cron Scheduler & Cache Monitoring
  'GET /jobs': {
    summary: 'List background job runs, queue driver status, and cache statistics (Admin only)'
  },
  'GET /jobs/{id}': {
    summary: 'Inspect a single background JobRun record (Admin only)'
  },
  'POST /jobs/trigger': {
    summary: 'Manually enqueue a background job (Admin only)'
  },
  'POST /jobs/{id}/rerun': {
    summary: 'Re-run an existing or failed JobRun (Admin only)'
  },
  'GET /jobs/schedules': {
    summary: 'List admin-configurable node-cron schedules (Admin only)'
  },
  'PUT /jobs/schedules/{key}': {
    summary: 'Update cron expression, timezone, or enabled state for a schedule (Admin only)'
  },
  'POST /jobs/schedules/{key}/run': {
    summary: 'Immediately trigger a configured cron schedule (Admin only)'
  },
  'GET /jobs/cache/stats': {
    summary: 'Inspect analytics response cache hit/miss telemetry (Admin only)'
  },
  'POST /jobs/cache/flush': {
    summary: 'Flush all cached analytics responses (Admin only)'
  },
  'POST /reports/export/async': {
    summary: 'Enqueue background CSV report export job'
  },
  'GET /reports/export/jobs/{jobRunId}/download': {
    summary: 'Download completed background CSV report export'
  },

  // Anti-Proxy & Fraud Review
  'GET /fraud/alerts': {
    summary:
      'List proxy attendance fraud alerts with scores, signals, and evidence (Faculty/HoD/Admin)'
  },
  'GET /fraud/alerts/{id}': {
    summary: 'Get detailed fraud alert evidence by ID'
  },
  'PUT /fraud/alerts/{id}/review': {
    summary:
      'One-click confirm proxy (optionally revoke Present to Absent) or dismiss false positive'
  },
  'GET /fraud/settings': {
    summary: 'Get campus anti-proxy detection thresholds and false-positive tuning settings'
  },
  'PUT /fraud/settings': {
    summary: 'Update configurable fraud alert threshold and anti-proxy policy (HoD/Admin)'
  },
  'GET /fraud/device-requests': {
    summary: 'List student new-device binding approval requests (Faculty/HoD/Admin)'
  },
  'PUT /fraud/device-requests/{studentId}/review': {
    summary: 'Approve or reject a student new-device binding request'
  },

  // On-Device Face Biometrics, Liveness & Privacy
  'GET /biometric/privacy': {
    summary:
      'Student Privacy Dashboard: consent status, encrypted embedding metadata (0 raw images), and check-in history'
  },
  'POST /biometric/consent': {
    summary:
      'Grant or revoke biometric consent (revocation deletes encrypted embedding immediately) and manage accessibility exemption'
  },
  'POST /biometric/enroll': {
    summary:
      'Enroll 3-5 browser-computed 128-D face embeddings (stored AES-256-GCM encrypted with per-student salt; rejects raw images)'
  },
  'DELETE /biometric/enrollment': {
    summary: 'Immediately delete stored encrypted face embedding'
  },
  'POST /biometric/liveness/challenge': {
    summary: 'Issue single-use expiring liveness challenge (blink, turn_left, turn_right, smile)'
  },
  'POST /biometric/checkin': {
    summary:
      'On-device face embedding check-in with liveness verification and auto-verify vs faculty queue routing'
  },
  'POST /biometric/kiosk/checkin': {
    summary:
      'Classroom Tablet Face Kiosk check-in (1:1 or 1:N enrolled section matching, zero raw images)'
  },
  'POST /biometric/kiosk/offline-sync': {
    summary: 'Sync offline-queued Face Kiosk embeddings upon reconnect'
  },
  'GET /biometric/config': {
    summary: 'Read per-campus face matching thresholds, lighting minimum, and retry limits'
  },
  'PUT /biometric/config': {
    summary: 'Update per-campus face matching thresholds and safeguards (HoD/Admin)'
  },

  // Student Engagement, Streaks, Badges, Planner & Recovery
  'GET /engagement/me': {
    summary:
      'Get student streaks (with approved-leave freezes), badges, personal goals, and weekly recap'
  },
  'PUT /engagement/preferences': {
    summary:
      'Update opt-in leaderboard visibility, anonymized alias, and weekly recap notification preferences'
  },
  'GET /engagement/leaderboard': {
    summary:
      'Opt-in section leaderboard with anonymized alias support and zero low-performer shaming'
  },
  'POST /engagement/what-if': {
    summary:
      'Simulate planned absences and approved leaves to project percentages, recovery classes, and safe bunks'
  },
  'GET /engagement/goals': {
    summary: 'List personal per-subject attendance target goals and progress'
  },
  'PUT /engagement/goals/{subjectId}': {
    summary: 'Set or update personal target percentage per subject with off-track reminders'
  },
  'GET /engagement/recovery-plan': {
    summary:
      'Generate recovery plan merging timetable, remaining working days, and holiday calendar'
  },
  'GET /engagement/weekly-recap': {
    summary:
      'Get zero-PII weekly personal recap metrics (with optional in-app notification dispatch)'
  },

  // Marks, Assessments, Grade Scales, Correlation & CO/PO (NBA/NAAC)
  'GET /marks/assessments': {
    summary:
      'List campus-scoped assessments (IA1, IA2, Assignment, Lab, Quiz) with lock & CO/PO metadata'
  },
  'POST /marks/assessments': {
    summary: 'Create a new assessment with optional NBA/NAAC CO/PO mapping (Faculty/HoD/Admin)'
  },
  'GET /marks/assessments/{id}/grid': {
    summary: 'Fetch keyboard-navigable marks entry grid for an assessment with section roster'
  },
  'PUT /marks/assessments/{id}/entries': {
    summary:
      'Bulk save or paste marks from Excel/CSV with <= maxMarks validation (blocked if HoD-locked)'
  },
  'POST /marks/assessments/{id}/lock': {
    summary: 'HoD/Admin approval lock for an assessment; freezes marks and updates SemesterResults'
  },
  'POST /marks/assessments/{id}/unlock': {
    summary: 'Admin-only emergency unlock of a previously locked assessment'
  },
  'GET /marks/grade-scale': {
    summary: 'Get campus-configurable CBCS grade scale bands and pass threshold'
  },
  'PUT /marks/grade-scale': {
    summary: 'Update campus grade scale bands and pass percentage (HoD/Admin)'
  },
  'GET /marks/student/me': {
    summary:
      'Get authenticated student marks per subject, class average, anonymized rank band (zero peer PII), and SGPA/CGPA'
  },
  'POST /marks/student/cgpa-simulate': {
    summary: 'Interactive SGPA and cumulative CGPA calculator with prior semester credits'
  },
  'GET /marks/correlation': {
    summary:
      'Attendance vs. marks scatter dataset, subject-wise Pearson r correlation coefficients, and HoD attendance-impact insight'
  },
  'GET /marks/co-po': {
    summary: 'Generate NBA/NAAC Course-Outcome (CO) and Program-Outcome (PO) attainment report'
  },
  'GET /marks/export/csv': {
    summary: 'Export formula-injection-safe CSV for assessment marks or NBA/NAAC CO/PO attainment'
  },

  // AI Assistant, Narrative Summaries & Logistic Regression Model Lab
  'GET /ai/assistant/tools': {
    summary: 'List role-allow-listed AI tools, quick prompts, and active LLM provider metadata'
  },
  'POST /ai/assistant/chat': {
    summary:
      'Natural-language tool-calling AI assistant with strict RBAC/campus scoping, prompt-injection defence, rate limiting, and audit logging'
  },
  'GET /ai/summaries/hod-weekly': {
    summary: 'Generate structured Weekly HoD Narrative Brief for department oversight (HoD/Admin)'
  },
  'POST /ai/summaries/counselling-draft': {
    summary:
      'Generate an editable per-student AI counselling suggestion draft with untrusted-text sanitization (Faculty/HoD/Admin)'
  },
  'GET /ai/model-lab/models': {
    summary:
      'List trained Logistic Regression model versions, metrics, and rule-based comparison (Admin)'
  },
  'POST /ai/model-lab/train': {
    summary:
      'Train a new Logistic Regression defaulter classifier on archived semesters and compare Precision/Recall/F1/AUC against the rule-based engine (Admin)'
  },
  'POST /ai/model-lab/models/{id}/activate': {
    summary:
      'Activate a trained Logistic Regression model version for live prediction scoring (Admin)'
  },
  'GET /ai/policy': {
    summary: 'Get campus AI governance settings including external-LLM PII redaction policy (Admin)'
  },
  'PUT /ai/policy': {
    summary: 'Update campus AI governance settings (allowExternalPii, assistantEnabled) (Admin)'
  },

  // Communications Hub, PTM Scheduler, Web Push (VAPID), Preferences & DLT Templates
  'GET /comm/announcements': {
    summary:
      'List targeted, non-expired announcements with read receipts and acknowledgement status'
  },
  'POST /comm/announcements': {
    summary:
      'Post targeted announcement (dept/semester/section/subject) with safe attachment, pin, expiry & acknowledgement flag'
  },
  'POST /comm/announcements/{id}/read': {
    summary: 'Record read receipt for an announcement'
  },
  'POST /comm/announcements/{id}/acknowledge': {
    summary: 'Record explicit user acknowledgement for an announcement'
  },
  'GET /comm/threads': {
    summary: 'List two-way student/parent <-> faculty message threads with office-hours status'
  },
  'POST /comm/threads': {
    summary: 'Start a rate-limited, profanity-filtered two-way messaging thread'
  },
  'POST /comm/threads/{id}/messages': {
    summary: 'Post a profanity-filtered reply inside a message thread'
  },
  'POST /comm/threads/{id}/moderate': {
    summary: 'HoD/Admin moderation action (redact message, close, or reopen thread)'
  },
  'GET /comm/ptm/slots': {
    summary: 'List Parent-Teacher Meeting (PTM) available and booked slots'
  },
  'POST /comm/ptm/slots': {
    summary: 'Publish a new faculty Parent-Teacher Meeting slot'
  },
  'POST /comm/ptm/slots/{id}/book': {
    summary: 'Book a PTM slot for a linked ward and send localized confirmations'
  },
  'GET /comm/ptm/slots/{id}/ics': {
    summary: 'Download RFC 5545 .ics calendar invite for a PTM slot'
  },
  'POST /comm/ptm/slots/{id}/remind': {
    summary: 'Dispatch localized PTM reminder notification'
  },
  'GET /comm/push/vapid-public-key': {
    summary: 'Retrieve active VAPID P-256 public key for PWA PushManager subscription'
  },
  'POST /comm/push/subscribe': {
    summary: 'Register a browser/device Web Push subscription'
  },
  'GET /comm/preferences': {
    summary: 'Get user notification preferences (channels, events, quiet hours, digest, language)'
  },
  'PUT /comm/preferences': {
    summary:
      'Update user notification preferences (channels, events, quiet hours, digest, language)'
  },
  'GET /comm/templates': {
    summary: 'List localized Email/SMS/WhatsApp notification templates with India DLT IDs (Admin)'
  },
  'POST /comm/templates': {
    summary: 'Create or update localized Email/SMS/WhatsApp template with DLT ID validation (Admin)'
  },
  'POST /comm/templates/preview': {
    summary:
      'Preview localized notification template with variable substitution and EN fallback (Admin)'
  },

  // Analytics Lab, Branded XLSX/PDF Exports, QR Verification & NAAC/NBA Register
  'GET /analytics-lab/overview': {
    summary:
      'Attendance calendar heatmap, weekday x period matrix, cohort trends, 5 operational dashboards & next-week class-size forecast'
  },
  'GET /analytics-lab/drilldown': {
    summary:
      'Server-side paginated student drill-down list filtered by chart bar click (RBAC & campus scoped)'
  },
  'GET /analytics-lab/student-profile/{studentId}': {
    summary:
      'RBAC & campus-scoped student drill-down profile with personal calendar heatmap and risk breakdown'
  },
  'GET /analytics-lab/naac-register': {
    summary:
      'Print-ready NAAC/NBA attendance register matrix with course metadata and signature blocks'
  },
  'GET /analytics-lab/scheduled-reports': {
    summary: 'List saved ReportTemplate scheduled PDF/XLSX email subscriptions'
  },
  'POST /analytics-lab/scheduled-reports': {
    summary:
      'Subscribe a saved ReportTemplate to daily/weekly/monthly email delivery with PDF or XLSX attachment'
  },
  'POST /analytics-lab/scheduled-reports/{id}/run-now': {
    summary: 'Dispatch a scheduled PDF/XLSX report job immediately'
  },
  'GET /reports/export/xlsx': {
    summary:
      'Export campus-branded, formula-safe XLSX workbook (ExcelJS) with cryptographic verification sheet'
  },
  'GET /reports/export/pdf': {
    summary:
      'Export campus-branded PDF (PDFKit) with headers/footers, page numbers & embedded QR verification stamp'
  },
  'GET /reports/verify/{reportId}': {
    summary:
      'Public cryptographic authenticity & tamper-detection endpoint linked from report QR verification stamps'
  },

  // WebAuthn / Passkey Login & Low-Bandwidth Request Batching
  'POST /webauthn/register/options': {
    summary: 'Generate WebAuthn Passkey registration options for current user (fingerprint/face)'
  },
  'POST /webauthn/register/verify': {
    summary: 'Verify WebAuthn registration attestation and store Passkey Credential'
  },
  'GET /webauthn/credentials': {
    summary: 'List registered Passkey credentials for current user'
  },
  'DELETE /webauthn/credentials/{id}': {
    summary: 'Revoke a registered Passkey credential (recovery preserved via 2FA/Email OTP)'
  },
  'POST /webauthn/login/options': {
    summary: 'Generate WebAuthn Passkey authentication assertion challenge (public)'
  },
  'POST /webauthn/login/verify': {
    summary: 'Verify WebAuthn Passkey assertion signature, increment counter, and issue JWT session'
  },
  'POST /system/batch': {
    summary:
      'Low-bandwidth read-only request batching (up to 10 GET /api/v1/* calls in one round-trip)'
  }
};

const toOpenApiPath = (expressPath) => expressPath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

const extractPathParams = (openApiPath) => {
  const matches = openApiPath.match(/\{([^}]+)\}/g) || [];
  return matches.map((m) => {
    const name = m.slice(1, -1);
    return {
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
      description: `Resource identifier (${name})`
    };
  });
};

const humanizeOperationSummary = (method, fullPath, tag) => `${method} ${fullPath} (${tag})`;

const discoverMountedPaths = () => {
  const paths = {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'API health check (backwards-compatible online status)',
        security: [],
        responses: {
          200: {
            description: 'Service online status',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiHealthResponse' }
              }
            }
          }
        }
      }
    }
  };

  for (const mount of ROUTE_MOUNTS) {
    if (mount.prefix === '/realtime') continue; // alias of /notifications
    const stack = (mount.router && mount.router.stack) || [];

    for (const layer of stack) {
      if (!layer.route || !layer.route.path) continue;
      const routePath = layer.route.path === '/' ? '' : layer.route.path;
      const fullPath = toOpenApiPath(`${mount.prefix}${routePath}`);
      const methods = Object.keys(layer.route.methods || {}).filter(
        (m) => layer.route.methods[m] && m !== '_all'
      );

      if (!paths[fullPath]) {
        paths[fullPath] = {};
      }

      for (const method of methods) {
        const upper = method.toUpperCase();
        const key = `${upper} ${fullPath}`;
        const override = OPERATION_OVERRIDES[key] || {};
        const params = extractPathParams(fullPath);
        const isPublic = PUBLIC_AUTH_PATHS.has(key);

        paths[fullPath][method] = {
          tags: [mount.tag],
          summary: override.summary || humanizeOperationSummary(upper, fullPath, mount.tag),
          ...(params.length > 0 ? { parameters: params } : {}),
          ...(isPublic ? { security: [] } : { security: [{ bearerAuth: [] }] }),
          ...(override.requestBody ? { requestBody: override.requestBody } : {}),
          responses: override.responses || {
            200: {
              description: 'Successful operation',
              headers: {
                'X-Request-Id': {
                  description: 'Correlation request ID echoed from request or generated by server',
                  schema: { type: 'string' }
                }
              }
            },
            400: { $ref: '#/components/responses/BadRequestError' },
            ...(isPublic ? {} : { 401: { $ref: '#/components/responses/UnauthorizedError' } }),
            ...(isPublic ? {} : { 403: { $ref: '#/components/responses/ForbiddenError' } })
          }
        };
      }
    }
  }

  return paths;
};

const buildOpenApiSpec = () => ({
  openapi: '3.0.3',
  info: {
    title: 'Smart Academic Attendance & Student Monitoring Ecosystem API',
    version: pkg.version,
    description:
      'REST API for Smart Academic Attendance & Student Monitoring Ecosystem. Canonical versioned base path is `/api/v1`; legacy `/api` remains supported as a deprecated alias with `Deprecation` and `Sunset` response headers. Operational probes are served at root `/healthz` (liveness) and `/readyz` (readiness).',
    license: {
      name: 'MIT'
    }
  },
  servers: [
    { url: '/api/v1', description: 'API v1 (canonical)' },
    { url: '/api', description: 'Legacy API alias (deprecated)' }
  ],
  tags: [
    { name: 'System', description: 'Health, readiness, and system runtime diagnostics' },
    { name: 'Auth', description: 'JWT authentication, 2FA, refresh token rotation, and sessions' },
    { name: 'Attendance', description: 'Attendance sessions and register management' },
    {
      name: 'Attendance Modes',
      description: 'QR+GPS, RFID, biometric, offline sync, signing, and corrections'
    },
    {
      name: 'Leaves',
      description: 'Student leave applications, attachments, and multi-level escalation'
    },
    {
      name: 'Insights',
      description: 'AI predictions, anomalies, counselling, comparative analytics, and HoD portal'
    },
    {
      name: 'Governance',
      description: 'Multi-campus, eligibility rules, RBAC roles, archives, transcripts, and backups'
    },
    { name: 'Students', description: 'Student directory and bulk CSV import' },
    { name: 'Teachers', description: 'Faculty directory management' },
    { name: 'Subjects', description: 'Course and student roster management' },
    {
      name: 'Timetable',
      description: 'Weekly schedules, calendar events, and proxy substitutions'
    },
    { name: 'Analytics', description: 'Dashboard metrics and low-attendance alerts' },
    { name: 'Reports', description: 'Summary reports and formula-safe CSV exports' },
    { name: 'Parent', description: 'Parent / Guardian ward portal' },
    {
      name: 'Notifications',
      description: 'SSE live stream tickets, announcements, and in-app alerts'
    },
    { name: 'Audit', description: 'Immutable institutional audit log stream' },
    {
      name: 'Jobs',
      description: 'Background job queue (BullMQ/in-process), cron schedules, and cache telemetry'
    },
    {
      name: 'Anti-Proxy & Fraud',
      description:
        'Rotating QR nonces, device binding approvals, fraud scoring engine, and review queue'
    },
    {
      name: 'On-Device Biometrics',
      description:
        'Consent-gated browser-side face matching, AES-256-GCM embeddings, liveness challenges, Kiosk mode, and Student Privacy Dashboard'
    },
    {
      name: 'Student Engagement',
      description:
        'Streaks with leave freezes, rule-based badges, opt-in anonymized leaderboards, What-If Planner, personal goals, recovery plans, and weekly recap'
    },
    {
      name: 'Marks & Assessments',
      description:
        'Faculty marks-entry grid, bulk Excel/CSV paste, HoD approval lock, campus grade scales, anonymized student rank bands, SGPA/CGPA calculator, attendance-vs-marks correlation analytics, and NBA/NAAC CO/PO mapping'
    },
    {
      name: 'AI Assistant & Model Lab',
      description:
        'Pluggable tool-calling natural-language assistant with prompt-injection defence, SHAP-like explainable risk factors, pure-JS Logistic Regression Model Lab, and auto-generated HoD/counselling narrative summaries'
    },
    {
      name: 'Communications, Push & i18n',
      description:
        'Targeted announcements with receipts/acknowledgements, moderated two-way messaging, PTM scheduler with .ics export, real VAPID Web Push, notification preferences with quiet hours, EN/HI/KN i18n, and India DLT template manager'
    },
    {
      name: 'Analytics Lab & NAAC Register',
      description:
        'Calendar & weekday-x-period heatmaps, 5 operational dashboards, next-week class-size forecast, server-side paginated drill-down, scheduled PDF/XLSX reports, branded QR-verified exports, and print-ready NAAC/NBA attendance register'
    },
    {
      name: 'WebAuthn & Passkeys',
      description:
        'FIDO2/WebAuthn passkey registration and passwordless fingerprint/face login with monotonic counter replay protection'
    }
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Bearer JWT access token obtained from `/auth/login` or `/auth/student-login`.'
      }
    },
    requestBodies: {
      EmailLoginBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['email', 'password'],
              properties: {
                email: { type: 'string', format: 'email', example: 'admin@college.edu' },
                password: { type: 'string', format: 'password', example: 'admin123' }
              }
            }
          }
        }
      }
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          i18nKey: { type: 'string', example: 'errors.validation.failed' },
          message: { type: 'string', example: 'Request validation failed.' },
          requestId: {
            type: 'string',
            nullable: true,
            example: 'req-123e4567-e89b-12d3-a456-426614174000'
          }
        }
      },
      ApiHealthResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'online' },
          appName: { type: 'string', example: 'Smart Attendance Monitoring and Analytics System' },
          version: { type: 'string', example: '3.0.0' },
          timestamp: { type: 'string', format: 'date-time' }
        }
      },
      SystemInfoResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            type: 'object',
            properties: {
              service: { type: 'string', example: 'smart-attendance-system' },
              version: { type: 'string', example: '3.0.0' },
              apiVersion: { type: 'string', example: 'v1' },
              nodeVersion: { type: 'string', example: 'v22.0.0' },
              environment: { type: 'string', example: 'production' },
              uptimeSeconds: { type: 'number', example: 120.45 },
              startedAt: { type: 'string', format: 'date-time' },
              database: {
                type: 'object',
                properties: {
                  status: { type: 'string', example: 'up' },
                  state: { type: 'string', example: 'connected' },
                  readyState: { type: 'integer', example: 1 },
                  latencyMs: { type: 'number', nullable: true, example: 2 }
                }
              },
              requestId: { type: 'string', nullable: true }
            }
          }
        }
      },
      AuthResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          token: { type: 'string' },
          refreshToken: { type: 'string' },
          user: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              email: { type: 'string' },
              role: {
                type: 'string',
                enum: ['admin', 'hod', 'coordinator', 'teacher', 'staff', 'student', 'parent']
              }
            }
          }
        }
      },
      AttendanceSessionInput: {
        type: 'object',
        required: ['subjectId', 'date', 'records'],
        properties: {
          subjectId: { type: 'string' },
          date: { type: 'string', example: '2026-12-22' },
          remarks: { type: 'string' },
          records: {
            type: 'array',
            items: {
              type: 'object',
              required: ['studentId', 'status'],
              properties: {
                studentId: { type: 'string' },
                status: { type: 'string', enum: ['Present', 'Absent', 'Leave'] }
              }
            }
          }
        }
      },
      LeaveRequestInput: {
        type: 'object',
        required: ['startDate', 'endDate', 'leaveType', 'reason'],
        properties: {
          startDate: { type: 'string', example: '2026-12-23' },
          endDate: { type: 'string', example: '2026-12-24' },
          leaveType: { type: 'string', enum: ['Medical', 'Academic', 'Duty', 'Personal'] },
          reason: { type: 'string' }
        }
      }
    },
    responses: {
      BadRequestError: {
        description: 'Invalid request payload or parameters',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
      },
      UnauthorizedError: {
        description: 'Missing or invalid Bearer JWT token',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
      },
      ForbiddenError: {
        description: 'Insufficient RBAC permissions',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
      }
    }
  },
  paths: discoverMountedPaths()
});

module.exports = {
  buildOpenApiSpec
};
