const express = require('express');
const router = express.Router();
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const { cacheResponse } = require('../services/cacheService');
const ctrl = require('../controllers/analyticsLabController');

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get(
  '/overview',
  cacheResponse({ prefix: 'analytics-lab:overview', ttlSeconds: 45 }),
  ctrl.getAnalyticsLabOverview
);
router.get('/drilldown', ctrl.getDrilldownStudents);
router.get(
  '/student-profile/:studentId',
  validateObjectIdParam('studentId'),
  ctrl.getDrilldownStudentProfile
);
router.get('/naac-register', ctrl.getNaacNbaRegister);

// Scheduled Report Subscriptions (Saved ReportTemplate -> PDF/XLSX Email Jobs)
router.get('/scheduled-reports', ctrl.listScheduledReports);
router.post('/scheduled-reports', ctrl.createScheduledReport);
router.delete('/scheduled-reports/:id', validateObjectIdParam('id'), ctrl.deleteScheduledReport);
router.post(
  '/scheduled-reports/:id/run-now',
  validateObjectIdParam('id'),
  ctrl.runScheduledReportNow
);

module.exports = router;
