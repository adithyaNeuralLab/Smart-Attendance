process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_async_jobs_cache_ephemeral_secret';
process.env.BACKUP_KEY = 'test_backup_key_material_async_v3';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const JobRun = require('../server/models/JobRun');
const LeaveRequest = require('../server/models/LeaveRequest');
const AttendanceSession = require('../server/models/AttendanceSession');
const BackupRecord = require('../server/models/BackupRecord');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const { REPORT_EXPORT_DIR } = require('../server/services/jobProcessors');

let mongod;
let server;
let baseUrl;
let adminToken;
let teacherToken;
let studentToken;

async function api(urlPath, { method = 'GET', token, headers = {}, body } = {}) {
  const merged = { ...headers };
  if (token) merged.Authorization = `Bearer ${token}`;
  if (body !== undefined) merged['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: merged,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_async_jobs_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  // Verify graceful fallback when Redis URL is unreachable (no Redis required)
  await jobQueue.initJobQueue({ force: true, redisUrl: 'redis://127.0.0.1:1', driver: 'auto' });
  await cacheService.initCache({ force: true, redisUrl: 'redis://127.0.0.1:1' });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, teacherLogin, studentLogin] = await Promise.all([
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  teacherToken = teacherLogin.data.token;
  studentToken = studentLogin.data.token;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Job queue falls back cleanly without Redis, retries flaky jobs, and supports admin manual re-run', async () => {
  const info = jobQueue.getDriverInfo();
  assert.equal(info.driver, 'in-process');
  assert.equal(info.redisConnected, false);

  // Flaky job: fails twice, succeeds on 3rd attempt
  let calls = 0;
  jobQueue.registerProcessor('test.flaky', async (payload) => {
    calls++;
    if (calls < 3) {
      throw new Error(`Transient error on attempt ${calls}`);
    }
    return { recovered: true, tag: payload.tag };
  });

  const flakyRun = await jobQueue.enqueueAndWait(
    'test.flaky',
    { tag: 'retry-ok' },
    { maxAttempts: 3, backoffMs: 10 }
  );
  assert.equal(flakyRun.status, 'completed');
  assert.equal(flakyRun.attempts, 3);
  assert.equal(flakyRun.result.recovered, true);
  assert.equal(flakyRun.error, '');

  // Permanently failing job -> records failure reason, then admin re-runs after handler is fixed
  let shouldFail = true;
  jobQueue.registerProcessor('test.recoverable', async () => {
    if (shouldFail) throw new Error('Simulated downstream outage');
    return { fixed: true };
  });

  const failedRun = await jobQueue.enqueueAndWait(
    'test.recoverable',
    { note: 'initial' },
    { maxAttempts: 2, backoffMs: 10 }
  );
  assert.equal(failedRun.status, 'failed');
  assert.equal(failedRun.attempts, 2);
  assert.ok(failedRun.error.includes('Simulated downstream outage'));

  // Non-admin blocked from jobs monitoring API
  const teacherBlocked = await api('/api/v1/jobs', { token: teacherToken });
  assert.equal(teacherBlocked.status, 403);

  // Admin re-runs failed job after fix
  shouldFail = false;
  const rerunRes = await api(`/api/v1/jobs/${failedRun._id}/rerun`, {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(rerunRes.status, 202);
  assert.equal(String(rerunRes.data.data.parentRunId), String(failedRun._id));

  const rerunFinished = await jobQueue.waitForJobRun(rerunRes.data.data._id, 5000);
  assert.equal(rerunFinished.status, 'completed');
  assert.equal(rerunFinished.result.fixed, true);
});

test('2. Background processors (AI risk, digests, async report export, async backup + retention) and cron schedules work', async () => {
  // Verify seeded default cron schedules and admin edit validation
  const schedRes = await api('/api/v1/jobs/schedules', { token: adminToken });
  assert.equal(schedRes.status, 200);
  const keys = schedRes.data.data.map((s) => s.key);
  assert.ok(keys.includes('nightly_risk_recalculation'));
  assert.ok(keys.includes('daily_parent_absence_digest'));
  assert.ok(keys.includes('weekly_hod_digest'));
  assert.ok(keys.includes('nightly_backup_and_cleanup'));

  const badCron = await api('/api/v1/jobs/schedules/daily_parent_absence_digest', {
    method: 'PUT',
    token: adminToken,
    body: { cronExpression: 'not-a-cron' }
  });
  assert.equal(badCron.status, 400);

  const okCron = await api('/api/v1/jobs/schedules/daily_parent_absence_digest', {
    method: 'PUT',
    token: adminToken,
    body: { cronExpression: '15 7 * * *', enabled: true }
  });
  assert.equal(okCron.status, 200);
  assert.equal(okCron.data.data.cronExpression, '15 7 * * *');

  // Trigger AI risk recalculation job via API
  const riskRes = await api('/api/v1/jobs/trigger', {
    method: 'POST',
    token: adminToken,
    body: { name: 'ai.risk.recalculate', payload: {} }
  });
  assert.equal(riskRes.status, 202);
  const riskRun = await jobQueue.waitForJobRun(riskRes.data.data._id, 8000);
  assert.equal(riskRun.status, 'completed');
  assert.ok(riskRun.result.totalEvaluated > 0);

  // Trigger weekly HoD digest via schedule manual run
  const digestTrigger = await api('/api/v1/jobs/schedules/weekly_hod_digest/run', {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(digestTrigger.status, 202);
  const digestRun = await jobQueue.waitForJobRun(digestTrigger.data.data._id, 8000);
  assert.equal(digestRun.status, 'completed');
  assert.equal(digestRun.result.period, 'weekly');

  // Async report export + download CSV
  const expRes = await api('/api/v1/reports/export/async', {
    method: 'POST',
    token: teacherToken,
    body: {}
  });
  assert.equal(expRes.status, 202);
  const expRun = await jobQueue.waitForJobRun(expRes.data.data._id, 8000);
  assert.equal(expRun.status, 'completed');
  assert.ok(expRun.result.filename.endsWith('.csv'));

  const dlRes = await api(`/api/v1/reports/export/jobs/${expRun._id}/download`, {
    token: teacherToken
  });
  assert.equal(dlRes.status, 200);
  assert.ok(dlRes.data.includes('1MS21CS001'));

  // Cleanup generated CSV artifact
  const csvPath = path.join(REPORT_EXPORT_DIR, path.basename(expRun.result.filename));
  if (fs.existsSync(csvPath)) fs.unlinkSync(csvPath);

  // Seed an expired BackupRecord and run async backup with retention cleanup
  const expiredDoc = await BackupRecord.create({
    filename: 'expired-test-backup.enc',
    encrypted: true,
    sizeBytes: 16,
    checksumSha256: 'deadbeef',
    retentionDays: 1,
    expiresAt: new Date(Date.now() - 60000)
  });

  const bakRes = await api('/api/v1/governance/backups?async=true', {
    method: 'POST',
    token: adminToken,
    body: { retentionDays: 30, runRetentionCleanup: true }
  });
  assert.equal(bakRes.status, 202);
  const bakRun = await jobQueue.waitForJobRun(bakRes.data.data._id, 8000);
  assert.equal(bakRun.status, 'completed');
  assert.ok(bakRun.result.purgedExpiredBackups >= 1);
  assert.equal(await BackupRecord.findById(expiredDoc._id), null);

  // Cleanup generated encrypted backup artifact
  const bakFile = path.resolve(__dirname, '../backups', path.basename(bakRun.result.filename));
  if (fs.existsSync(bakFile)) fs.unlinkSync(bakFile);
});

test('3. Analytics response cache speeds up repeated calls (p95 drops) and auto-invalidates on attendance mark', async () => {
  await cacheService.flushAll();
  cacheService.resetCacheStats();

  // Measure uncached misses (bypass cache via flush each time) vs cached hits
  const uncachedTimes = [];
  for (let i = 0; i < 5; i++) {
    await cacheService.flushAll();
    const t0 = performance.now();
    const res = await api('/api/v1/analytics/dashboard', { token: adminToken });
    uncachedTimes.push(performance.now() - t0);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-cache'), 'MISS');
  }

  const cachedTimes = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    const res = await api('/api/v1/analytics/dashboard', { token: adminToken });
    cachedTimes.push(performance.now() - t0);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-cache'), 'HIT');
  }

  const uncachedP95 = percentile(uncachedTimes, 95);
  const cachedP95 = percentile(cachedTimes, 95);
  assert.ok(
    cachedP95 < uncachedP95,
    `Expected cached p95 (${cachedP95.toFixed(2)}ms) to be faster than uncached p95 (${uncachedP95.toFixed(2)}ms)`
  );

  // Confirm cache invalidates automatically when attendance is marked
  const subjRes = await api('/api/v1/subjects?mySubjects=true', { token: teacherToken });
  const subj = subjRes.data.data[0];
  const rosterRes = await api(`/api/v1/subjects/${subj._id}/students`, { token: teacherToken });
  const students = rosterRes.data.data;

  const markRes = await api('/api/v1/attendance/mark', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId: subj._id,
      date: '2026-12-20',
      remarks: 'Cache invalidation trigger',
      records: students.map((s) => ({ studentId: s._id, status: 'Present' }))
    }
  });
  assert.ok(markRes.status === 200 || markRes.status === 201);

  const afterMark = await api('/api/v1/analytics/dashboard', { token: adminToken });
  assert.equal(afterMark.status, 200);
  assert.equal(
    afterMark.headers.get('x-cache'),
    'MISS',
    'Cache must be invalidated after attendance is marked'
  );

  // Subsequent request is cached again
  const afterMarkHit = await api('/api/v1/analytics/dashboard', { token: adminToken });
  assert.equal(afterMarkHit.headers.get('x-cache'), 'HIT');

  // Cleanup test session
  await api(`/api/v1/attendance/sessions/${markRes.data.data._id}`, {
    method: 'DELETE',
    token: teacherToken
  });
});

test('4. Idempotency-Key replays exact response on POST /attendance/mark and POST /leaves without duplicates', async () => {
  const subjRes = await api('/api/v1/subjects?mySubjects=true', { token: teacherToken });
  const subj = subjRes.data.data[0];
  const rosterRes = await api(`/api/v1/subjects/${subj._id}/students`, { token: teacherToken });
  const students = rosterRes.data.data;

  const markBody = {
    subjectId: subj._id,
    date: '2025-11-15',
    remarks: 'Idempotent mark test',
    records: students.map((s) => ({ studentId: s._id, status: 'Present' }))
  };

  const idemKey = 'att-mark-offline-retry-001';
  const firstMark = await api('/api/v1/attendance/mark', {
    method: 'POST',
    token: teacherToken,
    headers: { 'Idempotency-Key': idemKey },
    body: markBody
  });
  assert.equal(firstMark.status, 201);
  assert.equal(firstMark.headers.get('x-idempotent-replay'), 'false');

  // Exact retry returns identical status & payload with X-Idempotent-Replay: true
  const replayMark = await api('/api/v1/attendance/mark', {
    method: 'POST',
    token: teacherToken,
    headers: { 'Idempotency-Key': idemKey },
    body: markBody
  });
  assert.equal(replayMark.status, 201);
  assert.equal(replayMark.headers.get('x-idempotent-replay'), 'true');
  assert.equal(replayMark.data.data._id, firstMark.data.data._id);

  // Only one session exists in DB
  const sessCount = await AttendanceSession.countDocuments({
    subjectId: subj._id,
    dateString: '2025-11-15'
  });
  assert.equal(sessCount, 1);

  // Reusing same key with modified body returns 409 Conflict
  const conflictMark = await api('/api/v1/attendance/mark', {
    method: 'POST',
    token: teacherToken,
    headers: { 'Idempotency-Key': idemKey },
    body: { ...markBody, remarks: 'Tampered payload' }
  });
  assert.equal(conflictMark.status, 409);
  assert.equal(conflictMark.data.code, 'CONFLICT');

  // Leave creation idempotency replay
  const leaveKey = 'leave-offline-retry-001';
  const leaveBody = {
    startDate: '2026-12-26',
    endDate: '2026-12-26',
    leaveType: 'Medical',
    reason: 'Dental follow-up appointment (idempotency test)'
  };

  const beforeLeaves = await LeaveRequest.countDocuments({
    startDate: '2026-12-26',
    reason: leaveBody.reason
  });
  const firstLeave = await api('/api/v1/leaves', {
    method: 'POST',
    token: studentToken,
    headers: { 'Idempotency-Key': leaveKey },
    body: leaveBody
  });
  assert.equal(firstLeave.status, 201);
  assert.equal(firstLeave.headers.get('x-idempotent-replay'), 'false');

  const replayLeave = await api('/api/v1/leaves', {
    method: 'POST',
    token: studentToken,
    headers: { 'Idempotency-Key': leaveKey },
    body: leaveBody
  });
  assert.equal(replayLeave.status, 201);
  assert.equal(replayLeave.headers.get('x-idempotent-replay'), 'true');
  assert.equal(replayLeave.data.data._id, firstLeave.data.data._id);

  const afterLeaves = await LeaveRequest.countDocuments({
    startDate: '2026-12-26',
    reason: leaveBody.reason
  });
  assert.equal(
    afterLeaves - beforeLeaves,
    1,
    'Idempotent replay must never create duplicate leaves'
  );

  // Cleanup test session
  await api(`/api/v1/attendance/sessions/${firstMark.data.data._id}`, {
    method: 'DELETE',
    token: teacherToken
  });
});

test('5. Admin jobs monitoring page (/jobs.html) complies with strict CSP', async () => {
  const res = await api('/jobs.html');
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net"));
  assert.equal(
    /<script(?![^>]*\bsrc=)[^>]*>/i.test(res.data),
    false,
    'jobs.html must have no inline scripts'
  );
  assert.equal(
    /\bonclick\s*=/i.test(res.data),
    false,
    'jobs.html must have no inline onclick handlers'
  );

  const runs = await JobRun.countDocuments();
  assert.ok(runs >= 1);
});
