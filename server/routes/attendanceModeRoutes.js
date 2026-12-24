const express = require('express');
const router = express.Router();
const {
  generateQrSession,
  rotateQrSession,
  scanQrAttendance,
  rfidTapCheckin,
  updateBiometricConsent,
  submitBiometricCheckin,
  getBiometricQueue,
  verifyBiometricCheckin,
  syncOfflineSessions,
  signAttendanceRegister,
  requestCorrection,
  getCorrections,
  reviewCorrection
} = require('../controllers/attendanceModeController');
const { protect, requireStudent, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const { idempotencyMiddleware } = require('../middleware/idempotency');

router.use(protect);

// QR + Rotating HMAC Nonces + Proximity Challenge + GPS/Geofencing
router.post('/qr/generate', requireTeacherOrAdmin, generateQrSession);
router.post('/qr/:tokenId/rotate', requireTeacherOrAdmin, rotateQrSession);
router.post('/qr/scan', requireStudent, scanQrAttendance);

// NFC / RFID Smart ID
router.post('/rfid/tap', requireTeacherOrAdmin, rfidTapCheckin);

// Biometric / Face Recognition (consent-gated)
router.post('/biometric/consent', requireStudent, updateBiometricConsent);
router.post('/biometric/checkin', requireStudent, submitBiometricCheckin);
router.get('/biometric/queue', requireTeacherOrAdmin, getBiometricQueue);
router.put('/biometric/:id/verify', validateObjectIdParam('id'), requireTeacherOrAdmin, verifyBiometricCheckin);

// Offline Sync & Digital Register Signing
router.post('/offline-sync', requireTeacherOrAdmin, idempotencyMiddleware('attendance:offline-sync'), syncOfflineSessions);
router.post('/sessions/:id/sign', validateObjectIdParam('id'), requireTeacherOrAdmin, signAttendanceRegister);

// Attendance Corrections
router.post('/corrections', requireStudent, requestCorrection);
router.get('/corrections', getCorrections);
router.put('/corrections/:id/review', validateObjectIdParam('id'), requireTeacherOrAdmin, reviewCorrection);

module.exports = router;
