process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_ephemeral_secret_for_integration_testing_only';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');

let mongod;
let server;
let baseUrl;
let adminToken;
let teacherToken;
let otherTeacherToken;
let studentToken;

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { dbName: 'smart_attendance_test' } });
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

test('GET /api/health returns online status v2.0.0', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.status, 'online');
});

test('Authentication flows for Admin, Teachers, and Student', async () => {
  const adminRes = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@college.edu', password: 'admin123' }
  });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.data.user.role, 'admin');
  adminToken = adminRes.data.token;

  const teacherRes = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
  });
  assert.equal(teacherRes.status, 200);
  assert.equal(teacherRes.data.user.role, 'teacher');
  teacherToken = teacherRes.data.token;

  const otherRes = await api('/api/auth/teacher-login', {
    method: 'POST',
    body: { email: 'prof.suresh@college.edu', password: 'teacher123' }
  });
  assert.equal(otherRes.status, 200);
  otherTeacherToken = otherRes.data.token;

  const studentRes = await api('/api/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS001', password: 'student123' }
  });
  assert.equal(studentRes.status, 200);
  assert.equal(studentRes.data.user.role, 'student');
  studentToken = studentRes.data.token;

  // Generic error message prevents enumeration
  const badEmail = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'nonexistent@college.edu', password: 'wrong' }
  });
  const badPwd = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@college.edu', password: 'wrong' }
  });
  assert.equal(badEmail.status, 401);
  assert.equal(badPwd.status, 401);
  assert.equal(badEmail.data.message, badPwd.data.message);
});

test('Student portal isolation & RBAC enforcement', async () => {
  const dashRes = await api('/api/auth/student-dashboard', { token: studentToken });
  assert.equal(dashRes.status, 200);
  assert.equal(dashRes.data.student.usn, '1MS21CS001');
  assert.ok(dashRes.data.analytics.subjectsBreakdown.length > 0);
  assert.ok(dashRes.data.analytics.eligibilityAdvice);

  // Student blocked from staff endpoints
  for (const route of ['/api/students', '/api/teachers', '/api/analytics/dashboard', '/api/reports/summary', '/api/audit']) {
    const r = await api(route, { token: studentToken });
    assert.equal(r.status, 403, `Student should be blocked from ${route}`);
  }

  // Teacher blocked from admin-only endpoints
  for (const route of ['/api/teachers', '/api/audit']) {
    const r = await api(route, { token: teacherToken });
    assert.equal(r.status, 403, `Teacher should be blocked from ${route}`);
  }
});

test('Admin Student CRUD and Bulk CSV Import', async () => {
  const createRes = await api('/api/students', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Test Student',
      usn: '1MS21CS901',
      email: 'test901@college.edu',
      department: 'Computer Science & Engineering',
      semester: 5,
      section: 'A',
      phone: '+91 9000000001'
    }
  });
  assert.equal(createRes.status, 201);
  const newId = createRes.data.data._id;

  const listRes = await api('/api/students?search=1MS21CS901', { token: teacherToken });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.count, 1);

  const bulkRes = await api('/api/students/bulk', {
    method: 'POST',
    token: adminToken,
    body: {
      students: [
        {
          usn: '1MS21CS902',
          name: 'Bulk Student',
          email: 'bulk902@college.edu',
          department: 'Computer Science & Engineering',
          semester: 5,
          section: 'A'
        }
      ]
    }
  });
  assert.equal(bulkRes.status, 201);
  assert.equal(bulkRes.data.importedCount, 1);

  const delRes = await api(`/api/students/${newId}`, { method: 'DELETE', token: adminToken });
  assert.equal(delRes.status, 200);
});

test('Attendance Session lifecycle, authorization, validation & deletion', async () => {
  const subjRes = await api('/api/subjects?mySubjects=true', { token: teacherToken });
  assert.equal(subjRes.status, 200);
  assert.ok(subjRes.data.data.length > 0);
  const sharmaSubject = subjRes.data.data[0];

  const rosterRes = await api(`/api/subjects/${sharmaSubject._id}/students`, { token: teacherToken });
  assert.equal(rosterRes.status, 200);
  const students = rosterRes.data.data;
  assert.ok(students.length > 0);

  const today = new Date().toISOString().slice(0, 10);

  // Another teacher (Prof. Suresh) cannot mark Prof. Sharma's subject
  const forbiddenMark = await api('/api/attendance/sessions', {
    method: 'POST',
    token: otherTeacherToken,
    body: {
      subjectId: sharmaSubject._id,
      date: today,
      records: students.map((s) => ({ studentId: s._id, status: 'Present' }))
    }
  });
  assert.equal(forbiddenMark.status, 403);

  // Invalid status rejected
  const badStatus = await api('/api/attendance/sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId: sharmaSubject._id,
      date: today,
      records: [{ studentId: students[0]._id, status: 'HackedStatus' }]
    }
  });
  assert.equal(badStatus.status, 400);

  // Prof. Sharma marks attendance for today
  const saveRes = await api('/api/attendance/sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId: sharmaSubject._id,
      date: today,
      remarks: 'Integration test session',
      records: students.map((s, idx) => ({
        studentId: s._id,
        status: idx === 0 ? 'Absent' : 'Present'
      }))
    }
  });
  assert.equal(saveRes.status, 201);
  const sessionId = saveRes.data.data._id;

  // Duplicate check returns exists: true
  const checkRes = await api(`/api/attendance/check?subjectId=${sharmaSubject._id}&date=${today}`, {
    token: teacherToken
  });
  assert.equal(checkRes.status, 200, `Unexpected checkRes: ${JSON.stringify(checkRes.data)}`);
  assert.equal(checkRes.data.exists, true);

  // Delete session works for owner
  const delSessionRes = await api(`/api/attendance/sessions/${sessionId}`, {
    method: 'DELETE',
    token: teacherToken
  });
  assert.equal(delSessionRes.status, 200);
});

test('Leave Request application and Teacher/Admin review workflow', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const applyRes = await api('/api/leaves', {
    method: 'POST',
    token: studentToken,
    body: {
      startDate: today,
      endDate: today,
      leaveType: 'Medical',
      reason: 'Doctor appointment during morning hours'
    }
  });
  assert.equal(applyRes.status, 201);
  const leaveId = applyRes.data.data._id;

  const myRes = await api('/api/leaves/my', { token: studentToken });
  assert.equal(myRes.status, 200);
  assert.ok(myRes.data.data.some((l) => l._id === leaveId));

  const reviewRes = await api(`/api/leaves/${leaveId}/review`, {
    method: 'PUT',
    token: teacherToken,
    body: { status: 'Approved', reviewRemarks: 'Approved by faculty' }
  });
  assert.equal(reviewRes.status, 200);
  assert.equal(reviewRes.data.data.status, 'Approved');
});

test('Reports summary, CSV export, Change Password & Audit Logs', async () => {
  const repRes = await api('/api/reports/summary', { token: teacherToken });
  assert.equal(repRes.status, 200);
  assert.ok(repRes.data.overview.totalStudents > 0);
  assert.ok(repRes.data.subjectSummary.length > 0);

  const csvRes = await api('/api/reports/export/csv', { token: teacherToken });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.data.includes('1MS21CS001'));

  // Change password for test student 1MS21CS902 and restore
  const sLogin = await api('/api/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS902', password: 'student123' }
  });
  const sTok = sLogin.data.token;

  const chgRes = await api('/api/auth/change-password', {
    method: 'PUT',
    token: sTok,
    body: { currentPassword: 'student123', newPassword: 'newPassword99' }
  });
  assert.equal(chgRes.status, 200);

  const newLogin = await api('/api/auth/student-login', {
    method: 'POST',
    body: { usn: '1MS21CS902', password: 'newPassword99' }
  });
  assert.equal(newLogin.status, 200);

  // Admin can read audit logs
  const auditRes = await api('/api/audit', { token: adminToken });
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.data.data.some((l) => l.action === 'PASSWORD_CHANGED'));
});
