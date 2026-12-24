const express = require('express');
const router = express.Router();
const {
  getFraudAlerts,
  getFraudAlertById,
  reviewFraudAlert,
  getFraudSettings,
  updateFraudSettings,
  getPendingDeviceRequests,
  reviewDeviceRequest
} = require('../controllers/fraudController');
const {
  protect,
  requireTeacherOrAdmin,
  requireHoDOrAdmin
} = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

// Fraud Alerts Queue (Faculty / HoD / Coordinator / Admin)
router.get('/alerts', requireTeacherOrAdmin, getFraudAlerts);
router.get('/alerts/:id', validateObjectIdParam('id'), requireTeacherOrAdmin, getFraudAlertById);
router.put(
  '/alerts/:id/review',
  validateObjectIdParam('id'),
  requireTeacherOrAdmin,
  reviewFraudAlert
);

// Configurable Anti-Proxy Thresholds & Policy
router.get('/settings', requireTeacherOrAdmin, getFraudSettings);
router.put('/settings', requireHoDOrAdmin, updateFraudSettings);

// Student Device Binding Approval Queue (Faculty / HoD / Admin)
router.get('/device-requests', requireTeacherOrAdmin, getPendingDeviceRequests);
router.put(
  '/device-requests/:studentId/review',
  validateObjectIdParam('studentId'),
  requireTeacherOrAdmin,
  reviewDeviceRequest
);

module.exports = router;
