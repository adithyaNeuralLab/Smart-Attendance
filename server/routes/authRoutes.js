const express = require('express');
const router = express.Router();
const {
  login,
  studentLogin,
  getStudentDashboardData,
  logout,
  getMe,
  setupAdmin,
  changePassword,
  updateProfile
} = require('../controllers/authController');
const { protect, requireStudent } = require('../middleware/authMiddleware');
const { authLimiter } = require('../middleware/security');

router.post('/login', authLimiter, login);
router.post('/teacher-login', authLimiter, login);
router.post('/student-login', authLimiter, studentLogin);
router.post('/setup-admin', authLimiter, setupAdmin);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.put('/change-password', protect, changePassword);
router.put('/profile', protect, updateProfile);
router.get('/student-dashboard', protect, requireStudent, getStudentDashboardData);

module.exports = router;
