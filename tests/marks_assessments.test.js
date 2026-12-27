process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_marks_assessments_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const Subject = require('../server/models/Subject');
const Student = require('../server/models/Student');
const { DEFAULT_GRADE_BANDS } = require('../server/models/GradeScale');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const {
  resolveGradeFromScale,
  computeSubjectWeightedPercentage,
  computeSgpa,
  computeCgpa,
  computeRankBand,
  computePearsonCorrelation,
  computeAssessmentTrend,
  computeCoAttainmentLevel
} = require('../server/utils/marksMath');
const { predictStudentTrajectory } = require('../server/utils/predictionEngine');

let mongod;
let server;
let baseUrl;
let adminToken;
let hodToken;
let teacherToken;
let studentToken;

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
    instance: { dbName: 'smart_attendance_marks_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, hodLogin, teacherLogin, studentLogin] = await Promise.all([
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    api('/api/v1/auth/login', {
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
    })
  ]);

  adminToken = adminLogin.data.token;
  hodToken = hodLogin.data.token;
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

test('1. Unit: Grade calculation edge cases, weighted %, SGPA/CGPA, rank bands & Pearson r', () => {
  const defaultScale = { passPercentage: 40, bands: DEFAULT_GRADE_BANDS };

  // Boundary values
  assert.equal(resolveGradeFromScale(100, defaultScale).grade, 'O');
  assert.equal(resolveGradeFromScale(90, defaultScale).grade, 'O');
  assert.equal(resolveGradeFromScale(89.99, defaultScale).grade, 'A+');
  assert.equal(resolveGradeFromScale(80, defaultScale).grade, 'A+');
  assert.equal(resolveGradeFromScale(40, defaultScale).grade, 'P');
  assert.equal(resolveGradeFromScale(40, defaultScale).passed, true);
  assert.equal(resolveGradeFromScale(39.99, defaultScale).grade, 'F');
  assert.equal(resolveGradeFromScale(39.99, defaultScale).passed, false);
  assert.equal(resolveGradeFromScale(0, defaultScale).grade, 'F');

  // Out-of-bounds clamping & NaN safety
  assert.equal(resolveGradeFromScale(135, defaultScale).grade, 'O');
  assert.equal(resolveGradeFromScale(-15, defaultScale).grade, 'F');
  assert.equal(resolveGradeFromScale(Number.NaN, defaultScale).grade, 'F');

  // Unsorted custom campus scale
  const customScale = {
    passPercentage: 50,
    bands: [
      { grade: 'FAIL', minPercentage: 0, gradePoint: 0 },
      { grade: 'DIST', minPercentage: 85, gradePoint: 10 },
      { grade: 'PASS', minPercentage: 50, gradePoint: 7 }
    ]
  };
  assert.equal(resolveGradeFromScale(88, customScale).grade, 'DIST');
  assert.equal(resolveGradeFromScale(60, customScale).grade, 'PASS');
  assert.equal(resolveGradeFromScale(49.5, customScale).passed, false);

  // Weighted percentage with absentFlag=true treated as 0
  const weighted = computeSubjectWeightedPercentage([
    { marks: 27, maxMarks: 30, weight: 50, absentFlag: false }, // 90%
    { marks: 25, maxMarks: 30, weight: 50, absentFlag: true } // absent => 0%
  ]);
  assert.equal(weighted.weightedPercentage, 45);
  assert.equal(weighted.evaluatedCount, 2);

  // Zero-credit & standard SGPA / CGPA
  assert.equal(computeSgpa([]).sgpa, 0);
  const sgpaRes = computeSgpa([
    { credits: 4, gradePoint: 10 },
    { credits: 3, gradePoint: 8 }
  ]);
  assert.equal(sgpaRes.totalCredits, 7);
  assert.equal(sgpaRes.sgpa, 9.14);

  const cgpaRes = computeCgpa([
    { sgpa: 8.5, totalCredits: 20 },
    { sgpa: 9.14, totalCredits: 7 }
  ]);
  assert.equal(cgpaRes.cumulativeCredits, 27);
  assert.equal(cgpaRes.cgpa, 8.67);

  // Rank band privacy & accuracy
  const topBand = computeRankBand(95, [95, 88, 82, 76, 70, 64, 58, 52, 48, 42]);
  assert.equal(topBand.band, 'Top 10%');
  assert.equal(topBand.cohortSize, 10);

  // Pearson correlation edge cases
  assert.equal(computePearsonCorrelation([50, 60, 70, 80, 90], [50, 60, 70, 80, 90]), 1);
  assert.equal(computePearsonCorrelation([50, 60, 70, 80, 90], [90, 80, 70, 60, 50]), -1);
  assert.equal(computePearsonCorrelation([80, 80, 80], [60, 70, 80]), 0);
  assert.equal(computePearsonCorrelation([90], [90]), 0);

  // CO Attainment NBA/NAAC levels
  assert.equal(computeCoAttainmentLevel(75), 3);
  assert.equal(computeCoAttainmentLevel(62), 2);
  assert.equal(computeCoAttainmentLevel(51), 1);
  assert.equal(computeCoAttainmentLevel(40), 0);
});

test('2. Unit: Assessment trend feeds into predictionEngine risk score (Declining raises risk, Improving lowers)', () => {
  const declining = computeAssessmentTrend([
    { dateString: '2026-09-01', percentage: 82 },
    { dateString: '2026-10-01', percentage: 56 }
  ]);
  assert.equal(declining.direction, 'Declining');
  assert.equal(declining.deltaPct, -26);

  const improving = computeAssessmentTrend([
    { dateString: '2026-09-01', percentage: 55 },
    { dateString: '2026-10-01', percentage: 78 }
  ]);
  assert.equal(improving.direction, 'Improving');
  assert.equal(improving.deltaPct, 23);

  const sampleAtt = Array.from({ length: 12 }, (_, idx) => ({
    status: idx < 9 ? 'Present' : 'Absent',
    dateString: `2026-09-${String(idx + 1).padStart(2, '0')}`
  }));

  const baseline = predictStudentTrajectory(sampleAtt, 72, 75, 20, null);
  const withDecline = predictStudentTrajectory(sampleAtt, 72, 75, 20, declining);
  const withImprove = predictStudentTrajectory(sampleAtt, 72, 75, 20, improving);

  assert.ok(
    withDecline.riskScore > baseline.riskScore,
    'Declining assessment trend should increase risk score'
  );
  assert.ok(
    withImprove.riskScore < baseline.riskScore,
    'Improving assessment trend should reduce risk score'
  );
  assert.equal(withDecline.assessmentTrend.direction, 'Declining');
  assert.ok(
    withDecline.recommendations.some((r) => r.includes('Assessment marks are declining')),
    'Declining trend should generate actionable recommendation'
  );
});

test('3. E2E: Create assessment, reject marks > maxMarks, bulk paste by USN, and enforce HoD lock (423)', async () => {
  const cs501 = await Subject.findOne({ subjectCode: 'CS501' }).lean();
  assert.ok(cs501, 'CS501 subject must exist in seeded DB');

  // Create assessment as teacher with CO/PO enabled
  const createRes = await api('/api/v1/marks/assessments', {
    method: 'POST',
    token: teacherToken,
    body: {
      subjectId: String(cs501._id),
      title: 'CS501 Quiz 1',
      type: 'Quiz',
      maxMarks: 20,
      weight: 15,
      dateString: '2026-10-15',
      coPoEnabled: true,
      courseOutcomes: ['CO3'],
      programOutcomes: ['PO1', 'PO3'],
      coAttainmentTargetPct: 65
    }
  });
  assert.equal(createRes.status, 201);
  const assessmentId = createRes.data.data._id;

  // Reject marks exceeding maxMarks (> 20)
  const invalidSave = await api(`/api/v1/marks/assessments/${assessmentId}/entries`, {
    method: 'PUT',
    token: teacherToken,
    body: {
      entries: [{ usn: '1MS21CS001', marks: 25, absentFlag: false }]
    }
  });
  assert.equal(invalidSave.status, 400);
  assert.match(invalidSave.data.message, /cannot exceed maxMarks/i);

  // Bulk paste valid marks by USN (including absentFlag and formula-like remarks for CSV safety test)
  const validSave = await api(`/api/v1/marks/assessments/${assessmentId}/entries`, {
    method: 'PUT',
    token: teacherToken,
    body: {
      entries: [
        {
          usn: '1MS21CS001',
          marks: 19,
          absentFlag: false,
          remarks: '=HYPERLINK("http://evil.example","click")'
        },
        { usn: '1MS21CS002', marks: 16, absentFlag: false, remarks: '+SUM(A1:A5)' },
        { usn: '1MS21CS020', marks: 0, absentFlag: true, remarks: '@CMD' }
      ]
    }
  });
  assert.equal(validSave.status, 200);
  assert.equal(validSave.data.savedCount, 3);

  // Verify grid reflects saved marks
  const gridRes = await api(`/api/v1/marks/assessments/${assessmentId}/grid`, {
    token: teacherToken
  });
  assert.equal(gridRes.status, 200);
  const aaravRow = gridRes.data.data.rows.find((r) => r.usn === '1MS21CS001');
  assert.equal(aaravRow.marks, 19);

  // Teacher cannot lock (HoD / Admin only)
  const teacherLockAttempt = await api(`/api/v1/marks/assessments/${assessmentId}/lock`, {
    method: 'POST',
    token: teacherToken
  });
  assert.equal(teacherLockAttempt.status, 403);

  // HoD approves and locks assessment
  const hodLockRes = await api(`/api/v1/marks/assessments/${assessmentId}/lock`, {
    method: 'POST',
    token: hodToken
  });
  assert.equal(hodLockRes.status, 200);
  assert.equal(hodLockRes.data.data.locked, true);

  // Locked assessment rejects edits with 423 ASSESSMENT_LOCKED
  const editAfterLock = await api(`/api/v1/marks/assessments/${assessmentId}/entries`, {
    method: 'PUT',
    token: teacherToken,
    body: {
      entries: [{ usn: '1MS21CS001', marks: 15, absentFlag: false }]
    }
  });
  assert.equal(editAfterLock.status, 423);
  assert.equal(editAfterLock.data.code, 'ASSESSMENT_LOCKED');

  // Admin can unlock if needed
  const unlockRes = await api(`/api/v1/marks/assessments/${assessmentId}/unlock`, {
    method: 'POST',
    token: adminToken
  });
  assert.equal(unlockRes.status, 200);
  assert.equal(unlockRes.data.data.locked, false);
});

test('4. E2E: RBAC isolation — student cannot access others or staff marks endpoints, /student/me anonymizes peers', async () => {
  const assessments = await api('/api/v1/marks/assessments', { token: teacherToken });
  const firstId = assessments.data.data[0]._id;

  // Student blocked from staff/HoD routes
  const blockedEndpoints = [
    { path: '/api/v1/marks/assessments', method: 'GET' },
    { path: `/api/v1/marks/assessments/${firstId}/grid`, method: 'GET' },
    { path: `/api/v1/marks/assessments/${firstId}/entries`, method: 'PUT', body: { entries: [] } },
    { path: '/api/v1/marks/correlation', method: 'GET' },
    { path: '/api/v1/marks/co-po', method: 'GET' },
    { path: '/api/v1/marks/export/csv', method: 'GET' }
  ];

  for (const ep of blockedEndpoints) {
    const res = await api(ep.path, { method: ep.method, token: studentToken, body: ep.body });
    assert.equal(res.status, 403, `Student must receive 403 on ${ep.method} ${ep.path}`);
  }

  // Student's own marks endpoint succeeds and never leaks peer identities
  const meRes = await api('/api/v1/marks/student/me', { token: studentToken });
  assert.equal(meRes.status, 200);
  assert.ok(meRes.data.data.sgpa > 0, 'Seeded student should have computed SGPA');
  assert.ok(meRes.data.data.cgpa > 0, 'Seeded student should have computed CGPA');
  assert.ok(meRes.data.data.subjects.length >= 1);

  const firstSubj = meRes.data.data.subjects[0];
  assert.ok(firstSubj.rankBand, 'Must include anonymized rank band');
  assert.ok(typeof firstSubj.classAverage === 'number', 'Must include class average');

  // Ensure no other student's name or USN appears anywhere in payload
  const serialized = JSON.stringify(meRes.data);
  assert.ok(
    !serialized.includes('1MS21CS002'),
    'Peer USN must never appear in student marks response'
  );
  assert.ok(
    !serialized.includes('Ananya Rao'),
    'Peer name must never appear in student marks response'
  );
  assert.ok(
    !serialized.includes('1MS21CS020'),
    'Peer USN must never appear in student marks response'
  );

  // Interactive SGPA/CGPA simulator
  const simRes = await api('/api/v1/marks/student/cgpa-simulate', {
    method: 'POST',
    token: studentToken,
    body: {
      subjects: [
        { subjectCode: 'CS501', credits: 4, percentage: 92 }, // 10
        { subjectCode: 'CS502', credits: 4, percentage: 82 } // 9
      ],
      priorSemesters: [{ sgpa: 8.5, totalCredits: 20 }]
    }
  });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.data.data.sgpa, 9.5);
  assert.equal(simRes.data.data.cgpa, 8.79);
});

test('5. E2E: Attendance vs Marks correlation analytics, HoD insight, AI predictions trend & CSV injection safety', async () => {
  // Correlation analytics for HoD
  const corrRes = await api('/api/v1/marks/correlation', { token: hodToken });
  assert.equal(corrRes.status, 200);
  assert.ok(corrRes.data.data.scatterPoints.length >= 10);
  assert.ok(
    corrRes.data.data.overallCorrelationR > 0.4,
    `Expected strong positive correlation in seeded dataset, got r=${corrRes.data.data.overallCorrelationR}`
  );
  assert.ok(corrRes.data.data.subjectCorrelations.length >= 1);
  assert.match(corrRes.data.data.hodImpactInsight, /Pearson r/i);

  // AI predictions incorporate assessmentTrend
  const predRes = await api('/api/v1/insights/ai-predictions', { token: hodToken });
  assert.equal(predRes.status, 200);
  const withTrend = predRes.data.data.find((p) => p.assessmentTrend && p.assessmentTrend.direction);
  assert.ok(withTrend, 'AI predictions should include assessmentTrend from latest marks');

  // CO/PO NBA/NAAC report
  const copoRes = await api('/api/v1/marks/co-po', { token: hodToken });
  assert.equal(copoRes.status, 200);
  assert.ok(copoRes.data.data.length >= 1, 'Expected seeded CO/PO attainment rows');
  assert.ok(copoRes.data.data[0].courseOutcomes.length >= 1, 'Expected CO codes');
  assert.ok(copoRes.data.data[0].programOutcomes.length >= 1, 'Expected PO codes');

  // Formula-injection safety on Marks CSV export
  const marksCsvRes = await api('/api/v1/marks/export/csv', { token: teacherToken });
  assert.equal(marksCsvRes.status, 200);
  assert.match(marksCsvRes.headers.get('content-type') || '', /text\/csv/i);
  const csvBody = String(marksCsvRes.data);
  assert.ok(
    csvBody.includes("'=HYPERLINK"),
    'Formula beginning with = must be neutralized with leading single quote'
  );
  assert.ok(csvBody.includes("'+SUM"), 'Formula beginning with + must be neutralized');
  assert.ok(csvBody.includes("'@CMD"), 'Formula beginning with @ must be neutralized');

  // Formula-injection safety on CO/PO CSV export (inject a formula-like title to verify)
  const cs501 = await Subject.findOne({ subjectCode: 'CS501' }).lean();
  await api('/api/v1/marks/assessments', {
    method: 'POST',
    token: hodToken,
    body: {
      subjectId: String(cs501._id),
      title: '-1+1+cmd NBA Probe',
      type: 'Lab',
      maxMarks: 25,
      weight: 10,
      dateString: '2026-10-18',
      coPoEnabled: true,
      courseOutcomes: ['CO4'],
      programOutcomes: ['PO4'],
      coAttainmentTargetPct: 60
    }
  });
  const copoCsvRes = await api('/api/v1/marks/export/csv?type=copo', { token: hodToken });
  assert.equal(copoCsvRes.status, 200);
  assert.ok(
    String(copoCsvRes.data).includes("'-1+1+cmd"),
    'CO/PO CSV export must neutralize leading minus formula'
  );
});

test('6. E2E: Strict CSP compliance on marks.html, student-dashboard.html & insights.html', async () => {
  const pages = ['/marks.html', '/student-dashboard.html', '/insights.html'];
  for (const page of pages) {
    const res = await api(page);
    assert.equal(res.status, 200, `${page} must load cleanly`);
    const csp = res.headers.get('content-security-policy') || '';
    const scriptSrc = (csp.match(/script-src[^;]*/i) || [''])[0];
    assert.ok(
      scriptSrc && !scriptSrc.includes("'unsafe-inline'"),
      `CSP script-src on ${page} must not include unsafe-inline`
    );
    const html = String(res.data);
    assert.ok(
      !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html),
      `${page} must have zero inline <script> tags`
    );
    assert.ok(!/\bonclick\s*=/i.test(html), `${page} must have zero inline onclick= handlers`);
  }

  // Verify campus isolation sanity check for Student model count
  const studentCount = await Student.countDocuments();
  assert.ok(studentCount >= 35);
});
