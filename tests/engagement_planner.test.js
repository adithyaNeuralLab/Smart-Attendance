process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_engagement_planner_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const StudentBadge = require('../server/models/StudentBadge');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const {
  computeAttendanceStreaks,
  evaluateStudentBadges,
  simulateWhatIfSubject,
  buildRecoveryPlan
} = require('../server/utils/engagementMath');

let mongod;
let server;
let baseUrl;
let adminToken;
let highStudentToken;
let lowStudentToken;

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
    instance: { dbName: 'smart_attendance_engagement_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, highLogin, lowLogin] = await Promise.all([
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS020', password: 'student123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  highStudentToken = highLogin.data.token;
  lowStudentToken = lowLogin.data.token;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Unit: Projection math reuses attendanceMath (planned absences, approved leave exclusion, recovery X of Y & holidays)', () => {
  // Base: 14 Present, 6 Absent => 70%
  // Planned: 0 absences, 2 approved leaves (excluded!), 8 remaining classes, target 75%
  // Need (14 + x) / (20 + 6) >= 0.75 => 14 + x >= 19.5 => x >= 6 of 6 remaining classes
  const sim = simulateWhatIfSubject({
    present: 14,
    absent: 6,
    leave: 0,
    plannedAbsences: 0,
    plannedLeaves: 2,
    remainingClasses: 8,
    targetPct: 75
  });
  assert.equal(sim.current.percentage, 70);
  assert.equal(sim.projected.percentage, 70, 'Approved leaves must not reduce percentage');
  assert.equal(sim.remainingClasses, 6);
  assert.equal(sim.requiredFromRemaining, 6);
  assert.equal(sim.achievable, true);
  assert.ok(sim.recoverySummary.includes('Attend next 6 of 6'));

  // Safe bunk scenario: 18 Present, 2 Absent => 90%, planned 1 absence => 18/21 = 85.71%
  const safeSim = simulateWhatIfSubject({
    present: 18,
    absent: 2,
    plannedAbsences: 1,
    remainingClasses: 8,
    targetPct: 75
  });
  assert.equal(safeSim.projected.percentage, 85.71);
  assert.equal(safeSim.isEligible, true);
  assert.equal(safeSim.safeBunkMargin, 3);

  // Recovery plan merges timetable + working days + skips holidays
  const plan = buildRecoveryPlan({
    subjects: [
      {
        subjectId: 'sub1',
        subjectCode: 'CS501',
        subjectName: 'DBMS',
        present: 6,
        absent: 4,
        leave: 0
      }
    ],
    timetableSlots: [
      {
        subjectId: { _id: 'sub1', subjectCode: 'CS501', subjectName: 'DBMS' },
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        room: 'A-301'
      },
      {
        subjectId: { _id: 'sub1', subjectCode: 'CS501', subjectName: 'DBMS' },
        dayOfWeek: 3,
        startTime: '09:00',
        endTime: '10:00',
        room: 'A-301'
      }
    ],
    holidays: [{ title: 'Midterm Break', startDate: '2026-01-05', endDate: '2026-01-05' }],
    startDate: new Date('2026-01-05T00:00:00Z'), // Monday holiday!
    horizonDays: 14
  });
  assert.equal(plan.skippedHolidays, 1);
  assert.equal(plan.subjectPlans[0].scheduledRemaining, 3); // 4 Mon/Wed in 14d minus 1 Monday holiday = 3
  assert.equal(
    plan.upcomingSchedule.some((s) => s.dateString === '2026-01-05'),
    false
  );
});

test('2. Unit: Streaks with approved-leave freeze and all 5 badge rules', () => {
  // Streak freeze: Present, Present, Leave (freeze!), Present => 3 streak, 1 freeze
  const streakRecs = [
    { dateString: '2026-01-01', status: 'Present' },
    { dateString: '2026-01-02', status: 'Present' },
    { dateString: '2026-01-03', status: 'Leave' },
    { dateString: '2026-01-04', status: 'Present' },
    { dateString: '2026-01-05', status: 'Present' },
    { dateString: '2026-01-06', status: 'Present' }
  ];
  const streaks = computeAttendanceStreaks(streakRecs);
  assert.equal(streaks.currentClassStreak, 5);
  assert.equal(streaks.bestClassStreak, 5);
  assert.equal(streaks.currentDayStreak, 5);
  assert.ok(streaks.streakFreezesUsed >= 1);

  // Badge rules: Comeback Kid (dipped <75% then recovered >=75%) + Perfect Week + Early Bird + Zero Proxy Flags
  const comebackRecs = [
    { dateString: '2026-01-01', status: 'Absent', subjectId: 'subEarly' },
    { dateString: '2026-01-02', status: 'Absent', subjectId: 'subEarly' },
    { dateString: '2026-01-03', status: 'Present', subjectId: 'subEarly' },
    { dateString: '2026-01-04', status: 'Present', subjectId: 'subEarly' }, // 50% (<75%)
    { dateString: '2026-01-05', status: 'Present', subjectId: 'subEarly' },
    { dateString: '2026-01-06', status: 'Present', subjectId: 'subEarly' },
    { dateString: '2026-01-07', status: 'Present', subjectId: 'subEarly' },
    { dateString: '2026-01-08', status: 'Present', subjectId: 'subEarly' },
    { dateString: '2026-01-09', status: 'Present', subjectId: 'subEarly' } // 7/9 = 77.78%
  ];
  const earnedCodes = evaluateStudentBadges({
    recordsAsc: comebackRecs,
    fraudAlertsCount: 0,
    earlySubjectIds: new Set(['subEarly'])
  }).map((b) => b.code);

  assert.ok(earnedCodes.includes('perfect_week'));
  assert.ok(earnedCodes.includes('comeback_kid'));
  assert.ok(earnedCodes.includes('early_bird'));
  assert.ok(earnedCodes.includes('zero_proxy_flags'));

  // Zero Proxy Flags withheld when fraudAlertsCount > 0; 90% Club awarded when >= 90%
  const highRecs = Array.from({ length: 10 }, (_, idx) => ({
    dateString: `2026-02-${String(idx + 1).padStart(2, '0')}`,
    status: 'Present',
    subjectId: 'sub1'
  }));
  const flaggedCodes = evaluateStudentBadges({
    recordsAsc: highRecs,
    fraudAlertsCount: 1
  }).map((b) => b.code);
  assert.ok(flaggedCodes.includes('ninety_club'));
  assert.equal(flaggedCodes.includes('zero_proxy_flags'), false);
});

test('3. E2E: Opt-in leaderboard privacy (anonymized alias, non-opted-in hidden, low performers never shamed)', async () => {
  // High student 1MS21CS001 is seeded as opted-in with anonymizedAlias=true, displayAlias='CampusAce'
  const board1 = await api('/api/v1/engagement/leaderboard', { token: highStudentToken });
  assert.equal(board1.status, 200);
  const selfEntry = board1.data.data.find((r) => r.isSelf);
  assert.ok(selfEntry, 'Opted-in high student should appear');
  assert.equal(selfEntry.displayName, 'CampusAce');
  assert.equal(selfEntry.isAnonymized, true);
  assert.equal(
    JSON.stringify(selfEntry).includes('1MS21CS001'),
    false,
    'USN must never leak on anonymized leaderboard'
  );

  // Critical low-attendance student 1MS21CS020 opts in -> STILL never shamed publicly (<75% excluded)
  await api('/api/v1/engagement/preferences', {
    method: 'PUT',
    token: lowStudentToken,
    body: { leaderboardOptIn: true, anonymizedAlias: false }
  });
  const board2 = await api('/api/v1/engagement/leaderboard', { token: highStudentToken });
  assert.equal(board2.status, 200);
  assert.ok(
    board2.data.data.every((r) => r.attendancePercentage >= 75),
    'Leaderboard must never shame <75% students'
  );

  // Opting out immediately removes student from leaderboard
  await api('/api/v1/engagement/preferences', {
    method: 'PUT',
    token: highStudentToken,
    body: { leaderboardOptIn: false }
  });
  const board3 = await api('/api/v1/engagement/leaderboard', { token: highStudentToken });
  assert.equal(
    board3.data.data.some((r) => r.isSelf),
    false,
    'Opted-out student must not appear on leaderboard'
  );
});

test('4. E2E: What-If Planner, personal goals + off-track reminder, recovery plan, badge job, zero-PII recap & CSP', async () => {
  const meRes = await api('/api/v1/engagement/me', { token: highStudentToken });
  assert.equal(meRes.status, 200);
  assert.ok(meRes.data.data.streaks);
  assert.equal(meRes.data.data.badges.length, 5);
  assert.ok(meRes.data.data.goals.length > 0);
  assert.equal(meRes.data.data.weeklyRecap.containsPII, false);

  const firstSubj = meRes.data.data.goals[0];

  // Set ambitious personal goal (99%) on low student -> triggers off-track reminder notification
  const goalRes = await api(`/api/v1/engagement/goals/${firstSubj.subjectId}`, {
    method: 'PUT',
    token: lowStudentToken,
    body: { targetPercentage: 95, reminderEnabled: true }
  });
  assert.equal(goalRes.status, 200);
  assert.equal(goalRes.data.data.targetPercentage, 95);
  assert.equal(goalRes.data.reminderDispatched, true);

  // What-If simulation
  const wiRes = await api('/api/v1/engagement/what-if', {
    method: 'POST',
    token: highStudentToken,
    body: {
      horizonDays: 28,
      scenarios: [
        {
          subjectId: firstSubj.subjectId,
          plannedAbsences: 2,
          plannedLeaves: 1,
          targetPercentage: 75
        }
      ]
    }
  });
  assert.equal(wiRes.status, 200);
  const simItem = wiRes.data.data.find((d) => d.subjectId === firstSubj.subjectId);
  assert.ok(simItem && typeof simItem.projected.percentage === 'number');
  assert.ok(simItem.recoverySummary.length > 0);

  // Recovery plan merges timetable + working days + holidays
  const recPlan = await api('/api/v1/engagement/recovery-plan?days=28', { token: lowStudentToken });
  assert.equal(recPlan.status, 200);
  assert.ok(recPlan.data.data.workingDaysRemaining > 0);
  assert.ok(recPlan.data.data.holidays.length >= 1);

  // Weekly recap contains zero PII (no USN, no email)
  const recapRes = await api('/api/v1/engagement/weekly-recap?notify=true', {
    token: highStudentToken
  });
  assert.equal(recapRes.status, 200);
  assert.equal(recapRes.data.data.containsPII, false);
  const recapJson = JSON.stringify(recapRes.data.data);
  assert.equal(recapJson.includes('1MS21CS001'), false);
  assert.equal(recapJson.includes('@college.edu'), false);

  // Rule-based badge awarding background job completes via job queue
  const jobTrig = await api('/api/v1/jobs/trigger', {
    method: 'POST',
    token: adminToken,
    body: { name: 'badges.award', payload: { sendReminders: false } }
  });
  assert.equal(jobTrig.status, 202);
  const finishedJob = await jobQueue.waitForJobRun(jobTrig.data.data._id, 8000);
  assert.equal(finishedJob.status, 'completed');
  assert.ok(finishedJob.result.evaluatedCount > 0);
  assert.ok((await StudentBadge.countDocuments()) > 0);

  // Verify planner.html and updated student-dashboard.html satisfy strict CSP
  for (const page of ['/planner.html', '/student-dashboard.html']) {
    const pRes = await api(page);
    assert.equal(pRes.status, 200);
    const csp = pRes.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net"));
    assert.equal(
      /<script(?![^>]*\bsrc=)[^>]*>/i.test(pRes.data),
      false,
      `${page} must have zero inline scripts`
    );
    assert.equal(
      /\bonclick\s*=/i.test(pRes.data),
      false,
      `${page} must have zero onclick handlers`
    );
  }
  const dashRes = await api('/student-dashboard.html');
  assert.ok(
    dashRes.data.includes('studentEngagementHub'),
    'student-dashboard.html must contain engagement section'
  );
});
