process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_biometric_face_ephemeral_secret';
process.env.BIOMETRIC_KEY = 'test_dedicated_biometric_aes256gcm_master_key';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const FaceEmbedding = require('../server/models/FaceEmbedding');
const LivenessChallenge = require('../server/models/LivenessChallenge');
const BiometricCheckin = require('../server/models/BiometricCheckin');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const {
  EMBEDDING_DIM,
  containsRawImagePayload,
  encryptFaceEmbedding,
  decryptFaceEmbedding,
  computeCosineSimilarity,
  similarityToConfidence
} = require('../server/utils/faceEmbedding');

let mongod;
let server;
let baseUrl;
let hodToken;
let teacherToken;
let student1Token;
let student1Id;
let student2Token;
let subjectId;

function makeUnitVector(seedAngle = 0) {
  const arr = [];
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    arr.push(Math.cos(seedAngle + i * 0.17) + Math.sin(seedAngle * 1.3 + i * 0.09));
  }
  const norm = Math.sqrt(arr.reduce((s, v) => s + v * v, 0));
  return arr.map((v) => Number((v / norm).toFixed(6)));
}

function mixVectors(vecA, vecB, weightA) {
  const weightB = Math.sqrt(Math.max(0, 1 - weightA * weightA));
  const out = vecA.map((v, i) => v * weightA + vecB[i] * weightB);
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0));
  return out.map((v) => Number((v / norm).toFixed(6)));
}

function makeOrthogonal(vec) {
  const other = makeUnitVector(3.7);
  const dot = vec.reduce((s, v, i) => s + v * other[i], 0);
  const ortho = other.map((v, i) => v - dot * vec[i]);
  const norm = Math.sqrt(ortho.reduce((s, v) => s + v * v, 0));
  return ortho.map((v) => Number((v / norm).toFixed(6)));
}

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
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_biometric_face_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [hodLogin, teacherLogin, s1Login, s2Login] = await Promise.all([
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'hod.cse@college.edu', password: 'hod123' }
    }),
    api('/api/v1/auth/teacher-login', {
      method: 'POST',
      body: { email: 'prof.sharma@college.edu', password: 'teacher123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS002', password: 'student123' }
    })
  ]);

  hodToken = hodLogin.data.token;
  teacherToken = teacherLogin.data.token;
  student1Token = s1Login.data.token;
  student1Id = s1Login.data.user.id;
  student2Token = s2Login.data.token;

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

test('1. Unit: Per-student AES-256-GCM embedding encryption and raw-image guard', () => {
  const vec = makeUnitVector(0.5);
  const enc1 = encryptFaceEmbedding('student-aaa', vec);
  const enc2 = encryptFaceEmbedding('student-aaa', vec);
  assert.notEqual(enc1.salt, enc2.salt, 'Each enrollment must use a unique random salt');
  assert.notEqual(enc1.ciphertext, enc2.ciphertext);

  const decrypted = decryptFaceEmbedding('student-aaa', enc1);
  assert.equal(decrypted.length, EMBEDDING_DIM);
  assert.equal(similarityToConfidence(computeCosineSimilarity(vec, decrypted)), 100);

  // Wrong studentId fails AES-GCM authentication
  assert.throws(() => decryptFaceEmbedding('student-bbb', enc1));

  // Raw image guard catches base64 data URIs and image keys
  assert.equal(containsRawImagePayload({ image: 'abc' }), true);
  assert.equal(containsRawImagePayload({ nested: 'data:image/jpeg;base64,/9j/4AAQ' }), true);
  assert.equal(containsRawImagePayload({ embeddings: [vec], lightingScore: 70 }), false);
});

test('2. Consent is required before enrollment, raw images are rejected, and revocation deletes embedding immediately', async () => {
  const baseVec = makeUnitVector(1.1);
  const ortho = makeOrthogonal(baseVec);
  const frames = [
    baseVec,
    mixVectors(baseVec, ortho, 0.99),
    mixVectors(baseVec, ortho, 0.985),
    mixVectors(baseVec, ortho, 0.98)
  ];

  // Without consent -> blocked (403)
  const noConsent = await api('/api/v1/biometric/enroll', {
    method: 'POST',
    token: student1Token,
    body: { embeddings: frames, qualityMetrics: { avgBrightness: 72, avgSharpness: 55 } }
  });
  assert.equal(noConsent.status, 403);
  assert.equal(noConsent.data.code, 'BIOMETRIC_CONSENT_REQUIRED');

  // Grant consent
  const grantRes = await api('/api/v1/biometric/consent', {
    method: 'POST',
    token: student1Token,
    body: { consented: true }
  });
  assert.equal(grantRes.status, 200);

  // Reject raw image payloads strictly
  const rawImgAttempt = await api('/api/v1/biometric/enroll', {
    method: 'POST',
    token: student1Token,
    body: { embeddings: frames, photo: 'data:image/png;base64,iVBORw0KGgo=' }
  });
  assert.equal(rawImgAttempt.status, 400);
  assert.equal(rawImgAttempt.data.code, 'RAW_IMAGE_FORBIDDEN');

  // Valid 4-frame enrollment succeeds & stores only AES-256-GCM ciphertext
  const enrollRes = await api('/api/v1/biometric/enroll', {
    method: 'POST',
    token: student1Token,
    body: { embeddings: frames, qualityMetrics: { avgBrightness: 75, avgSharpness: 60 } }
  });
  assert.equal(enrollRes.status, 201);
  assert.equal(enrollRes.data.data.frameCount, 4);

  const stored = await FaceEmbedding.findOne({ studentId: student1Id }).lean();
  assert.ok(stored && stored.ciphertext && stored.salt && stored.iv && stored.authTag);

  // Student Privacy Dashboard reports 0 raw images & encrypted embedding metadata
  const privRes = await api('/api/v1/biometric/privacy', { token: student1Token });
  assert.equal(privRes.status, 200);
  assert.equal(privRes.data.data.dataHeld.rawImagesStored, 0);
  assert.equal(privRes.data.data.consent.enrolled, true);
  assert.equal(privRes.data.data.dataHeld.frameCount, 4);

  // Revoke consent -> embedding deleted immediately & unusable for check-in
  const revokeRes = await api('/api/v1/biometric/consent', {
    method: 'POST',
    token: student1Token,
    body: { consented: false }
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.data.deletedEmbedding, true);
  assert.equal(await FaceEmbedding.findOne({ studentId: student1Id }), null);

  const chal = await api('/api/v1/biometric/liveness/challenge', {
    method: 'POST',
    token: student1Token,
    body: {}
  });
  const afterRevoke = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      embedding: baseVec,
      livenessToken: chal.data.data.livenessToken,
      livenessResult: { challengeType: chal.data.data.challengeType, passed: true },
      lightingScore: 70
    }
  });
  assert.equal(afterRevoke.status, 403);
  assert.equal(afterRevoke.data.code, 'BIOMETRIC_CONSENT_REQUIRED');
});

test('3. Liveness challenge token is single-use and expiring; confidence routes to auto-verify or faculty queue', async () => {
  const baseVec = makeUnitVector(2.2);
  const ortho = makeOrthogonal(baseVec);
  const frames = [baseVec, mixVectors(baseVec, ortho, 0.99), mixVectors(baseVec, ortho, 0.985)];

  // Re-consent & enroll student 1
  await api('/api/v1/biometric/consent', {
    method: 'POST',
    token: student1Token,
    body: { consented: true }
  });
  const enr = await api('/api/v1/biometric/enroll', {
    method: 'POST',
    token: student1Token,
    body: { embeddings: frames, qualityMetrics: { avgBrightness: 80 } }
  });
  assert.equal(enr.status, 201);

  // 1) Expired liveness challenge token rejected with 410
  const expChal = await api('/api/v1/biometric/liveness/challenge', {
    method: 'POST',
    token: student1Token,
    body: {}
  });
  await LivenessChallenge.updateOne(
    { token: expChal.data.data.livenessToken },
    { $set: { expiresAt: new Date(Date.now() - 5000) } }
  );
  const expCheck = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      date: '2025-11-18',
      embedding: baseVec,
      livenessToken: expChal.data.data.livenessToken,
      livenessResult: { challengeType: expChal.data.data.challengeType, passed: true },
      lightingScore: 75
    }
  });
  assert.equal(expCheck.status, 410);
  assert.equal(expCheck.data.code, 'LIVENESS_TOKEN_EXPIRED');

  // 2) Valid liveness challenge + high confidence (>=80%) auto-verifies
  const okChal = await api('/api/v1/biometric/liveness/challenge', {
    method: 'POST',
    token: student1Token,
    body: {}
  });
  const okCheck = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      date: '2025-11-18',
      embedding: baseVec,
      livenessToken: okChal.data.data.livenessToken,
      livenessResult: { challengeType: okChal.data.data.challengeType, passed: true },
      lightingScore: 75
    }
  });
  assert.equal(okCheck.status, 200);
  assert.equal(okCheck.data.autoVerified, true);
  assert.ok(okCheck.data.confidenceScore >= 80);

  // 3) Reusing the exact same liveness token is rejected (single-use!)
  const replayCheck = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      date: '2025-11-18',
      embedding: baseVec,
      livenessToken: okChal.data.data.livenessToken,
      livenessResult: { challengeType: okChal.data.data.challengeType, passed: true },
      lightingScore: 75
    }
  });
  assert.equal(replayCheck.status, 403);
  assert.equal(replayCheck.data.code, 'LIVENESS_TOKEN_REUSED');

  // 4) Low-confidence embedding (~70%, between reviewThreshold=60 and matchThreshold=80) auto-routes to faculty queue
  const borderlineVec = mixVectors(baseVec, ortho, 0.7);
  const lowChal = await api('/api/v1/biometric/liveness/challenge', {
    method: 'POST',
    token: student1Token,
    body: {}
  });
  const lowCheck = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      date: '2025-11-19',
      embedding: borderlineVec,
      livenessToken: lowChal.data.data.livenessToken,
      livenessResult: { challengeType: lowChal.data.data.challengeType, passed: true },
      lightingScore: 75
    }
  });
  assert.equal(lowCheck.status, 202);
  assert.equal(lowCheck.data.autoVerified, false);
  assert.equal(lowCheck.data.routedToFacultyQueue, true);
  const queuedDoc = await BiometricCheckin.findById(lowCheck.data.data._id).lean();
  assert.equal(queuedDoc.status, 'Pending');

  // 5) Quality/lighting check & retry-limit fallback safeguards
  const dimRes = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      embedding: baseVec,
      lightingScore: 10
    }
  });
  assert.equal(dimRes.status, 400);
  assert.equal(dimRes.data.code, 'POOR_LIGHTING_QUALITY');

  const retryLimitRes = await api('/api/v1/biometric/checkin', {
    method: 'POST',
    token: student1Token,
    body: {
      subjectId,
      embedding: baseVec,
      attemptNumber: 5,
      lightingScore: 80
    }
  });
  assert.equal(retryLimitRes.status, 429);
  assert.equal(retryLimitRes.data.code, 'RETRY_LIMIT_EXCEEDED');
  assert.ok(retryLimitRes.data.fallbackModes.includes('QR'));
});

test('4. Classroom Face Kiosk (1:N match + offline sync), campus threshold config, accessibility & CSP', async () => {
  // Enroll student 2 with a distinct face embedding
  const s2Vec = makeUnitVector(4.4);
  const s2Ortho = makeOrthogonal(s2Vec);
  await api('/api/v1/biometric/consent', {
    method: 'POST',
    token: student2Token,
    body: { consented: true, accessibilityExempt: false }
  });
  const enr2 = await api('/api/v1/biometric/enroll', {
    method: 'POST',
    token: student2Token,
    body: {
      embeddings: [s2Vec, mixVectors(s2Vec, s2Ortho, 0.99), mixVectors(s2Vec, s2Ortho, 0.985)],
      qualityMetrics: { avgBrightness: 70 }
    }
  });
  assert.equal(enr2.status, 201);

  // HoD updates campus matching threshold
  const cfgRes = await api('/api/v1/biometric/config', {
    method: 'PUT',
    token: hodToken,
    body: { matchThreshold: 82, reviewThreshold: 62, maxRetryAttempts: 4 }
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.data.data.matchThreshold, 82);

  // Kiosk issues liveness challenge & identifies Student 2 via 1:N embedding match (no USN supplied!)
  const kioskChal = await api('/api/v1/biometric/liveness/challenge', {
    method: 'POST',
    token: teacherToken,
    body: { mode: 'kiosk' }
  });
  assert.equal(kioskChal.status, 201);

  const kioskScan = await api('/api/v1/biometric/kiosk/checkin', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId,
      date: '2025-11-20',
      embedding: s2Vec,
      livenessToken: kioskChal.data.data.livenessToken,
      livenessResult: { challengeType: kioskChal.data.data.challengeType, passed: true },
      lightingScore: 76
    }
  });
  assert.equal(kioskScan.status, 200);
  assert.equal(kioskScan.data.autoVerified, true);
  assert.equal(kioskScan.data.student.usn, '1MS21CS002');

  // Offline Kiosk sync endpoint works with embedding-only payload
  const syncRes = await api('/api/v1/biometric/kiosk/offline-sync', {
    method: 'POST',
    token: teacherToken,
    body: {
      checkins: [
        {
          subjectId,
          date: '2025-11-21',
          embedding: s2Vec,
          livenessPassed: true,
          challengeType: 'smile'
        }
      ]
    }
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.synced.length, 1);
  assert.equal(syncRes.data.synced[0].usn, '1MS21CS002');

  // Verify strict CSP & scoped Permissions-Policy on face-kiosk.html & privacy.html
  for (const page of ['/face-kiosk.html', '/privacy.html']) {
    const pageRes = await api(page);
    assert.equal(pageRes.status, 200);
    const csp = pageRes.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net"));
    assert.ok(pageRes.headers.get('permissions-policy').includes('camera=(self)'));
    assert.equal(
      /<script(?![^>]*\bsrc=)[^>]*>/i.test(pageRes.data),
      false,
      `${page} must have zero inline scripts`
    );
    assert.equal(
      /\bonclick\s*=/i.test(pageRes.data),
      false,
      `${page} must have zero onclick handlers`
    );
  }
});
