const express = require('express');
const { getApiHealth } = require('../controllers/systemController');
const { AppError, ERROR_CODES } = require('../utils/AppError');

const authRoutes = require('./authRoutes');
const studentRoutes = require('./studentRoutes');
const teacherRoutes = require('./teacherRoutes');
const subjectRoutes = require('./subjectRoutes');
const attendanceRoutes = require('./attendanceRoutes');
const attendanceModeRoutes = require('./attendanceModeRoutes');
const analyticsRoutes = require('./analyticsRoutes');
const reportRoutes = require('./reportRoutes');
const leaveRoutes = require('./leaveRoutes');
const auditRoutes = require('./auditRoutes');
const timetableRoutes = require('./timetableRoutes');
const insightsRoutes = require('./insightsRoutes');
const governanceRoutes = require('./governanceRoutes');
const parentRoutes = require('./parentRoutes');
const notificationRoutes = require('./notificationRoutes');
const systemRoutes = require('./systemRoutes');
const jobRoutes = require('./jobRoutes');
const fraudRoutes = require('./fraudRoutes');
const biometricRoutes = require('./biometricRoutes');
const engagementRoutes = require('./engagementRoutes');
const marksRoutes = require('./marksRoutes');
const aiRoutes = require('./aiRoutes');
const commRoutes = require('./commRoutes');
const analyticsLabRoutes = require('./analyticsLabRoutes');
const webauthnRoutes = require('./webauthnRoutes');
const { registerAllJobProcessors } = require('../services/jobProcessors');

registerAllJobProcessors();

const ROUTE_MOUNTS = [
  { prefix: '/auth', router: authRoutes, tag: 'Auth' },
  { prefix: '/students', router: studentRoutes, tag: 'Students' },
  { prefix: '/teachers', router: teacherRoutes, tag: 'Teachers' },
  { prefix: '/subjects', router: subjectRoutes, tag: 'Subjects' },
  { prefix: '/attendance', router: attendanceRoutes, tag: 'Attendance' },
  { prefix: '/attendance-modes', router: attendanceModeRoutes, tag: 'Attendance Modes' },
  { prefix: '/analytics', router: analyticsRoutes, tag: 'Analytics' },
  { prefix: '/reports', router: reportRoutes, tag: 'Reports' },
  { prefix: '/leaves', router: leaveRoutes, tag: 'Leaves' },
  { prefix: '/audit', router: auditRoutes, tag: 'Audit' },
  { prefix: '/timetable', router: timetableRoutes, tag: 'Timetable' },
  { prefix: '/insights', router: insightsRoutes, tag: 'Insights' },
  { prefix: '/governance', router: governanceRoutes, tag: 'Governance' },
  { prefix: '/parent', router: parentRoutes, tag: 'Parent' },
  { prefix: '/notifications', router: notificationRoutes, tag: 'Notifications' },
  { prefix: '/realtime', router: notificationRoutes, tag: 'Notifications' },
  { prefix: '/system', router: systemRoutes, tag: 'System' },
  { prefix: '/jobs', router: jobRoutes, tag: 'Jobs' },
  { prefix: '/fraud', router: fraudRoutes, tag: 'Anti-Proxy & Fraud' },
  { prefix: '/biometric', router: biometricRoutes, tag: 'On-Device Biometrics' },
  { prefix: '/engagement', router: engagementRoutes, tag: 'Student Engagement' },
  { prefix: '/marks', router: marksRoutes, tag: 'Marks & Assessments' },
  { prefix: '/ai', router: aiRoutes, tag: 'AI Assistant & Model Lab' },
  { prefix: '/comm', router: commRoutes, tag: 'Communications, Push & i18n' },
  { prefix: '/analytics-lab', router: analyticsLabRoutes, tag: 'Analytics Lab & NAAC Register' },
  { prefix: '/webauthn', router: webauthnRoutes, tag: 'WebAuthn & Passkeys' }
];

const createApiRouter = () => {
  const router = express.Router();

  router.get('/health', getApiHealth);

  for (const mount of ROUTE_MOUNTS) {
    router.use(mount.prefix, mount.router);
  }

  router.use((req, res, next) => {
    next(AppError.fromDefinition(ERROR_CODES.ROUTE_NOT_FOUND));
  });

  return router;
};

module.exports = {
  createApiRouter,
  ROUTE_MOUNTS
};
