process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_analytics_exports_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const Student = require('../server/models/Student');
const ReportTemplate = require('../server/models/ReportTemplate');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const {
  buildCalendarHeatmap,
  buildWeekdayPeriodMatrix,
  buildCohortTrends,
  buildOperationalDashboards,
  forecastNextWeekClassSize
} = require('../server/utils/analyticsLabEngine');
const {
  sanitizeExportCell,
  generateBrandedXlsxReport,
  generateBrandedPdfReport
} = require('../server/services/reportExportEngine');

let mongod;
let server;
let baseUrl;
let adminToken;
let hodToken;
let studentToken;

async function api(urlPath, { method = 'GET', token, body, binary = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  if (binary) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, data: buf };
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { dbName: 'smart_attendance_analytics_exports_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, hodLogin, stuLogin] = await Promise.all([
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@college.edu', password: 'admin123' }
    }),
    api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'hod.cse@college.edu', password: 'hod123' }
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21CS001', password: 'student123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  hodToken = hodLogin.data.token;
  studentToken = stuLogin.data.token;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Unit: Aggregation correctness vs deterministic fixtures (heatmaps, 5 dashboards & holiday-aware forecast)', () => {
  // Fixture records for calendar heatmap
  const heatmap = buildCalendarHeatmap([
    { dateString: '2026-10-12', status: 'Present' },
    { dateString: '2026-10-12', status: 'Present' },
    { dateString: '2026-10-12', status: 'Leave' }, // excluded from eligible denominator
    { dateString: '2026-10-13', status: 'Present' },
    { dateString: '2026-10-13', status: 'Absent' }
  ]);
  assert.equal(heatmap.length, 2);
  assert.equal(heatmap[0].percentage, 100);
  assert.equal(heatmap[0].intensity, 4);
  assert.equal(heatmap[1].percentage, 50);
  assert.equal(heatmap[1].intensity, 1);

  // Fixture sessions for weekday x period matrix, punctuality, room utilization, hour-drop
  const fixtureSessions = [
    {
      dateString: '2026-10-12', // Monday
      periodNumber: 1,
      room: 'Lab-101',
      markedBy: { _id: 'f1', name: 'Prof. Alpha' },
      subjectId: { _id: 's1', subjectCode: 'CS501' },
      totalStudents: 10,
      presentCount: 6,
      absentCount: 4,
      startDelayMinutes: 10
    },
    {
      dateString: '2026-10-13', // Tuesday
      periodNumber: 3,
      room: 'Lab-101',
      markedBy: { _id: 'f1', name: 'Prof. Alpha' },
      subjectId: { _id: 's1', subjectCode: 'CS501' },
      totalStudents: 10,
      presentCount: 9,
      absentCount: 1,
      startDelayMinutes: 2
    },
    {
      dateString: '2026-10-14', // Wednesday
      periodNumber: 6,
      room: 'Room-202',
      markedBy: { _id: 'f2', name: 'Prof. Beta' },
      subjectId: { _id: 's1', subjectCode: 'CS501' },
      totalStudents: 10,
      presentCount: 5,
      absentCount: 5,
      startDelayMinutes: 0
    }
  ];

  const matrix = buildWeekdayPeriodMatrix(fixtureSessions);
  const monP1 = matrix.find((c) => c.weekday === 'Mon' && c.period === 1);
  assert.equal(monP1.percentage, 60);
  const tueP3 = matrix.find((c) => c.weekday === 'Tue' && c.period === 3);
  assert.equal(tueP3.percentage, 90);

  const trends = buildCohortTrends(fixtureSessions);
  assert.equal(trends.length, 1);
  assert.equal(trends[0].percentage, 66.67);

  const dashboards = buildOperationalDashboards({
    sessions: fixtureSessions,
    students: [
      { _id: 'st1', internalScore: 90 },
      { _id: 'st2', internalScore: 50 }
    ],
    records: [
      { studentId: 'st1', status: 'Present' },
      { studentId: 'st1', status: 'Present' },
      { studentId: 'st2', status: 'Absent' },
      { studentId: 'st2', status: 'Absent' }
    ],
    subjects: [{ _id: 's1', subjectCode: 'CS501', subjectName: 'DBMS' }],
    marks: [{ subjectId: 's1', marks: 21, absentFlag: false, assessmentId: { maxMarks: 30 } }],
    timetableSlots: [{ room: 'Lab-101', dayOfWeek: 1 }]
  });

  // Punctuality: Prof. Alpha avgDelay = (10+2)/2 = 6.0 min, 50% on-time (<=5)
  const alpha = dashboards.facultyPunctuality.find((f) => f.facultyId === 'f1');
  assert.equal(alpha.avgDelayMinutes, 6);
  assert.equal(alpha.onTimeRatePct, 50);

  // Room utilization: Lab-101 conducted 2 sessions, 15/20 = 75% occupancy
  const lab101 = dashboards.roomUtilization.find((r) => r.room === 'Lab-101');
  assert.equal(lab101.conductedSessions, 2);
  assert.equal(lab101.occupancyPct, 75);

  // Subject difficulty: avgMarks=70% => difficultyIndex=30%
  assert.equal(dashboards.subjectDifficultyVsAttendance[0].avgMarksPct, 70);
  assert.equal(dashboards.subjectDifficultyVsAttendance[0].difficultyIndex, 30);

  // Hour-drop: Mid-day 90%, First-hour 60% (drop 30%), Last-hour 50% (drop 40%)
  assert.equal(dashboards.hourDropAnalysis.firstVsMidDropPct, 30);
  assert.equal(dashboards.hourDropAnalysis.lastVsMidDropPct, 40);

  // Dropout funnel: 2 enrolled, 1 urgent (<65% & marks <60%)
  assert.equal(dashboards.dropoutFunnel.find((f) => f.stage === 'enrolled').count, 2);
  assert.equal(dashboards.dropoutFunnel.find((f) => f.stage === 'urgent').count, 1);

  // Forecast respects holiday calendar (0 expected present on holiday)
  const forecast = forecastNextWeekClassSize({
    sessions: fixtureSessions,
    timetableSlots: [
      { dayOfWeek: 1 },
      { dayOfWeek: 2 },
      { dayOfWeek: 3 },
      { dayOfWeek: 4 },
      { dayOfWeek: 5 }
    ],
    holidays: [
      {
        eventType: 'Holiday',
        title: 'Founders Day',
        startDate: '2026-10-19',
        endDate: '2026-10-19'
      }
    ],
    startDate: new Date('2026-10-18T00:00:00Z')
  });
  const holidayDay = forecast.days.find((d) => d.dateString === '2026-10-19');
  assert.equal(holidayDay.isHoliday, true);
  assert.equal(holidayDay.expectedPresent, 0);
  assert.match(holidayDay.explanation, /Founders Day/);
});

test('2. Unit & E2E: Export sanitization (ExcelJS XLSX & PDFKit PDF) + Public QR Verify Tamper Detection', async () => {
  assert.equal(sanitizeExportCell('=HYPERLINK("http://evil")'), '\'=HYPERLINK("http://evil")');
  assert.equal(sanitizeExportCell('+CMD|test'), "'+CMD|test");
  assert.equal(sanitizeExportCell('-1+1'), "'-1+1");
  assert.equal(sanitizeExportCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(sanitizeExportCell('Normal Name'), 'Normal Name');

  // Direct ExcelJS workbook check: formula payload must be neutralized inside actual XLSX cell!
  const xlsxOut = await generateBrandedXlsxReport({
    title: 'Formula Safety Probe',
    columns: [
      { header: 'USN', key: 'usn' },
      { header: 'Name', key: 'name' }
    ],
    rows: [{ usn: '1MS21CS999', name: '=HYPERLINK("http://evil.test","click")' }],
    generatedByName: 'Admin'
  });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxOut.buffer);
  const ws = wb.getWorksheet('Attendance Report');
  assert.ok(ws, 'XLSX must contain Attendance Report worksheet');
  assert.equal(
    ws.getRow(6).getCell(2).value,
    '\'=HYPERLINK("http://evil.test","click")',
    'ExcelJS cell must neutralize formula injection'
  );
  const vSheet = wb.getWorksheet('Verification');
  assert.ok(vSheet, 'XLSX must contain Verification worksheet');

  // Direct PDFKit buffer check
  const pdfOut = await generateBrandedPdfReport({
    title: 'PDF Branded Probe',
    columns: [
      { header: 'USN', key: 'usn' },
      { header: 'Name', key: 'name' }
    ],
    rows: [{ usn: '1MS21CS001', name: 'Aarav Sharma' }],
    generatedByName: 'Admin'
  });
  assert.equal(pdfOut.buffer.subarray(0, 5).toString('utf8'), '%PDF-');

  // HTTP PDF Export + Public Verification + Tamper Detection
  const httpPdf = await api('/api/v1/reports/export/pdf', { token: adminToken, binary: true });
  assert.equal(httpPdf.status, 200);
  assert.match(httpPdf.headers.get('content-type') || '', /application\/pdf/i);
  assert.equal(httpPdf.data.subarray(0, 5).toString('utf8'), '%PDF-');

  const reportId = httpPdf.headers.get('x-report-id');
  const reportHash = httpPdf.headers.get('x-report-hash');
  assert.ok(reportId && reportHash);

  // Public verification WITHOUT auth token succeeds (200)
  const validVerify = await api(`/api/v1/reports/verify/${reportId}?hash=${reportHash}`);
  assert.equal(validVerify.status, 200);
  assert.equal(validVerify.data.verified, true);
  assert.equal(validVerify.data.tampered, false);

  // Tampered hash triggers 409 tampered: true
  const tamperedVerify = await api(
    `/api/v1/reports/verify/${reportId}?hash=000000000000000000000000000000000000000000000000000000000000dead`
  );
  assert.equal(tamperedVerify.status, 409);
  assert.equal(tamperedVerify.data.verified, false);
  assert.equal(tamperedVerify.data.tampered, true);

  // Non-existent reportId returns 404
  const unknownVerify = await api('/api/v1/reports/verify/RPT-DOESNOTEXIST');
  assert.equal(unknownVerify.status, 404);

  // HTTP XLSX Export check
  const httpXlsx = await api('/api/v1/reports/export/xlsx', { token: adminToken, binary: true });
  assert.equal(httpXlsx.status, 200);
  assert.match(httpXlsx.headers.get('content-type') || '', /spreadsheetml\.sheet/i);
  assert.equal(httpXlsx.data.subarray(0, 2).toString('utf8'), 'PK');
});

test('3. E2E: Analytics Lab overview, server-side paginated drill-down, RBAC scope & NAAC/NBA register', async () => {
  // Student blocked (403)
  const stuOverview = await api('/api/v1/analytics-lab/overview', { token: studentToken });
  assert.equal(stuOverview.status, 403);

  // Overview returns heatmaps, 5 operational dashboards & 7-day forecast
  const ovRes = await api('/api/v1/analytics-lab/overview', { token: hodToken });
  assert.equal(ovRes.status, 200);
  assert.ok(ovRes.data.data.calendarHeatmap.length >= 1);
  assert.equal(ovRes.data.data.weekdayPeriodMatrix.length, 36); // 6 days x 6 periods
  assert.equal(ovRes.data.data.nextWeekForecast.days.length, 7);
  assert.ok(ovRes.data.data.dashboards.dropoutFunnel.length === 5);

  // Server-side paginated drill-down
  const page1 = await api('/api/v1/analytics-lab/drilldown?page=1&limit=5&riskStage=below_75', {
    token: hodToken
  });
  assert.equal(page1.status, 200);
  assert.equal(page1.data.pagination.page, 1);
  assert.equal(page1.data.pagination.limit, 5);
  assert.ok(page1.data.data.length <= 5);
  assert.ok(page1.data.data.every((s) => s.percentage < 75));

  // RBAC/Department scope: CSE HoD can open CSE student profile, blocked (404) from ISE student profile
  const [cseSt, iseSt] = await Promise.all([
    Student.findOne({ usn: '1MS21CS001' }).lean(),
    Student.findOne({ usn: '1MS21IS001' }).lean()
  ]);
  const cseProfile = await api(`/api/v1/analytics-lab/student-profile/${cseSt._id}`, {
    token: hodToken
  });
  assert.equal(cseProfile.status, 200);
  assert.equal(cseProfile.data.data.student.usn, '1MS21CS001');

  const iseProfileDenied = await api(`/api/v1/analytics-lab/student-profile/${iseSt._id}`, {
    token: hodToken
  });
  assert.equal(iseProfileDenied.status, 404);

  // Print-ready NAAC/NBA attendance register
  const naacRes = await api('/api/v1/analytics-lab/naac-register', { token: hodToken });
  assert.equal(naacRes.status, 200);
  assert.ok(naacRes.data.data.campus.name);
  assert.ok(naacRes.data.data.dates.length >= 1);
  assert.ok(naacRes.data.data.rows.length >= 1);
});

test('4. E2E: Scheduled PDF/XLSX Report Subscriptions + Background Job Execution + Strict CSP', async () => {
  const tpl = await ReportTemplate.findOne().lean();
  assert.ok(tpl, 'Seeded ReportTemplate must exist');

  const subRes = await api('/api/v1/analytics-lab/scheduled-reports', {
    method: 'POST',
    token: adminToken,
    body: {
      templateId: String(tpl._id),
      recipientEmail: 'hod.cse@college.edu',
      frequency: 'weekly',
      format: 'pdf'
    }
  });
  assert.equal(subRes.status, 201);
  const subId = subRes.data.data._id;

  // Trigger immediate background job dispatch
  const runRes = await api(`/api/v1/analytics-lab/scheduled-reports/${subId}/run-now`, {
    method: 'POST',
    token: adminToken,
    body: {}
  });
  assert.equal(runRes.status, 202);

  // Wait briefly for in-process job to finish and verify subscription updated with valid Report ID
  await new Promise((r) => setTimeout(r, 400));
  const listRes = await api('/api/v1/analytics-lab/scheduled-reports', { token: adminToken });
  const updatedSub = listRes.data.data.find((s) => String(s._id) === String(subId));
  assert.ok(updatedSub.lastReportId, 'Scheduled report job should populate lastReportId');

  const verifyScheduled = await api(`/api/v1/reports/verify/${updatedSub.lastReportId}`);
  assert.equal(verifyScheduled.status, 200);
  assert.equal(verifyScheduled.data.verified, true);

  // Strict CSP & lazy chart hooks on analytics-lab.html and insights.html
  for (const page of ['/analytics-lab.html', '/insights.html']) {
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
