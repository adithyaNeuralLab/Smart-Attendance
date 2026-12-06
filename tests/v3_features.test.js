process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_v3_ephemeral_secret_for_integration_testing';
process.env.BACKUP_KEY = 'test_backup_key_material_v3';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const Student = require('../server/models/Student');
const User = require('../server/models/User');
const AttendanceRecord = require('../server/models/AttendanceRecord');
const { computeTotp, sha256Hex } = require('../server/utils/cryptoSecurity');

let mongod;
let server;
let baseUrl;
let adminToken;
let teacherToken;
let otherTeacherToken;
let hodToken;
let studentToken;
let student2Token;
let parentToken;
let studentId;
let subjectId;
let otherTeacherId;

async function api(urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { dbName: 'smart_attendance_v3_test' } });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Health v3.0.0 & logins across Admin, HoD, Faculty, Students, and Parent portals', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.version, '3.0.0');

  const adminRes = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@college.edu', password: 'admin123' }
  });
  assert.equal(adminRes.status, 200);
  adminToken = adminRes.data.token;

  const hodRes = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'hod.cse@college.edu', password: 'hod123' }
  });
  assert.equal(hodRes.status, 200);
  assert.equal(hodRes.data.user.role, 'hod');
  hodToken = hodRes.data.token;

  const t1Res = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
  });
  assert.equal(t1Res.status, 200);
  teacherToken = t1Res.data.token;

  const t2Res = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'prof.suresh@college.edu', password: 'teacher123' }
  });
  assert.equal(t2Res.status, 200);
  otherTeacherToken = t2Res.data.token;

  const teachersList = await api('/api/teachers', { token: adminToken });
  otherTeacherId = teachersList.data.data.find((t) => t.email === 'prof.suresh@college.edu')._id;
  assert.ok(otherTeacherId);

  const st1Res = await api('/api/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS001', password: 'student123' }
  });
  assert.equal(st1Res.status, 200);
  studentToken = st1Res.data.token;
  studentId = st1Res.data.user.id;

  const st2Res = await api('/api/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS002', password: 'student123' }
  });
  assert.equal(st2Res.status, 200);
  student2Token = st2Res.data.token;

  const parentRes = await api('/api/auth/parent-login', {
    method: 'POST',
    body: { email: 'parent.aarav@college.edu', password: 'parent123' }
  });
  assert.equal(parentRes.status, 200);
  assert.equal(parentRes.data.user.role, 'parent');
  parentToken = parentRes.data.token;

  const subjRes = await api('/api/subjects', { token: teacherToken });
  assert.equal(subjRes.status, 200);
  subjectId = subjRes.data.data.find(
    (s) => s.department === 'Computer Science & Engineering' && s.semester === 5 && s.section === 'A'
  )._id;
  assert.ok(subjectId);
});

test('2. Dynamic QR + GPS Geofence verification & duplicate-scan prevention', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const qrRes = await api('/api/attendance-modes/qr/generate', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: today,
      expiresInMinutes: 10,
      requireGeofence: true,
      lat: 13.0306,
      lng: 77.5649,
      radiusMeters: 300
    }
  });
  assert.equal(qrRes.status, 201);
  assert.ok(qrRes.data.data.qrDataUrl.startsWith('data:image/png;base64,'));
  const qrTokenId = qrRes.data.data.tokenId;

  // Outside geofence (~15km away) -> blocked with 403
  const outsideRes = await api('/api/attendance-modes/qr/scan', {
    method: 'POST',
    token: studentToken,
    body: { tokenId: qrTokenId, lat: 13.15, lng: 77.65 }
  });
  assert.equal(outsideRes.status, 403);

  // Inside geofence -> marked Present
  const insideRes = await api('/api/attendance-modes/qr/scan', {
    method: 'POST',
    token: studentToken,
    body: { tokenId: qrTokenId, lat: 13.0308, lng: 77.5651 }
  });
  assert.equal(insideRes.status, 200);

  // Duplicate scan -> blocked with 409
  const dupRes = await api('/api/attendance-modes/qr/scan', {
    method: 'POST',
    token: studentToken,
    body: { tokenId: qrTokenId, lat: 13.0308, lng: 77.5651 }
  });
  assert.equal(dupRes.status, 409);
});

test('3. NFC/RFID Smart ID tap & consent-gated Biometric check-in + faculty verification', async () => {
  const today = new Date().toISOString().slice(0, 10);

  // RFID tap for seeded 1MS21CS002 (RFID-1MS21CS002)
  const rfidRes = await api('/api/attendance-modes/rfid/tap', {
    method: 'POST',
    token: teacherToken,
    body: { subjectId, date: today, rfidUid: 'RFID-1MS21CS002' }
  });
  assert.equal(rfidRes.status, 200);
  assert.equal(rfidRes.data.student.usn, '1MS21CS002');

  // Biometric check-in blocked before consent
  const noConsent = await api('/api/attendance-modes/biometric/checkin', {
    method: 'POST',
    token: student2Token,
    body: { subjectId, date: today, mode: 'Face', confidenceScore: 97 }
  });
  assert.equal(noConsent.status, 403);

  // Grant consent -> check-in -> verify by faculty
  const consentRes = await api('/api/attendance-modes/biometric/consent', {
    method: 'POST',
    token: student2Token,
    body: { consented: true, method: 'Face' }
  });
  assert.equal(consentRes.status, 200);

  const bioSubmit = await api('/api/attendance-modes/biometric/checkin', {
    method: 'POST',
    token: student2Token,
    body: { subjectId, date: today, mode: 'Face', confidenceScore: 98 }
  });
  assert.equal(bioSubmit.status, 201);

  const bioVerify = await api(`/api/attendance-modes/biometric/${bioSubmit.data.data._id}/verify`, {
    method: 'PUT',
    token: teacherToken,
    body: { status: 'Verified' }
  });
  assert.equal(bioVerify.status, 200);
});

test('4. Offline Attendance Sync with conflict detection & Digital Register Signing', async () => {
  const offDate = '2026-10-05';
  const syncId = `sync-${Date.now()}`;

  const firstSync = await api('/api/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessions: [
        {
          clientSyncId: syncId,
          subjectId,
          date: offDate,
          remarks: 'Offline classroom sync',
          records: [{ studentId, status: 'Absent', remarks: 'Not in seat' }]
        }
      ]
    }
  });
  assert.equal(firstSync.status, 200);
  assert.equal(firstSync.data.synced.length, 1);
  const syncedSessionId = firstSync.data.synced[0].sessionId;

  // Replay same clientSyncId -> idempotent re-sync succeeds cleanly
  const dupSync = await api('/api/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessions: [{ clientSyncId: syncId, subjectId, date: offDate, records: [{ studentId, status: 'Absent' }] }]
    }
  });
  assert.equal(dupSync.status, 200);
  assert.equal(dupSync.data.synced.length, 1);

  // New clientSyncId on same subject+date -> conflict flagged
  const conflictSync = await api('/api/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessions: [{ clientSyncId: `${syncId}-2`, subjectId, date: offDate, records: [{ studentId, status: 'Present' }] }]
    }
  });
  assert.equal(conflictSync.status, 200);
  assert.equal(conflictSync.data.conflicts.length, 1);

  // Digital register signing by Faculty + countersign by HoD
  const facSign = await api(`/api/attendance-modes/sessions/${syncedSessionId}/sign`, {
    method: 'POST',
    token: teacherToken,
    body: {}
  });
  assert.equal(facSign.status, 200);

  const hodSign = await api(`/api/attendance-modes/sessions/${syncedSessionId}/sign`, {
    method: 'POST',
    token: hodToken,
    body: {}
  });
  assert.equal(hodSign.status, 200);
  assert.ok(hodSign.data.data.signedByHod.signatureHash);

  // Student submits attendance correction for the Absent record on offDate -> Faculty approves
  const absRecord = await AttendanceRecord.findOne({ studentId, dateString: offDate, status: 'Absent' });
  assert.ok(absRecord);

  const corrReq = await api('/api/attendance-modes/corrections', {
    method: 'POST',
    token: studentToken,
    body: { recordId: absRecord._id, requestedStatus: 'Present', reason: 'Was present in front row' }
  });
  assert.equal(corrReq.status, 201);

  const corrRev = await api(`/api/attendance-modes/corrections/${corrReq.data.data._id}/review`, {
    method: 'PUT',
    token: teacherToken,
    body: { status: 'Approved', reviewRemarks: 'Confirmed presence' }
  });
  assert.equal(corrRev.status, 200);
});

test('5. Advanced Leave Upload, Multi-Level Escalation (Faculty -> HoD), & Auto Reconciliation', async () => {
  // Create an Absent record on 2026-10-08 so approved leave auto-reconciles it
  const leaveDate = '2026-10-08';
  await api('/api/attendance/sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: leaveDate,
      remarks: 'Before leave',
      records: [{ studentId, status: 'Absent', remarks: 'Unmarked yet' }]
    }
  });

  // 3-day Duty Leave with PDF attachment triggers multi-level escalation (Faculty -> HoD)
  const pdfBase64 = Buffer.from('%PDF-1.4\n%Mock Medical Certificate\n', 'utf8').toString('base64');
  const applyRes = await api('/api/leaves', {
    method: 'POST',
    token: studentToken,
    body: {
      startDate: '2026-10-08',
      endDate: '2026-10-10',
      leaveType: 'Medical',
      reason: 'Hospital fever medical certificate attached',
      attachment: { fileName: 'med-cert.pdf', mimeType: 'application/pdf', base64Data: pdfBase64 }
    }
  });
  assert.equal(applyRes.status, 201);
  const leaveId = applyRes.data.data._id;

  // Attachment download check
  const dlRes = await api(`/api/leaves/${leaveId}/attachment`, { token: teacherToken });
  assert.equal(dlRes.status, 200);

  // Step 1: Faculty approves -> escalates to HoD
  const facReview = await api(`/api/leaves/${leaveId}/review`, {
    method: 'PUT',
    token: teacherToken,
    body: { status: 'Approved', reviewRemarks: 'Faculty reviewed medical proof' }
  });
  assert.equal(facReview.status, 200);
  assert.equal(facReview.data.data.approvalStage, 'HoD');
  assert.equal(facReview.data.data.status, 'Pending');

  // Step 2: HoD approves -> status becomes Approved + auto-reconciles 2026-10-08 Absent record to Leave
  const hodReview = await api(`/api/leaves/${leaveId}/review`, {
    method: 'PUT',
    token: hodToken,
    body: { status: 'Approved', reviewRemarks: 'HoD approved 3-day medical leave' }
  });
  assert.equal(hodReview.status, 200);
  assert.equal(hodReview.data.data.status, 'Approved');
  assert.ok(hodReview.data.data.reconciledCount >= 1);

  const updatedRec = await AttendanceRecord.findOne({ studentId, dateString: leaveDate });
  assert.equal(updatedRec.status, 'Leave');
});

test('6. Timetable, Substitutions (Proxy Faculty Access) & Academic Calendar', async () => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const ttToday = await api('/api/timetable/today', { token: teacherToken });
  assert.equal(ttToday.status, 200);

  const calRes = await api('/api/timetable/calendar', { token: studentToken });
  assert.equal(calRes.status, 200);
  assert.ok(calRes.data.data.length >= 1);

  // Assign prof.suresh (otherTeacherId) as Approved proxy for prof.sharma's subject today
  const subRes = await api('/api/timetable/substitutions', {
    method: 'POST',
    token: hodToken,
    body: {
      subjectId,
      substituteTeacherId: otherTeacherId,
      dateString: todayStr,
      startTime: '11:00',
      reason: 'Workshop duty'
    }
  });
  assert.equal(subRes.status, 201);
});

test('7. AI Predictions, Anomalies, Comparative Analytics, Counselling, HoD & Parent Portals', async () => {
  const [predRes, anomRes, cmpRes, hodPortal, instRes, parentDash] = await Promise.all([
    api('/api/insights/ai-predictions', { token: adminToken }),
    api('/api/insights/anomalies', { token: adminToken }),
    api('/api/insights/comparative', { token: adminToken }),
    api('/api/insights/hod-portal?department=' + encodeURIComponent('Computer Science & Engineering'), { token: hodToken }),
    api('/api/insights/institutional', { token: adminToken }),
    api('/api/parent/dashboard', { token: parentToken })
  ]);

  assert.equal(predRes.status, 200);
  assert.ok(predRes.data.data.length >= 1);
  assert.ok(predRes.data.data[0].projectedEndPercentage !== undefined);

  assert.equal(anomRes.status, 200);
  assert.equal(cmpRes.status, 200);
  assert.ok(Array.isArray(cmpRes.data.byDepartment));

  assert.equal(hodPortal.status, 200);
  assert.equal(instRes.status, 200);

  assert.equal(parentDash.status, 200);
  assert.ok(parentDash.data.wards.length >= 1);
  assert.equal(parentDash.data.wards[0].student.usn, '1MS21CS001');

  const counRes = await api('/api/insights/counselling', {
    method: 'POST',
    token: teacherToken,
    body: { studentId, category: 'Counselling', notes: 'Discussed improving Monday morning attendance', commitment: 'Will attend 90% labs' }
  });
  assert.equal(counRes.status, 201);
});

test('8. Governance: Eligibility Rules, Roles, Archives, Transcript, Custom Reports & Encrypted Backup', async () => {
  const ruleRes = await api('/api/governance/eligibility-rules', {
    method: 'POST',
    token: adminToken,
    body: {
      scope: 'department',
      department: 'Computer Science & Engineering',
      minPercentage: 80,
      condonationMinPercentage: 70,
      description: 'CSE Honors Rule'
    }
  });
  assert.equal(ruleRes.status, 201);
  assert.equal(ruleRes.data.data.minPercentage, 80);

  // Clean up custom rule so seed threshold stays standard afterward
  await api(`/api/governance/eligibility-rules/${ruleRes.data.data._id}`, { method: 'DELETE', token: adminToken });

  const archRes = await api('/api/governance/archives', {
    method: 'POST',
    token: adminToken,
    body: { academicYear: '2026-2027', department: 'Computer Science & Engineering', semester: 5 }
  });
  assert.equal(archRes.status, 201);

  const transRes = await api(`/api/governance/transcript/${studentId}`, { token: adminToken });
  assert.equal(transRes.status, 200);
  assert.ok(transRes.data.historicalSemesters.length >= 1);

  const tplRes = await api('/api/governance/report-templates', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Monthly Defaulter List', fields: ['usn', 'name', 'percentage'], groupBy: 'department', scheduleFrequency: 'monthly' }
  });
  assert.equal(tplRes.status, 201);

  const bakRes = await api('/api/governance/backups', { method: 'POST', token: adminToken, body: { retentionDays: 14 } });
  assert.equal(bakRes.status, 201);
  const backupId = bakRes.data.data._id;
  const bakFile = bakRes.data.data.filename;

  const restoreRes = await api(`/api/governance/backups/${backupId}/restore`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(restoreRes.status, 200);
  assert.ok(restoreRes.data.summary.students >= 1);

  // Cleanup test backup artifact from disk
  const fullBak = path.resolve(__dirname, '../backups', bakFile);
  if (fs.existsSync(fullBak)) fs.unlinkSync(fullBak);
});

test('9. Security v3.0.0: 2FA Challenge/Verify, Refresh Token Rotation, Sessions & Notifications Ticket', async () => {
  // Setup & enable 2FA for prof.sharma
  const setup2fa = await api('/api/auth/2fa/setup', { method: 'POST', token: teacherToken, body: {} });
  assert.equal(setup2fa.status, 200);
  const secret = setup2fa.data.secret;

  const enable2fa = await api('/api/auth/2fa/toggle', { method: 'POST', token: teacherToken, body: { enabled: true } });
  assert.equal(enable2fa.status, 200);

  // Login now demands 2FA challenge
  const chalRes = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
  });
  assert.equal(chalRes.status, 200);
  assert.equal(chalRes.data.requiresTwoFactor, true);
  assert.ok(chalRes.data.challengeToken);

  const totpCode = computeTotp(secret);
  const verRes = await api('/api/auth/2fa/verify', {
    method: 'POST',
    body: { challengeToken: chalRes.data.challengeToken, code: totpCode }
  });
  assert.equal(verRes.status, 200);
  assert.ok(verRes.data.token);
  assert.ok(verRes.data.refreshToken);

  // Rotate refresh token
  const rotRes = await api('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: verRes.data.refreshToken }
  });
  assert.equal(rotRes.status, 200);
  assert.ok(rotRes.data.refreshToken);
  assert.notEqual(rotRes.data.refreshToken, verRes.data.refreshToken);

  // Active sessions listing
  const sessRes = await api('/api/auth/sessions', { token: verRes.data.token });
  assert.equal(sessRes.status, 200);
  assert.ok(sessRes.data.data.length >= 1);

  // Disable 2FA back cleanly
  await api('/api/auth/2fa/toggle', { method: 'POST', token: verRes.data.token, body: { enabled: false } });

  // SSE ticket & broadcast
  const ticketRes = await api('/api/notifications/ticket', { method: 'POST', token: adminToken, body: {} });
  assert.equal(ticketRes.status, 200);
  assert.ok(ticketRes.data.ticket);

  const bcRes = await api('/api/notifications/broadcast', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Test Notice', message: 'Schedule verification complete', channels: ['in_app', 'email'] }
  });
  assert.equal(bcRes.status, 201);
});
