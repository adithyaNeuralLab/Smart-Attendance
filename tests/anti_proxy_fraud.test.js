process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_anti_proxy_fraud_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const QrAttendanceToken = require('../server/models/QrAttendanceToken');
const FraudAlert = require('../server/models/FraudAlert');
const AttendanceRecord = require('../server/models/AttendanceRecord');
const AuditLog = require('../server/models/AuditLog');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const {
  computeDeviceFingerprintHash,
  signRotatingQrPayload,
  verifyRotatingQrPayload,
  detectSharedDeviceSignal,
  detectIpTimestampClusterSignal,
  detectImpossibleTravelSignal,
  detectGpsSpoofingSignal,
  detectFacultyDistanceSignal,
  evaluateFraudSignals
} = require('../server/utils/fraudEngine');

let mongod;
let server;
let baseUrl;
let adminToken;
let hodToken;
let teacherToken;
let subjectId;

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

test.before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_anti_proxy_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, hodLogin, teacherLogin] = await Promise.all([
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'hod.cse@college.edu', password: 'hod123' }
    }),
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  hodToken = hodLogin.data.token;
  teacherToken = teacherLogin.data.token;

  const subjRes = await api('/api/v1/subjects?mySubjects=true', { token: teacherToken });
  subjectId = subjRes.data.data[0]._id;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Unit: Each fraud signal (shared device, IP cluster, impossible travel, GPS spoof, faculty distance) & threshold scoring', () => {
  // Fingerprint helper
  const fpA = computeDeviceFingerprintHash({
    userAgent: 'Mozilla/5.0 Test',
    platform: 'Android',
    clientSalt: 'salt-1'
  });
  const fpB = computeDeviceFingerprintHash({
    userAgent: 'Mozilla/5.0 Test',
    platform: 'Android',
    clientSalt: 'salt-2'
  });
  assert.equal(fpA.length, 64);
  assert.notEqual(fpA, fpB);

  // Rotating QR HMAC helper
  const futureExp = Date.now() + 20000;
  const sig = signRotatingQrPayload({
    tokenId: 'QR-1',
    nonce: 'abc123',
    expiresAtMs: futureExp,
    secret: 'sec'
  });
  assert.equal(
    verifyRotatingQrPayload({
      tokenId: 'QR-1',
      nonce: 'abc123',
      expiresAtMs: futureExp,
      sig,
      secret: 'sec'
    }).valid,
    true
  );
  assert.equal(
    verifyRotatingQrPayload({
      tokenId: 'QR-1',
      nonce: 'abc123',
      expiresAtMs: Date.now() - 1000,
      sig,
      secret: 'sec'
    }).expired,
    true
  );
  assert.equal(
    verifyRotatingQrPayload({
      tokenId: 'QR-1',
      nonce: 'abc123',
      expiresAtMs: futureExp,
      sig: 'tampered',
      secret: 'sec'
    }).tampered,
    true
  );

  // Signal 1: Shared device across multiple students
  assert.equal(
    detectSharedDeviceSignal({ deviceFingerprintHash: fpA, studentId: 's1', sessionScans: [] }),
    null
  );
  const sigShared2 = detectSharedDeviceSignal({
    deviceFingerprintHash: fpA,
    studentId: 's2',
    sessionScans: [{ studentId: 's1', deviceFingerprintHash: fpA }]
  });
  assert.equal(sigShared2.code, 'SHARED_DEVICE_MULTI_STUDENT');
  assert.equal(sigShared2.weight, 45);
  const sigShared3 = detectSharedDeviceSignal({
    deviceFingerprintHash: fpA,
    studentId: 's3',
    sessionScans: [
      { studentId: 's1', deviceFingerprintHash: fpA },
      { studentId: 's2', deviceFingerprintHash: fpA }
    ]
  });
  assert.equal(sigShared3.weight, 75);

  // Signal 2: Same IP + near-identical timestamp cluster
  const now = new Date();
  const sigIp = detectIpTimestampClusterSignal({
    ipAddress: '10.0.0.5',
    studentId: 's2',
    scannedAt: now,
    sessionScans: [
      { studentId: 's1', ipAddress: '10.0.0.5', scannedAt: new Date(now.getTime() - 2000) }
    ],
    windowSeconds: 5
  });
  assert.equal(sigIp.code, 'IP_TIMESTAMP_CLUSTER');
  assert.equal(sigIp.weight, 25);

  const sigIpOutsideWindow = detectIpTimestampClusterSignal({
    ipAddress: '10.0.0.5',
    studentId: 's2',
    scannedAt: now,
    sessionScans: [
      { studentId: 's1', ipAddress: '10.0.0.5', scannedAt: new Date(now.getTime() - 30000) }
    ],
    windowSeconds: 5
  });
  assert.equal(sigIpOutsideWindow, null);

  // Signal 3: Impossible travel (Bengaluru -> ~15km away in 30 seconds => ~1800 km/h)
  const sigTravel = detectImpossibleTravelSignal({
    previousScan: { lat: 13.0306, lng: 77.5649, scannedAt: new Date(now.getTime() - 30000) },
    currentScan: { lat: 13.1656, lng: 77.5649, scannedAt: now },
    maxTravelSpeedKmh: 120
  });
  assert.equal(sigTravel.code, 'IMPOSSIBLE_TRAVEL');
  assert.ok(sigTravel.weight >= 45);

  // Signal 4: GPS spoofing indicators (mocked flag + accuracy=0 + constant coords)
  const sigSpoof = detectGpsSpoofingSignal({
    lat: 13.0306,
    lng: 77.5649,
    gpsAccuracy: 0,
    gpsMocked: true,
    studentId: 's3',
    sessionScans: [
      { studentId: 's1', lat: 13.0306, lng: 77.5649 },
      { studentId: 's2', lat: 13.0306, lng: 77.5649 }
    ]
  });
  assert.equal(sigSpoof.code, 'GPS_SPOOFING_INDICATOR');
  assert.ok(sigSpoof.weight >= 70);

  // Signal 5: Distance from faculty live location
  const sigDist = detectFacultyDistanceSignal({
    lat: 13.034,
    lng: 77.5649,
    facultyLocation: { lat: 13.0306, lng: 77.5649 },
    maxFacultyDistanceMeters: 100
  });
  assert.equal(sigDist.code, 'EXCESSIVE_FACULTY_DISTANCE');
  assert.ok(sigDist.weight >= 25);

  // Combined evaluation + configurable threshold
  const lowThresh = evaluateFraudSignals(
    {
      studentId: 's1',
      lat: 13.034,
      lng: 77.5649,
      facultyLocation: { lat: 13.0306, lng: 77.5649 }
    },
    { alertThreshold: 20, maxFacultyDistanceMeters: 100 }
  );
  assert.equal(lowThresh.shouldFlag, true);

  const highThresh = evaluateFraudSignals(
    {
      studentId: 's1',
      lat: 13.034,
      lng: 77.5649,
      facultyLocation: { lat: 13.0306, lng: 77.5649 }
    },
    { alertThreshold: 80, maxFacultyDistanceMeters: 100 }
  );
  assert.equal(highThresh.shouldFlag, false);
});

test('2. E2E: Rotating HMAC QR rejects screenshots/expired nonces and enforces 3-digit proximity challenge', async () => {
  const stRes = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS004', password: 'student123' }
  });
  const stToken = stRes.data.token;

  const genRes = await api('/api/v1/attendance-modes/qr/generate', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: '2026-12-22',
      rotatingEnabled: true,
      rotationIntervalSeconds: 20,
      proximityChallengeEnabled: true,
      requireGeofence: true,
      lat: 13.0306,
      lng: 77.5649,
      radiusMeters: 500
    }
  });
  assert.equal(genRes.status, 201);
  const { tokenId, qrPayload: firstPayload, proximityCode } = genRes.data.data;
  assert.ok(firstPayload.startsWith('RQR1|'));
  assert.match(proximityCode, /^\d{3}$/);

  // Tampered signature rejected
  const tamperedPayload = `${firstPayload.slice(0, -4)}dead`;
  const tamperedRes = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: stToken,
    body: { qrPayload: tamperedPayload, lat: 13.0306, lng: 77.5649, proximityCode }
  });
  assert.equal(tamperedRes.status, 403);
  assert.equal(tamperedRes.data.code, 'QR_SIGNATURE_INVALID');

  // Wrong 3-digit proximity code rejected
  const wrongCodeRes = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: stToken,
    body: {
      qrPayload: firstPayload,
      lat: 13.0306,
      lng: 77.5649,
      proximityCode: proximityCode === '000' ? '999' : '000'
    }
  });
  assert.equal(wrongCodeRes.status, 403);
  assert.equal(wrongCodeRes.data.code, 'PROXIMITY_CODE_INVALID');

  // Simulate expired screenshot nonce by backdating issuedNonce expiry
  await QrAttendanceToken.updateOne(
    { tokenId },
    { $set: { 'issuedNonces.0.expiresAt': new Date(Date.now() - 5000) } }
  );
  const expiredRes = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: stToken,
    body: { qrPayload: firstPayload, lat: 13.0306, lng: 77.5649, proximityCode }
  });
  assert.equal(expiredRes.status, 410);
  assert.equal(expiredRes.data.code, 'QR_NONCE_EXPIRED');

  // Rotate to get a fresh signed nonce -> scan with valid 3-digit proximity code succeeds!
  const rotRes = await api(`/api/v1/attendance-modes/qr/${encodeURIComponent(tokenId)}/rotate`, {
    method: 'POST',
    token: teacherToken,
    body: {}
  });
  assert.equal(rotRes.status, 200);
  assert.notEqual(rotRes.data.data.qrPayload, firstPayload);

  const okScan = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: stToken,
    body: {
      qrPayload: rotRes.data.data.qrPayload,
      lat: 13.0306,
      lng: 77.5649,
      proximityCode: rotRes.data.data.proximityCode
    }
  });
  assert.equal(okScan.status, 200);
});

test('3. E2E: Device binding binds first device, blocks new device until faculty/HoD approves, and logs audits', async () => {
  // First login binds device A
  const firstLogin = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: {
      usn: '1MS21CS005',
      password: 'student123',
      deviceSalt: 'device-A-stable-salt',
      devicePlatform: 'Android'
    }
  });
  assert.equal(firstLogin.status, 200);
  const studentId = firstLogin.data.user.id;

  // Same device succeeds
  const repeatLogin = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: {
      usn: '1MS21CS005',
      password: 'student123',
      deviceSalt: 'device-A-stable-salt',
      devicePlatform: 'Android'
    }
  });
  assert.equal(repeatLogin.status, 200);

  // New device B is blocked pending faculty/HoD approval
  const newDeviceBlocked = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: {
      usn: '1MS21CS005',
      password: 'student123',
      deviceSalt: 'device-B-new-phone',
      devicePlatform: 'iOS'
    }
  });
  assert.equal(newDeviceBlocked.status, 403);
  assert.equal(newDeviceBlocked.data.requiresDeviceApproval, true);
  assert.equal(newDeviceBlocked.data.code, 'DEVICE_APPROVAL_REQUIRED');

  // HoD sees pending device request and approves it
  const queueRes = await api('/api/v1/fraud/device-requests', { token: hodToken });
  assert.equal(queueRes.status, 200);
  assert.ok(queueRes.data.data.some((s) => String(s._id) === String(studentId)));

  const approveRes = await api(`/api/v1/fraud/device-requests/${studentId}/review`, {
    method: 'PUT',
    token: hodToken,
    body: { decision: 'approve' }
  });
  assert.equal(approveRes.status, 200);

  // Now device B signs in cleanly
  const newDeviceAllowed = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: {
      usn: '1MS21CS005',
      password: 'student123',
      deviceSalt: 'device-B-new-phone',
      devicePlatform: 'iOS'
    }
  });
  assert.equal(newDeviceAllowed.status, 200);

  // Verify audit trail for bind, block, and approval
  const auditActions = (
    await AuditLog.find({ targetId: String(studentId) })
      .select('action')
      .lean()
  ).map((a) => a.action);
  assert.ok(auditActions.includes('STUDENT_DEVICE_BOUND'));
  assert.ok(auditActions.includes('STUDENT_NEW_DEVICE_BLOCKED'));
  assert.ok(auditActions.includes('STUDENT_DEVICE_APPROVED'));
});

test('4. E2E: 3 students marking from ONE device produces high-score FraudAlert, reviewable with audit & revoke', async () => {
  const [s1, s2, s3] = await Promise.all([
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS002', password: 'student123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS003', password: 'student123' }
    })
  ]);

  const genRes = await api('/api/v1/attendance-modes/qr/generate', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: '2026-12-23',
      rotatingEnabled: false,
      requireGeofence: true,
      lat: 13.0306,
      lng: 77.5649,
      radiusMeters: 500
    }
  });
  assert.equal(genRes.status, 201);
  const { tokenId } = genRes.data.data;

  // All 3 students mark attendance using the exact same device fingerprint + spoofed accuracy=0
  const sharedDevice = 'shared-proxy-phone-fingerprint-xyz';
  for (const st of [s1, s2, s3]) {
    const scanRes = await api('/api/v1/attendance-modes/qr/scan', {
      method: 'POST',
      token: st.data.token,
      headers: { 'X-Device-Fingerprint': sharedDevice },
      body: { tokenId, lat: 13.0306, lng: 77.5649, gpsAccuracy: 0 }
    });
    assert.equal(scanRes.status, 200);
  }

  // Faculty/HoD fetches open fraud alerts -> high-score alert (>= 70) with all 3 students
  const alertsRes = await api('/api/v1/fraud/alerts?status=open', { token: hodToken });
  assert.equal(alertsRes.status, 200);
  const proxyAlert = alertsRes.data.data.find((a) => a.qrTokenId === tokenId);
  assert.ok(proxyAlert, 'Expected FraudAlert for 3 students sharing one device');
  assert.ok(proxyAlert.score >= 70, `Expected high score >= 70, got ${proxyAlert.score}`);
  assert.equal(proxyAlert.students.length, 3);
  assert.ok(proxyAlert.signals.some((sig) => sig.code === 'SHARED_DEVICE_MULTI_STUDENT'));

  // Confirm proxy & revoke attendance to Absent -> verifies audit trail and DB status flip
  const reviewRes = await api(`/api/v1/fraud/alerts/${proxyAlert._id}/review`, {
    method: 'PUT',
    token: hodToken,
    body: {
      status: 'confirmed',
      markAbsent: true,
      reviewNotes: 'Verified proxy phone in classroom'
    }
  });
  assert.equal(reviewRes.status, 200);
  assert.equal(reviewRes.data.data.status, 'confirmed');
  assert.equal(reviewRes.data.revokedCount, 3);

  const revokedRecords = await AttendanceRecord.find({
    sessionId: proxyAlert.sessionId,
    studentId: { $in: [s1.data.user.id, s2.data.user.id, s3.data.user.id] }
  }).lean();
  assert.equal(revokedRecords.length, 3);
  assert.ok(revokedRecords.every((r) => r.status === 'Absent'));

  const auditActions = (
    await AuditLog.find({ targetType: 'FraudAlert', targetId: String(proxyAlert._id) })
      .select('action')
      .lean()
  ).map((a) => a.action);
  assert.ok(auditActions.includes('FRAUD_ALERT_FLAGGED'));
  assert.ok(auditActions.includes('FRAUD_ALERT_CONFIRMED'));
});

test('5. E2E: Configurable threshold in settings controls false-positive rate and fraud-review.html satisfies CSP', async () => {
  // Raise threshold to 85 -> single distance signal (25-45 pts) should NOT trigger alert
  const setHigh = await api('/api/v1/fraud/settings', {
    method: 'PUT',
    token: adminToken,
    body: { alertThreshold: 85, maxFacultyDistanceMeters: 50 }
  });
  assert.equal(setHigh.status, 200);
  assert.equal(setHigh.data.data.alertThreshold, 85);

  const stLogin = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS006', password: 'student123' }
  });

  const qrHigh = await api('/api/v1/attendance-modes/qr/generate', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: '2026-12-21',
      requireGeofence: true,
      lat: 13.0306,
      lng: 77.5649,
      radiusMeters: 500
    }
  });

  const scanHighThresh = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: stLogin.data.token,
    headers: { 'X-Device-Fingerprint': 'unique-dev-006' },
    // ~150m away from faculty (within 500m geofence, exceeds 50m faculty limit => score 25-45 < 85)
    body: { tokenId: qrHigh.data.data.tokenId, lat: 13.032, lng: 77.5649 }
  });
  assert.equal(scanHighThresh.status, 200);
  assert.equal(scanHighThresh.data.fraudFlagged, false);

  // Lower threshold to 20 -> same distance signal IS flagged
  const setLow = await api('/api/v1/fraud/settings', {
    method: 'PUT',
    token: adminToken,
    body: { alertThreshold: 20, maxFacultyDistanceMeters: 50 }
  });
  assert.equal(setLow.status, 200);

  const st7Login = await api('/api/v1/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS007', password: 'student123' }
  });
  const scanLowThresh = await api('/api/v1/attendance-modes/qr/scan', {
    method: 'POST',
    token: st7Login.data.token,
    headers: { 'X-Device-Fingerprint': 'unique-dev-007' },
    body: { tokenId: qrHigh.data.data.tokenId, lat: 13.032, lng: 77.5649 }
  });
  assert.equal(scanLowThresh.status, 200);
  assert.equal(scanLowThresh.data.fraudFlagged, true);

  // Verify FraudAlert count and CSP compliance of fraud-review.html
  const pageRes = await api('/fraud-review.html');
  assert.equal(pageRes.status, 200);
  const csp = pageRes.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net"));
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(pageRes.data), false);
  assert.equal(/\bonclick\s*=/i.test(pageRes.data), false);

  const totalAlerts = await FraudAlert.countDocuments();
  assert.ok(totalAlerts >= 2);
});
