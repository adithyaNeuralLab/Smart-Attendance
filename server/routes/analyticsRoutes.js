const express = require('express');
const router = express.Router();
const {
  getDashboardData,
  getStudentAnalytics,
  getLowAttendanceAlerts
} = require('../controllers/analyticsController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get('/dashboard', getDashboardData);
router.get('/students', getStudentAnalytics);
router.get('/low-attendance', getLowAttendanceAlerts);

module.exports = router;
