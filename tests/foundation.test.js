process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_foundation_ephemeral_secret_only';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Writable } = require('node:stream');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const { AppError, ERROR_CODES } = require('../server/utils/AppError');
const { createLogger, sanitizeLogUrl } = require('../server/utils/logger');
const { requestIdMiddleware, createHttpLogger } = require('../server/middleware/requestLogger');
const errorHandler = require('../server/middleware/errorHandler');

let mongod;
let server;
let baseUrl;
let adminToken;
let teacherToken;
let studentToken;

async function reqJson(
  urlPath,
  { method = 'GET', token, headers = {}, body, redirect = 'follow' } = {}
) {
  const mergedHeaders = { ...headers };
  if (token) mergedHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) mergedHeaders['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: mergedHeaders,
    redirect,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_foundation_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, teacherLogin, studentLogin] = await Promise.all([
    reqJson('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    reqJson('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
    }),
    reqJson('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  teacherToken = teacherLogin.data.token;
  studentToken = studentLogin.data.token;
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Health probes: GET /healthz (liveness) and GET /readyz (Mongo + disk)', async () => {
  const liveness = await reqJson('/healthz');
  assert.equal(liveness.status, 200);
  assert.equal(liveness.data.status, 'ok');
  assert.equal(liveness.data.version, '3.0.0');
  assert.equal(typeof liveness.data.uptimeSeconds, 'number');
  assert.ok(liveness.headers.get('x-request-id'));

  const readiness = await reqJson('/readyz');
  assert.equal(readiness.status, 200);
  assert.equal(readiness.data.status, 'ready');
  assert.equal(readiness.data.checks.mongo.status, 'up');
  assert.equal(readiness.data.checks.disk.status, 'up');
});

test('Admin-only GET /api/v1/system/info enforces RBAC and returns runtime & DB status', async () => {
  const unauth = await reqJson('/api/v1/system/info');
  assert.equal(unauth.status, 401);

  const teacherRes = await reqJson('/api/v1/system/info', { token: teacherToken });
  assert.equal(teacherRes.status, 403);

  const studentRes = await reqJson('/api/v1/system/info', { token: studentToken });
  assert.equal(studentRes.status, 403);

  const adminRes = await reqJson('/api/v1/system/info', {
    token: adminToken,
    headers: { 'X-Request-Id': 'sys-info-trace-001' }
  });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.data.success, true);
  assert.equal(adminRes.data.data.version, '3.0.0');
  assert.equal(adminRes.data.data.apiVersion, 'v1');
  assert.equal(adminRes.data.data.database.status, 'up');
  assert.equal(adminRes.data.data.database.state, 'connected');
  assert.equal(typeof adminRes.data.data.uptimeSeconds, 'number');
  assert.equal(adminRes.data.data.requestId, 'sys-info-trace-001');
  assert.equal(adminRes.headers.get('x-request-id'), 'sys-info-trace-001');
});

test('API versioning: /api/v1 canonical routes have no Deprecation header, legacy /api alias sets Deprecation headers', async () => {
  const v1Health = await reqJson('/api/v1/health');
  assert.equal(v1Health.status, 200);
  assert.equal(v1Health.data.status, 'online');
  assert.equal(v1Health.headers.get('deprecation'), null);

  const legacyHealth = await reqJson('/api/health');
  assert.equal(legacyHealth.status, 200);
  assert.equal(legacyHealth.data.status, 'online');
  assert.equal(legacyHealth.headers.get('deprecation'), 'true');
  assert.ok(legacyHealth.headers.get('sunset'));
  assert.equal(legacyHealth.headers.get('link'), '</api/v1/health>; rel="successor-version"');

  // Verify v1 route parity across core domains
  const [studentsV1, leavesV1, insightsV1, governanceV1] = await Promise.all([
    reqJson('/api/v1/students', { token: adminToken }),
    reqJson('/api/v1/leaves', { token: adminToken }),
    reqJson('/api/v1/insights/ai-predictions', { token: adminToken }),
    reqJson('/api/v1/governance/campuses', { token: adminToken })
  ]);
  assert.equal(studentsV1.status, 200);
  assert.equal(leavesV1.status, 200);
  assert.equal(insightsV1.status, 200);
  assert.equal(governanceV1.status, 200);

  // Unknown /api/v1 route returns structured 404 without falling through to deprecated /api alias
  const missingV1 = await reqJson('/api/v1/does-not-exist', {
    headers: { 'X-Request-Id': 'missing-v1-req-42' }
  });
  assert.equal(missingV1.status, 404);
  assert.equal(missingV1.headers.get('deprecation'), null);
  assert.equal(missingV1.data.code, ERROR_CODES.ROUTE_NOT_FOUND.code);
  assert.equal(missingV1.data.i18nKey, ERROR_CODES.ROUTE_NOT_FOUND.i18nKey);
  assert.equal(missingV1.data.requestId, 'missing-v1-req-42');
});

test('OpenAPI 3 docs at /api/docs are CSP-compliant and document core route groups', async () => {
  const redirectRes = await reqJson('/api/docs', { redirect: 'manual' });
  assert.equal(redirectRes.status, 301);
  assert.equal(redirectRes.headers.get('location'), '/api/docs/');

  const docsHtml = await reqJson('/api/docs/');
  assert.equal(docsHtml.status, 200);
  const csp = docsHtml.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net"));
  assert.ok(
    !csp.includes("'unsafe-inline';") ||
      !csp
        .split(';')
        .find((d) => d.trim().startsWith('script-src'))
        .includes("'unsafe-inline'")
  );

  // Ensure zero inline <script> blocks and zero inline onclick= handlers
  assert.equal(
    /<script(?![^>]*\bsrc=)[^>]*>/i.test(docsHtml.data),
    false,
    'Swagger UI HTML must not contain inline <script> tags'
  );
  assert.equal(
    /\bonclick\s*=/i.test(docsHtml.data),
    false,
    'Swagger UI HTML must not contain inline onclick= handlers'
  );

  // Verify self-hosted Swagger UI JS assets are served under /api/docs/
  const [bundleJs, initJs, specRes] = await Promise.all([
    reqJson('/api/docs/swagger-ui-bundle.js'),
    reqJson('/api/docs/swagger-ui-init.js'),
    reqJson('/api/docs/openapi.json')
  ]);
  assert.equal(bundleJs.status, 200);
  assert.equal(initJs.status, 200);
  assert.equal(specRes.status, 200);

  assert.equal(specRes.data.openapi, '3.0.3');
  const paths = Object.keys(specRes.data.paths);
  assert.ok(paths.includes('/auth/login'), 'Auth routes documented');
  assert.ok(paths.includes('/attendance/sessions'), 'Attendance routes documented');
  assert.ok(paths.includes('/attendance-modes/qr/generate'), 'Attendance mode routes documented');
  assert.ok(paths.includes('/leaves'), 'Leave routes documented');
  assert.ok(paths.includes('/insights/ai-predictions'), 'Insights routes documented');
  assert.ok(paths.includes('/governance/campuses'), 'Governance routes documented');
  assert.ok(paths.includes('/system/info'), 'System info route documented');
});

test('X-Request-Id propagation generates, preserves safe IDs, and replaces unsafe IDs', async () => {
  const autoRes = await reqJson('/healthz');
  const autoId = autoRes.headers.get('x-request-id');
  assert.ok(autoId && /^[0-9a-f-]{36}$/i.test(autoId), `Expected UUID request ID, got: ${autoId}`);

  const customId = 'req-trace-abc_123.99';
  const echoedRes = await reqJson('/api/v1/health', {
    headers: { 'X-Request-Id': customId }
  });
  assert.equal(echoedRes.headers.get('x-request-id'), customId);

  const unsafeRes = await reqJson('/api/v1/health', {
    headers: { 'X-Request-Id': 'bad<script>id' }
  });
  const sanitizedId = unsafeRes.headers.get('x-request-id');
  assert.notEqual(sanitizedId, 'bad<script>id');
  assert.ok(/^[0-9a-f-]{36}$/i.test(sanitizedId));
});

test('Structured Pino JSON logs capture requestId, userId, role, latency and redact all secrets', async () => {
  const lines = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString('utf8'));
      cb();
    }
  });

  const testLogger = createLogger({ level: 'info' }, sink);
  testLogger.info(
    {
      password: 'SuperSecretPassword123!',
      token: 'jwt-secret-token-value',
      refreshToken: 'refresh-secret-value',
      otp: '987654',
      nested: { totpSecret: 'BASE32SECRET', authorization: 'Bearer super-secret-jwt' }
    },
    'auth event'
  );

  // Also test pino-http integration on an isolated mini Express app
  const miniApp = express();
  miniApp.use(requestIdMiddleware);
  miniApp.use(createHttpLogger(testLogger));
  miniApp.get('/probe', (req, res) => {
    req.user = { _id: '507f1f77bcf86cd799439011', role: 'admin' };
    res.status(200).json({ ok: true });
  });
  miniApp.get('/boom', (_req, _res, next) => {
    next(AppError.forbidden('Custom RBAC denial', 'AUTH_FORBIDDEN', 'errors.auth.forbidden'));
  });
  miniApp.use(errorHandler);

  const miniServer = http.createServer(miniApp);
  await new Promise((resolve) => miniServer.listen(0, '127.0.0.1', resolve));
  const miniUrl = `http://127.0.0.1:${miniServer.address().port}`;

  try {
    const probeRes = await fetch(`${miniUrl}/probe?token=secretQueryToken&otp=112233&ok=1`, {
      headers: {
        Authorization: 'Bearer my-super-secret-bearer-jwt',
        'X-Request-Id': 'log-corr-777'
      }
    });
    assert.equal(probeRes.status, 200);
    assert.equal(probeRes.headers.get('x-request-id'), 'log-corr-777');

    const boomRes = await fetch(`${miniUrl}/boom`, {
      headers: { 'X-Request-Id': 'err-corr-888' }
    });
    assert.equal(boomRes.status, 403);
    const boomJson = await boomRes.json();
    assert.equal(boomJson.code, 'AUTH_FORBIDDEN');
    assert.equal(boomJson.i18nKey, 'errors.auth.forbidden');
    assert.equal(boomJson.requestId, 'err-corr-888');
  } finally {
    await new Promise((resolve) => miniServer.close(resolve));
  }

  const rawOutput = lines.join('');
  assert.equal(rawOutput.includes('SuperSecretPassword123!'), false, 'Password must be redacted');
  assert.equal(rawOutput.includes('jwt-secret-token-value'), false, 'Token must be redacted');
  assert.equal(rawOutput.includes('refresh-secret-value'), false, 'Refresh token must be redacted');
  assert.equal(rawOutput.includes('987654'), false, 'OTP must be redacted');
  assert.equal(rawOutput.includes('BASE32SECRET'), false, 'TOTP secret must be redacted');
  assert.equal(
    rawOutput.includes('my-super-secret-bearer-jwt'),
    false,
    'Authorization header must be redacted'
  );
  assert.equal(rawOutput.includes('secretQueryToken'), false, 'Query token must be redacted');
  assert.equal(rawOutput.includes('112233'), false, 'Query OTP must be redacted');

  const parsedRecords = rawOutput
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

  const httpRecord = parsedRecords.find((r) => r.requestId === 'log-corr-777');
  assert.ok(httpRecord, 'HTTP log record with requestId must be emitted');
  assert.equal(httpRecord.userId, '507f1f77bcf86cd799439011');
  assert.equal(httpRecord.userRole, 'admin');
  assert.equal(typeof httpRecord.latencyMs, 'number');
  assert.ok(httpRecord.req.url.includes('ok=1'));

  assert.equal(
    sanitizeLogUrl('/api/v1/test?token=abc&otp=123&page=2'),
    '/api/v1/test?token=%5BREDACTED%5D&otp=%5BREDACTED%5D&page=2'
  );
});

test('AppError class provides centralized code, status, i18nKey, and JSON serialization', () => {
  const err = AppError.badRequest('Invalid date range', { field: 'startDate' });
  assert.ok(err instanceof Error);
  assert.ok(err instanceof AppError);
  assert.equal(err.code, 'VALIDATION_ERROR');
  assert.equal(err.status, 400);
  assert.equal(err.statusCode, 400);
  assert.equal(err.i18nKey, 'errors.validation.failed');
  assert.equal(err.isOperational, true);
  assert.deepEqual(err.toJSON(), {
    success: false,
    code: 'VALIDATION_ERROR',
    i18nKey: 'errors.validation.failed',
    message: 'Invalid date range',
    details: { field: 'startDate' }
  });
});
