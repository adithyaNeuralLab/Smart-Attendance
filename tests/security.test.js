process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_security_ephemeral_secret_only';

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

async function rawFetch(path, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { dbName: 'smart_attendance_sec_test' } });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const loginRes = await rawFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: { email: 'admin@college.edu', password: 'admin123' }
  });
  adminToken = loginRes.data.token;
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Security headers enforce strict CSP without unsafe-inline scripts and hide X-Powered-By', async () => {
  const res = await rawFetch('/api/health');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('permissions-policy').includes('camera=()'));

  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"), 'script-src must not allow unsafe-inline');
});

test('CORS blocks untrusted cross-origin requests', async () => {
  const res = await rawFetch('/api/health', {
    headers: { Origin: 'https://evil-attacker.example' }
  });
  assert.equal(res.status, 403);
});

test('NoSQL injection payloads in login and query strings are neutralized', async () => {
  const sqliLogin = await rawFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: { email: { $ne: null }, password: { $gt: '' } }
  });
  assert.equal(sqliLogin.status, 400);

  const sqliStudentLogin = await rawFetch('/api/auth/student-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: { usn: { $regex: '.*' }, password: 'student123' }
  });
  assert.equal(sqliStudentLogin.status, 400);
});

test('ReDoS payloads in search query do not crash or hang server', async () => {
  const evilSearch = encodeURIComponent('((((((((((a+)+)+)+)+)+)+)+)+)+)$');
  const start = Date.now();
  const res = await rawFetch(`/api/students?search=${evilSearch}`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  const elapsed = Date.now() - start;
  assert.equal(res.status, 200);
  assert.ok(elapsed < 1000, `Search took too long: ${elapsed}ms`);
});

test('JWT via query string (?token=...) is rejected', async () => {
  const res = await rawFetch(`/api/auth/me?token=${encodeURIComponent(adminToken)}`);
  assert.equal(res.status, 401);
});

test('Invalid ObjectIds return 400 Bad Request cleanly without 500 error', async () => {
  const badStudent = await rawFetch('/api/students/invalid-id-123', {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(badStudent.status, 400);

  const badAnalytics = await rawFetch('/api/analytics/students?subjectId=invalid-id', {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(badAnalytics.status, 400);
});

test('setup-admin cannot be called once an admin exists', async () => {
  const res = await rawFetch('/api/auth/setup-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: { name: 'Rogue Admin', email: 'rogue@evil.com', password: 'Password123' }
  });
  assert.equal(res.status, 403);
});

test('CSV export neutralizes formula injection in student names', async () => {
  const createRes = await rawFetch('/api/students', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`
    },
    body: {
      name: '=HYPERLINK("http://evil.com","Click")',
      usn: '1MS21CS999',
      email: 'csvsec@college.edu',
      department: 'Computer Science & Engineering',
      semester: 5,
      section: 'A'
    }
  });
  assert.equal(createRes.status, 201);

  const csvRes = await rawFetch('/api/reports/export/csv', {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.data.includes("'=HYPERLINK("), 'Formula prefix must be escaped with leading apostrophe');

  await rawFetch(`/api/students/${createRes.data.data._id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` }
  });
});
