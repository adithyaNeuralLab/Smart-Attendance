const express = require('express');
const router = express.Router();
const {
  login,
  studentLogin,
  verifyTwoFactorChallenge,
  refreshToken,
  getMySessions,
  revokeMySession,
  setupTwoFactor,
  toggleTwoFactor,
  forgotPassword,
  resetPassword,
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
router.post('/parent-login', authLimiter, login);
router.post('/student-login', authLimiter, studentLogin);
router.post('/2fa/verify', authLimiter, verifyTwoFactorChallenge);
router.post('/refresh', authLimiter, refreshToken);
router.post('/forgot-password', authLimiter, forgotPassword);
router.post('/reset-password', authLimiter, resetPassword);
router.post('/setup-admin', authLimiter, setupAdmin);
router.post('/logout', logout);

router.get('/me', protect, getMe);
router.put('/change-password', protect, changePassword);
router.put('/profile', protect, updateProfile);
router.post('/2fa/setup', protect, setupTwoFactor);
router.post('/2fa/toggle', protect, toggleTwoFactor);
router.get('/sessions', protect, getMySessions);
router.delete('/sessions/:id', protect, revokeMySession);
router.get('/student-dashboard', protect, requireStudent, getStudentDashboardData);

module.exports = router;
