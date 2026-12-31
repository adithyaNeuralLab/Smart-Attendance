process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_passkey_pwa_mobile_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const Subject = require('../server/models/Subject');
const Student = require('../server/models/Student');
const AttendanceRecord = require('../server/models/AttendanceRecord');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');

let mongod;
let server;
let baseUrl;
let origin;
let rpID;
let teacherToken;
let studentToken;

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Minimal deterministic CBOR encoder for mocked WebAuthn authenticator attestationObject & COSE EC2 key.
 */
function encodeCborUint(majorType, value) {
  const mt = majorType << 5;
  if (value < 24) return Buffer.from([mt | value]);
  if (value < 256) return Buffer.from([mt | 24, value]);
  if (value < 65536) {
    const b = Buffer.alloc(3);
    b[0] = mt | 25;
    b.writeUInt16BE(value, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = mt | 26;
  b.writeUInt32BE(value, 1);
  return b;
}

function encodeCbor(val) {
  if (typeof val === 'number') {
    if (val >= 0) return encodeCborUint(0, val);
    return encodeCborUint(1, -1 - val);
  }
  if (typeof val === 'string') {
    const buf = Buffer.from(val, 'utf8');
    return Buffer.concat([encodeCborUint(3, buf.length), buf]);
  }
  if (Buffer.isBuffer(val)) {
    return Buffer.concat([encodeCborUint(2, val.length), val]);
  }
  if (val instanceof Map) {
    const parts = [encodeCborUint(5, val.size)];
    for (const [k, v] of val.entries()) {
      parts.push(encodeCbor(k), encodeCbor(v));
    }
    return Buffer.concat(parts);
  }
  throw new Error('Unsupported CBOR type');
}

/**
 * Creates a real cryptographic P-256 WebAuthn mock authenticator (registration + signed assertions).
 */
function createMockAuthenticator() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const uncompressed = spkiDer.subarray(spkiDer.length - 65); // 0x04 || X(32) || Y(32)
  const x = uncompressed.subarray(1, 33);
  const y = uncompressed.subarray(33, 65);

  const credentialIdBuf = crypto.randomBytes(32);
  const credentialIdB64Url = toBase64Url(credentialIdBuf);
  let signCount = 0;

  // COSE EC2 P-256 public key map: { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
  const coseKey = encodeCbor(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y]
    ])
  );

  function createRegistrationResponse({ challenge, expectedOrigin, expectedRpID }) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge,
        origin: expectedOrigin,
        crossOrigin: false
      }),
      'utf8'
    );

    const rpIdHash = crypto.createHash('sha256').update(expectedRpID).digest();
    const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(signCount, 0);
    const aaguid = Buffer.alloc(16, 0);
    const credLenBuf = Buffer.alloc(2);
    credLenBuf.writeUInt16BE(credentialIdBuf.length, 0);

    const authData = Buffer.concat([
      rpIdHash,
      flags,
      counterBuf,
      aaguid,
      credLenBuf,
      credentialIdBuf,
      coseKey
    ]);
    const attestationObject = encodeCbor(
      new Map([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData]
      ])
    );

    return {
      id: credentialIdB64Url,
      rawId: credentialIdB64Url,
      type: 'public-key',
      response: {
        attestationObject: toBase64Url(attestationObject),
        clientDataJSON: toBase64Url(clientDataJSON),
        transports: ['internal']
      },
      clientExtensionResults: {}
    };
  }

  function createAssertionResponse({
    challenge,
    expectedOrigin,
    expectedRpID,
    forceCounter = null
  }) {
    signCount = forceCounter !== null ? forceCounter : signCount + 1;
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: expectedOrigin,
        crossOrigin: false
      }),
      'utf8'
    );

    const rpIdHash = crypto.createHash('sha256').update(expectedRpID).digest();
    const flags = Buffer.from([0x05]); // UP | UV
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(signCount, 0);
    const authData = Buffer.concat([rpIdHash, flags, counterBuf]);

    const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
    const signature = crypto.sign('sha256', Buffer.concat([authData, clientDataHash]), privateKey);

    return {
      id: credentialIdB64Url,
      rawId: credentialIdB64Url,
      type: 'public-key',
      response: {
        authenticatorData: toBase64Url(authData),
        clientDataJSON: toBase64Url(clientDataJSON),
        signature: toBase64Url(signature),
        userHandle: null
      },
      clientExtensionResults: {}
    };
  }

  return { credentialIdB64Url, createRegistrationResponse, createAssertionResponse };
}

async function api(urlPath, { method = 'GET', token, body, extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  if (res.status === 304) {
    return { status: 304, headers: res.headers, data: null };
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_passkey_pwa_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
  origin = baseUrl;
  rpID = '127.0.0.1';

  const [teacherLogin, stuLogin] = await Promise.all([
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    })
  ]);

  teacherToken = teacherLogin.data.token;
  studentToken = stuLogin.data.token;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. E2E: WebAuthn Passkey registration, passwordless assertion login, counter replay defence & revocation', async () => {
  const auth = createMockAuthenticator();

  // Step 1: Request registration options as student
  const regOptRes = await api('/api/v1/webauthn/register/options', {
    method: 'POST',
    token: studentToken,
    body: {}
  });
  assert.equal(regOptRes.status, 200);
  const { challengeId: regChallengeId, options: regOptions } = regOptRes.data.data;
  assert.ok(regOptions.challenge);

  // Step 2: Verify registration with real cryptographic P-256 attestation via @simplewebauthn/server
  const attResponse = auth.createRegistrationResponse({
    challenge: regOptions.challenge,
    expectedOrigin: origin,
    expectedRpID: rpID
  });
  const regVerRes = await api('/api/v1/webauthn/register/verify', {
    method: 'POST',
    token: studentToken,
    body: {
      challengeId: regChallengeId,
      response: attResponse,
      deviceName: 'Pixel 9 Fingerprint'
    }
  });
  assert.equal(regVerRes.status, 201);
  assert.equal(regVerRes.data.data.credentialID, auth.credentialIdB64Url);
  const credDocId = regVerRes.data.data._id;

  // Step 3: Passwordless Login Options (public)
  const loginOptRes = await api('/api/v1/webauthn/login/options', {
    method: 'POST',
    body: { identifier: '1MS21CS001' }
  });
  assert.equal(loginOptRes.status, 200);
  const { challengeId: loginChallengeId, options: loginOptions } = loginOptRes.data.data;
  assert.equal(loginOptions.allowCredentials[0].id, auth.credentialIdB64Url);

  // Step 4: Verify signed WebAuthn assertion -> issues JWT access + refresh token
  const assertion = auth.createAssertionResponse({
    challenge: loginOptions.challenge,
    expectedOrigin: origin,
    expectedRpID: rpID
  });
  const loginVerRes = await api('/api/v1/webauthn/login/verify', {
    method: 'POST',
    body: { challengeId: loginChallengeId, response: assertion }
  });
  assert.equal(loginVerRes.status, 200);
  assert.ok(loginVerRes.data.token);
  assert.ok(loginVerRes.data.refreshToken);
  assert.equal(loginVerRes.data.user.usn, '1MS21CS001');

  // Step 5: Stale counter replay attempt must be rejected (401)
  const replayOpt = await api('/api/v1/webauthn/login/options', {
    method: 'POST',
    body: { identifier: '1MS21CS001' }
  });
  const staleAssertion = auth.createAssertionResponse({
    challenge: replayOpt.data.data.options.challenge,
    expectedOrigin: origin,
    expectedRpID: rpID,
    forceCounter: 1 // same counter as previous login -> replay!
  });
  const replayRes = await api('/api/v1/webauthn/login/verify', {
    method: 'POST',
    body: { challengeId: replayOpt.data.data.challengeId, response: staleAssertion }
  });
  assert.equal(replayRes.status, 401);

  // Step 6: List & revoke passkey cleanly
  const listRes = await api('/api/v1/webauthn/credentials', { token: studentToken });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.data.length, 1);

  const delRes = await api(`/api/v1/webauthn/credentials/${credDocId}`, {
    method: 'DELETE',
    token: studentToken
  });
  assert.equal(delRes.status, 200);
});

test('2. E2E: Offline sync conflict diff detection & server / merge / local resolution strategies', async () => {
  const cs501 = await Subject.findOne({ subjectCode: 'CS501' }).lean();
  const [stA, stB] = await Student.find({ usn: { $in: ['1MS21CS001', '1MS21CS002'] } })
    .sort({ usn: 1 })
    .lean();
  const testDate = '2026-11-22';

  // Seed initial server session: stA = Present, stB = Absent
  const initialSync = await api('/api/v1/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessions: [
        {
          clientSyncId: 'SERVER-ORIG-1',
          subjectId: String(cs501._id),
          date: testDate,
          records: [
            { studentId: String(stA._id), status: 'Present' },
            { studentId: String(stB._id), status: 'Absent' }
          ]
        }
      ]
    }
  });
  assert.equal(initialSync.status, 200);
  assert.equal(initialSync.data.synced.length, 1);

  // Conflicting offline payload: stA = Absent, stB = Present
  const conflictingSession = {
    clientSyncId: 'OFFLINE-DEVICE-2',
    subjectId: String(cs501._id),
    date: testDate,
    records: [
      { studentId: String(stA._id), status: 'Absent' },
      { studentId: String(stB._id), status: 'Present' }
    ]
  };

  // Strategy 'check' returns full per-student diff without silently overwriting!
  const checkRes = await api('/api/v1/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: { sessions: [{ ...conflictingSession, resolutionStrategy: 'check' }] }
  });
  assert.equal(checkRes.status, 200);
  assert.equal(checkRes.data.conflicts.length, 1);
  const conflict = checkRes.data.conflicts[0];
  assert.equal(conflict.summary.differingCount, 2);
  const rowA = conflict.diffRows.find((r) => r.usn === '1MS21CS001');
  assert.equal(rowA.serverStatus, 'Present');
  assert.equal(rowA.localStatus, 'Absent');
  assert.equal(rowA.differs, true);

  // Strategy 'server' keeps server records untouched
  const keepServerRes = await api('/api/v1/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: { sessions: [{ ...conflictingSession, resolutionStrategy: 'server' }] }
  });
  assert.equal(keepServerRes.status, 200);
  assert.equal(keepServerRes.data.synced[0].resolution, 'server');

  // Strategy 'merge' (smart precedence Present > Leave > Absent) marks BOTH Present!
  const mergeRes = await api('/api/v1/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: { sessions: [{ ...conflictingSession, resolutionStrategy: 'merge' }] }
  });
  assert.equal(mergeRes.status, 200);
  assert.equal(mergeRes.data.synced[0].resolution, 'merge');

  const mergedRecs = await AttendanceRecord.find({
    subjectId: cs501._id,
    dateString: testDate,
    studentId: { $in: [stA._id, stB._id] }
  }).lean();
  assert.ok(
    mergedRecs.every((r) => r.status === 'Present'),
    'Smart merge must keep Present from either server or local'
  );

  // Strategy 'local' overwrites server with local offline payload (stA=Absent, stB=Present)
  const localRes = await api('/api/v1/attendance-modes/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessions: [
        {
          ...conflictingSession,
          clientSyncId: 'OFFLINE-DEVICE-3',
          resolutionStrategy: 'local',
          overwriteOnConflict: true
        }
      ]
    }
  });
  assert.equal(localRes.status, 200);
  const recAAfterLocal = await AttendanceRecord.findOne({
    subjectId: cs501._id,
    dateString: testDate,
    studentId: stA._id
  }).lean();
  assert.equal(recAAfterLocal.status, 'Absent');
});

test('3. E2E: Low-bandwidth optimizations (Brotli compression, ETag 304, Request Batching) & PWA/Capacitor verification', async () => {
  // Brotli compression on large JSON payload (/api/docs/openapi.json)
  const brRes = await api('/api/docs/openapi.json', {
    extraHeaders: { 'Accept-Encoding': 'br' }
  });
  assert.equal(brRes.status, 200);
  assert.equal(brRes.headers.get('content-encoding'), 'br');

  // Strong ETag -> 304 Not Modified on conditional request
  const firstStatic = await api('/manifest.webmanifest');
  assert.equal(firstStatic.status, 200);
  const etag = firstStatic.headers.get('etag');
  assert.ok(etag, 'Manifest response must include strong ETag header');

  const condStatic = await api('/manifest.webmanifest', {
    extraHeaders: { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' }
  });
  assert.equal(condStatic.status, 304);

  // Request Batching (preserves caller RBAC & blocks SSRF)
  const batchRes = await api('/api/v1/system/batch', {
    method: 'POST',
    token: studentToken,
    body: {
      requests: [
        { id: 'me', path: '/api/v1/auth/me' },
        { id: 'adminOnly', path: '/api/v1/system/info' },
        { id: 'ssrf', path: 'https://evil.example/steal' }
      ]
    }
  });
  assert.equal(batchRes.status, 200);
  const byId = new Map(batchRes.data.results.map((r) => [r.id, r]));
  assert.equal(byId.get('me').status, 200);
  assert.equal(byId.get('adminOnly').status, 403, 'Batching must enforce RBAC');
  assert.equal(byId.get('ssrf').status, 400, 'Batching must reject external URLs');

  // Verify PWA manifest shortcuts, share_target, icons + SW background/periodic sync + Capacitor config
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../client/manifest.webmanifest'), 'utf8')
  );
  assert.ok(manifest.icons.length >= 2);
  assert.ok(manifest.shortcuts.length >= 3);
  assert.ok(manifest.share_target && manifest.share_target.action === '/communications.html');

  const swText = fs.readFileSync(path.resolve(__dirname, '../client/sw.js'), 'utf8');
  assert.ok(swText.includes("addEventListener('sync'"));
  assert.ok(swText.includes("addEventListener('periodicsync'"));

  const capConfig = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../capacitor.config.json'), 'utf8')
  );
  assert.equal(capConfig.webDir, 'client');
  assert.ok(capConfig.plugins.BarcodeScanner && capConfig.plugins.PushNotifications);

  const mobileCss = fs.readFileSync(path.resolve(__dirname, '../client/css/mobile.css'), 'utf8');
  assert.ok(mobileCss.includes('prefers-reduced-motion: reduce'));
  assert.ok(mobileCss.includes('.mobile-bottom-nav'));
  assert.ok(mobileCss.includes('body.low-bandwidth'));

  // Strict CSP check on updated login, settings & attendance pages
  for (const page of [
    '/student-login.html',
    '/teacher-login.html',
    '/settings.html',
    '/attendance.html'
  ]) {
    const res = await api(page);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') || '';
    const scriptSrc = (csp.match(/script-src[^;]*/i) || [''])[0];
    assert.ok(scriptSrc && !scriptSrc.includes("'unsafe-inline'"));
    const html = String(res.data);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
    assert.ok(!/\bonclick\s*=/i.test(html));
  }
});
