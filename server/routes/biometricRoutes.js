const express = require('express');
const router = express.Router();
const {
  getStudentPrivacyDashboard,
  updateConsentAndAccessibility,
  enrollFaceEmbedding,
  deleteFaceEnrollment,
  issueLivenessChallenge,
  faceMatchCheckin,
  kioskFaceCheckin,
  syncOfflineKioskCheckins,
  getBiometricConfig,
  updateBiometricConfig
} = require('../controllers/biometricController');
const {
  protect,
  requireStudent,
  requireTeacherOrAdmin,
  requireHoDOrAdmin
} = require('../middleware/authMiddleware');

router.use(protect);

// Student Privacy Dashboard, Consent, Enrollment & Deletion
router.get('/privacy', requireStudent, getStudentPrivacyDashboard);
router.post('/consent', requireStudent, updateConsentAndAccessibility);
router.post('/enroll', requireStudent, enrollFaceEmbedding);
router.delete('/enrollment', requireStudent, deleteFaceEnrollment);

// Single-Use Expiring Liveness Challenge (Student or Faculty Kiosk)
router.post('/liveness/challenge', issueLivenessChallenge);

// On-Device Face Matching Check-In (Student & Classroom Tablet Kiosk Mode)
router.post('/checkin', requireStudent, faceMatchCheckin);
router.post('/kiosk/checkin', requireTeacherOrAdmin, kioskFaceCheckin);
router.post('/kiosk/offline-sync', requireTeacherOrAdmin, syncOfflineKioskCheckins);

// Per-Campus Face Matching Threshold Configuration
router.get('/config', getBiometricConfig);
router.put('/config', requireHoDOrAdmin, updateBiometricConfig);

module.exports = router;
