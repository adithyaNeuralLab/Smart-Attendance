process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_suite_communications_i18n_ephemeral_secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/app');
const { seedData } = require('../server/scripts/seed');
const NotificationLog = require('../server/models/NotificationLog');
const AuditLog = require('../server/models/AuditLog');
const jobQueue = require('../server/services/jobQueue');
const cacheService = require('../server/services/cacheService');
const { deliverNotificationNow } = require('../server/services/notificationService');
const {
  matchesAnnouncementTarget,
  filterMessageContent,
  evaluateOfficeHours,
  isWithinQuietHours,
  generatePtmIcs,
  renderNotificationTemplate
} = require('../server/utils/commUtils');
const { tServer, resolveLocale } = require('../server/utils/serverI18n');

let mongod;
let server;
let baseUrl;
let adminToken;
let hodToken;
let teacherToken;
let cseStudentToken;
let iseStudentToken;
let parentToken;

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
    instance: { dbName: 'smart_attendance_comm_i18n_test' }
  });
  await mongoose.connect(mongod.getUri());
  await seedData(false);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [adminLogin, hodLogin, teacherLogin, cseStu, iseStu, parentLogin] = await Promise.all([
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
    }),
    api('/api/v1/auth/student-login', {
      method: 'POST',
      body: { usn: '1MS21IS001', password: 'student123' }
    }),
    api('/api/v1/auth/parent-login', {
      method: 'POST',
      body: { email: 'parent.aarav@college.edu', password: 'parent123' }
    })
  ]);

  adminToken = adminLogin.data.token;
  hodToken = hodLogin.data.token;
  teacherToken = teacherLogin.data.token;
  cseStudentToken = cseStu.data.token;
  iseStudentToken = iseStu.data.token;
  parentToken = parentLogin.data.token;
});

test.after(async () => {
  await jobQueue.shutdownJobQueue();
  await cacheService.shutdownCache();
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Unit: Announcement targeting rules, Quiet Hours, Profanity filter, Office Hours, ICS & Locale fallback', () => {
  // Targeting rules (campus, expiry, dept, semester, section, subject)
  const ann = {
    campusId: 'c1',
    targetRoles: ['student', 'parent'],
    targetDepartment: 'Computer Science & Engineering',
    targetSemester: 5,
    targetSection: 'A',
    targetSubjectId: 'sub1',
    expiresAt: new Date(Date.now() + 3600000)
  };
  assert.equal(
    matchesAnnouncementTarget(ann, {
      role: 'student',
      campusId: 'c1',
      department: 'Computer Science & Engineering',
      semester: 5,
      section: 'A',
      subjectIds: ['sub1', 'sub2']
    }),
    true
  );
  assert.equal(
    matchesAnnouncementTarget(ann, {
      role: 'student',
      campusId: 'c2', // wrong campus
      department: 'Computer Science & Engineering',
      semester: 5,
      section: 'A',
      subjectIds: ['sub1']
    }),
    false
  );
  assert.equal(
    matchesAnnouncementTarget(ann, {
      role: 'student',
      campusId: 'c1',
      department: 'Computer Science & Engineering',
      semester: 5,
      section: 'B', // wrong section
      subjectIds: ['sub1']
    }),
    false
  );
  assert.equal(
    matchesAnnouncementTarget(
      { ...ann, expiresAt: new Date(Date.now() - 60000) },
      {
        role: 'student',
        campusId: 'c1',
        department: 'Computer Science & Engineering',
        semester: 5,
        section: 'A',
        subjectIds: ['sub1']
      }
    ),
    false,
    'Expired announcements must be hidden'
  );

  // Quiet hours (overnight wrap 22:00 - 07:00 & same-day 13:00 - 15:00)
  const overnight = { enabled: true, startTime: '22:00', endTime: '07:00' };
  assert.equal(isWithinQuietHours(overnight, new Date(), '23:30'), true);
  assert.equal(isWithinQuietHours(overnight, new Date(), '02:15'), true);
  assert.equal(isWithinQuietHours(overnight, new Date(), '14:00'), false);

  const sameDay = { enabled: true, startTime: '13:00', endTime: '15:00' };
  assert.equal(isWithinQuietHours(sameDay, new Date(), '14:15'), true);
  assert.equal(isWithinQuietHours(sameDay, new Date(), '16:00'), false);
  assert.equal(
    isWithinQuietHours(
      { enabled: false, startTime: '00:00', endTime: '23:59' },
      new Date(),
      '12:00'
    ),
    false
  );

  // Profanity filter & office hours
  const filt = filterMessageContent('You are an idiot and fool!');
  assert.equal(filt.filtered, true);
  assert.ok(!filt.cleaned.toLowerCase().includes('idiot'));
  assert.ok(filt.cleaned.includes('*****'));

  const inHours = evaluateOfficeHours(
    { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 },
    new Date('2026-10-14T11:00:00')
  );
  assert.equal(inHours.withinOfficeHours, true);
  const outHours = evaluateOfficeHours(
    { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 },
    new Date('2026-10-14T21:00:00')
  );
  assert.equal(outHours.withinOfficeHours, false);

  // RFC 5545 .ics calendar output
  const ics = generatePtmIcs({
    _id: 'slot123',
    facultyName: 'Prof. Rajesh Sharma',
    department: 'CSE',
    studentName: 'Aarav Sharma',
    studentUsn: '1MS21CS001',
    dateString: '2026-10-20',
    startTime: '10:00',
    endTime: '10:30',
    mode: 'Online',
    locationOrLink: 'https://meet.college.edu/room,1;a'
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('BEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('DTSTART:20261020T100000\r\n'));
  assert.ok(ics.includes('DTEND:20261020T103000\r\n'));
  assert.ok(ics.includes('BEGIN:VALARM\r\n'));
  assert.ok(ics.includes('END:VCALENDAR\r\n'));

  // Server i18n locale fallback (en / hi / kn / unsupported -> en)
  assert.equal(resolveLocale('fr'), 'en');
  assert.equal(resolveLocale('KN'), 'kn');
  const knMsg = tServer('kn', 'notif.ptm.booked.title', { date: '2026-10-20' });
  assert.ok(knMsg.includes('2026-10-20') && knMsg.includes('ಪಿಟಿಎಂ'));
  const fallbackMsg = tServer('fr', 'notif.ptm.booked.title', { date: '2026-10-20' });
  assert.match(fallbackMsg, /PTM Slot Confirmed/i);

  // Template fallback to EN when Kannada body is empty
  const renderedFallback = renderNotificationTemplate(
    {
      channel: 'sms',
      dltTemplateId: '1107169000000000001',
      translations: {
        en: { subject: 'Alert', body: 'Hello {{student}}' },
        hi: { subject: '', body: '' },
        kn: { subject: '', body: '' }
      }
    },
    'kn',
    { student: 'Aarav' }
  );
  assert.equal(renderedFallback.locale, 'en');
  assert.equal(renderedFallback.fallbackUsed, true);
  assert.equal(renderedFallback.dltCompliant, true);
  assert.equal(renderedFallback.body, 'Hello Aarav');
});

test('2. E2E: Targeted Announcements with PDF attachment, expiry, read receipts & acknowledgement', async () => {
  const samplePdfB64 = Buffer.from(
    '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF'
  ).toString('base64');

  const createRes = await api('/api/v1/comm/announcements', {
    method: 'POST',
    token: teacherToken,
    body: {
      title: 'CSE 5A Viva Instructions',
      body: 'Bring project reports by Friday.',
      targetRoles: ['student'],
      targetDepartment: 'Computer Science & Engineering',
      targetSemester: 5,
      targetSection: 'A',
      pinned: true,
      acknowledgementRequired: true,
      attachment: {
        fileName: 'viva-guide.pdf',
        mimeType: 'application/pdf',
        base64Data: `data:application/pdf;base64,${samplePdfB64}`
      }
    }
  });
  assert.equal(createRes.status, 201);
  const annId = createRes.data.data._id;

  // CSE 5A student sees it; ISE student does NOT see it
  const [cseFeed, iseFeed] = await Promise.all([
    api('/api/v1/comm/announcements', { token: cseStudentToken }),
    api('/api/v1/comm/announcements', { token: iseStudentToken })
  ]);
  assert.ok(cseFeed.data.data.some((a) => String(a._id) === String(annId)));
  assert.ok(!iseFeed.data.data.some((a) => String(a._id) === String(annId)));

  // Mark read & acknowledge
  const readRes = await api(`/api/v1/comm/announcements/${annId}/read`, {
    method: 'POST',
    token: cseStudentToken,
    body: {}
  });
  assert.equal(readRes.status, 200);
  assert.equal(readRes.data.data.readCount, 1);

  const ackRes = await api(`/api/v1/comm/announcements/${annId}/acknowledge`, {
    method: 'POST',
    token: cseStudentToken,
    body: {}
  });
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.data.data.acknowledgedCount, 1);

  // Download safe attachment
  const dlRes = await api(`/api/v1/comm/announcements/${annId}/attachment`, {
    token: cseStudentToken
  });
  assert.equal(dlRes.status, 200);
  assert.match(dlRes.headers.get('content-type') || '', /application\/pdf/i);
});

test('3. E2E: Two-way messaging with profanity filter, faculty reply & HoD moderation', async () => {
  const dirRes = await api('/api/v1/comm/threads/directory', { token: cseStudentToken });
  const prof = dirRes.data.data.find((u) => u.email === 'prof.sharma@college.edu');
  assert.ok(prof);

  const createRes = await api('/api/v1/comm/threads', {
    method: 'POST',
    token: cseStudentToken,
    body: {
      facultyId: String(prof._id),
      subject: 'Lab attendance question',
      body: 'This schedule is stupid, please help clarify.'
    }
  });
  assert.equal(createRes.status, 201);
  const thread = createRes.data.data;
  assert.equal(thread.messages[0].filtered, true);
  assert.ok(!thread.messages[0].body.toLowerCase().includes('stupid'));

  // Faculty replies
  const replyRes = await api(`/api/v1/comm/threads/${thread._id}/messages`, {
    method: 'POST',
    token: teacherToken,
    body: { body: 'Please meet me during office hours tomorrow.' }
  });
  assert.equal(replyRes.status, 200);
  assert.equal(replyRes.data.data.messages.length, 2);

  // HoD moderates (redacts first message + closes thread)
  const modRes = await api(`/api/v1/comm/threads/${thread._id}/moderate`, {
    method: 'POST',
    token: hodToken,
    body: {
      action: 'redact_message',
      messageId: String(thread.messages[0]._id),
      moderationNote: 'Inappropriate language'
    }
  });
  assert.equal(modRes.status, 200);
  assert.match(modRes.data.data.messages[0].body, /removed by HoD moderation/i);

  const modLogs = await AuditLog.countDocuments({ action: 'MESSAGE_THREAD_MODERATED' });
  assert.ok(modLogs >= 1);
});

test('4. E2E: PTM Scheduler booking, .ics download & localized reminder notification', async () => {
  // Parent sets preferred language to Kannada ('kn')
  const prefRes = await api('/api/v1/comm/preferences', {
    method: 'PUT',
    token: parentToken,
    body: {
      language: 'kn',
      digestFrequency: 'daily',
      quietHours: { enabled: false, startTime: '22:00', endTime: '07:00' },
      channels: { inApp: true, webPush: true, email: true, sms: false, whatsapp: false }
    }
  });
  assert.equal(prefRes.status, 200);
  assert.equal(prefRes.data.data.language, 'kn');

  // Faculty publishes slot
  const pubRes = await api('/api/v1/comm/ptm/slots', {
    method: 'POST',
    token: teacherToken,
    body: {
      dateString: '2026-11-05',
      startTime: '14:00',
      endTime: '14:30',
      mode: 'Online',
      locationOrLink: 'https://meet.college.edu/ptm-101'
    }
  });
  assert.equal(pubRes.status, 201);
  const slotId = pubRes.data.data._id;

  // Parent books slot for linked ward
  const bookRes = await api(`/api/v1/comm/ptm/slots/${slotId}/book`, {
    method: 'POST',
    token: parentToken,
    body: { notes: 'Discuss IA2 preparation' }
  });
  assert.equal(bookRes.status, 200);
  assert.equal(bookRes.data.data.status, 'booked');
  assert.equal(bookRes.data.data.studentUsn, '1MS21CS001');

  // Download .ics file
  const icsRes = await api(`/api/v1/comm/ptm/slots/${slotId}/ics`, { token: parentToken });
  assert.equal(icsRes.status, 200);
  assert.match(icsRes.headers.get('content-type') || '', /text\/calendar/i);
  assert.ok(String(icsRes.data).includes('BEGIN:VCALENDAR'));
  assert.ok(String(icsRes.data).includes('DTSTART:20261105T140000'));

  // Trigger localized reminder -> verifies Kannada notification persisted in NotificationLog
  const remRes = await api(`/api/v1/comm/ptm/slots/${slotId}/remind`, {
    method: 'POST',
    token: teacherToken,
    body: {}
  });
  assert.equal(remRes.status, 200);
  const knLog = await NotificationLog.findOne({ category: 'PTM', locale: 'kn' }).lean();
  assert.ok(knLog, 'PTM reminder must be localized to parent preferred Kannada locale');
  assert.ok(knLog.title.includes('ಪಿಟಿಎಂ'));
});

test('5. E2E: Real VAPID Web Push, Quiet Hours deferral, Admin DLT Templates, Locales & Strict CSP', async () => {
  // VAPID public key + device subscription lifecycle
  const keyRes = await api('/api/v1/comm/push/vapid-public-key', { token: cseStudentToken });
  assert.equal(keyRes.status, 200);
  assert.ok(keyRes.data.data.publicKey.length > 40);

  const subRes = await api('/api/v1/comm/push/subscribe', {
    method: 'POST',
    token: cseStudentToken,
    body: {
      endpoint: 'https://push.example.test/sub/device-1',
      keys: {
        p256dh:
          'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg'
      },
      deviceLabel: 'Pixel PWA'
    }
  });
  assert.equal(subRes.status, 201);

  const testPush = await api('/api/v1/comm/push/test', {
    method: 'POST',
    token: cseStudentToken,
    body: {}
  });
  assert.equal(testPush.status, 200);
  assert.equal(testPush.data.data.delivered, 1);

  // Quiet hours defers Announcement but Security bypasses quiet hours
  await api('/api/v1/comm/preferences', {
    method: 'PUT',
    token: cseStudentToken,
    body: {
      language: 'hi',
      quietHours: { enabled: true, startTime: '22:00', endTime: '07:00' },
      channels: { inApp: true, webPush: true, email: true }
    }
  });
  const meRes = await api('/api/v1/auth/me', { token: cseStudentToken });
  const studentId = meRes.data.user.id || meRes.data.user._id;

  const deferredResult = await deliverNotificationNow({
    recipientId: studentId,
    recipientRole: 'student',
    category: 'Announcement',
    titleKey: 'notif.announcement.title',
    messageKey: 'notif.announcement.body',
    i18nVars: { title: 'Notice', author: 'Admin', snippet: 'Details' },
    quietHoursHhMmOverride: '23:15'
  });
  assert.equal(deferredResult.deferredByQuietHours, true);
  assert.equal(deferredResult.locale, 'hi');

  const securityResult = await deliverNotificationNow({
    recipientId: studentId,
    recipientRole: 'student',
    category: 'Security',
    title: 'New Login Detected',
    message: 'Security bypass test',
    quietHoursHhMmOverride: '23:15'
  });
  assert.equal(securityResult.deferredByQuietHours, false);

  // Admin Template Manager + India DLT ID validation & localized preview
  const invalidDlt = await api('/api/v1/comm/templates', {
    method: 'POST',
    token: adminToken,
    body: {
      key: 'BAD_SMS',
      name: 'Invalid DLT',
      channel: 'sms',
      dltTemplateId: 'ABC123',
      translations: { en: { subject: '', body: 'Test {{student}}' } }
    }
  });
  assert.equal(invalidDlt.status, 400);

  const previewRes = await api('/api/v1/comm/templates/preview', {
    method: 'POST',
    token: adminToken,
    body: {
      locale: 'hi',
      variables: { student: 'Aarav', subject: 'CS501', date: '2026-10-20' },
      template: {
        channel: 'sms',
        dltTemplateId: '1107169000000000001',
        translations: {
          en: { subject: 'Alert', body: '{{student}} absent in {{subject}}' },
          hi: { subject: 'अलर्ट', body: '{{student}} {{subject}} में अनुपस्थित ({{date}})' }
        }
      }
    }
  });
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.data.data.dltCompliant, true);
  assert.ok(previewRes.data.data.body.includes('अनुपस्थित'));

  // Verify EN/HI/KN locale JSON files exist & share full key parity
  const enKeys = Object.keys(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../client/locales/en.json'), 'utf8'))
  );
  const hiKeys = Object.keys(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../client/locales/hi.json'), 'utf8'))
  );
  const knKeys = Object.keys(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../client/locales/kn.json'), 'utf8'))
  );
  assert.deepEqual(hiKeys.sort(), enKeys.sort(), 'Hindi locale must cover all English keys');
  assert.deepEqual(knKeys.sort(), enKeys.sort(), 'Kannada locale must cover all English keys');

  // Verify strict CSP & zero inline scripts on new pages + SW push handler
  for (const page of ['/communications.html', '/templates.html']) {
    const res = await api(page);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') || '';
    const scriptSrc = (csp.match(/script-src[^;]*/i) || [''])[0];
    assert.ok(scriptSrc && !scriptSrc.includes("'unsafe-inline'"));
    const html = String(res.data);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
    assert.ok(!/\bonclick\s*=/i.test(html));
  }
  const swText = fs.readFileSync(path.resolve(__dirname, '../client/sw.js'), 'utf8');
  assert.ok(swText.includes("addEventListener('push'"));
  assert.ok(swText.includes("addEventListener('notificationclick'"));
});
