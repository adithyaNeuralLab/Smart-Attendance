const express = require('express');
const router = express.Router();
const {
  getDashboardData,
  getStudentAnalytics,
  getLowAttendanceAlerts
} = require('../controllers/analyticsController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { cacheResponse } = require('../services/cacheService');

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get('/dashboard', cacheResponse({ prefix: 'analytics:dashboard', ttlSeconds: 60 }), getDashboardData);
router.get('/students', cacheResponse({ prefix: 'analytics:students', ttlSeconds: 60 }), getStudentAnalytics);
router.get('/low-attendance', cacheResponse({ prefix: 'analytics:low', ttlSeconds: 60 }), getLowAttendanceAlerts);

module.exports = router;
