const express = require('express');
const router = express.Router();
const {
  getCampuses,
  createCampus,
  getEligibilityRules,
  createEligibilityRule,
  deleteEligibilityRule,
  getRoles,
  updateRolePermissions,
  executeBulkOperation,
  createArchiveSnapshot,
  getArchives,
  getStudentTranscript,
  getReportTemplates,
  saveReportTemplate,
  deleteReportTemplate,
  getBackups,
  createEncryptedBackup,
  restoreEncryptedBackup,
  getAttendanceDigests
} = require('../controllers/governanceController');
const { protect, requireAdmin, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

// Campuses
router.get('/campuses', requireTeacherOrAdmin, getCampuses);
router.post('/campuses', requireAdmin, createCampus);

// Eligibility Rules
router.get('/eligibility-rules', requireTeacherOrAdmin, getEligibilityRules);
router.post('/eligibility-rules', requireAdmin, createEligibilityRule);
router.delete('/eligibility-rules/:id', validateObjectIdParam('id'), requireAdmin, deleteEligibilityRule);

// Role & Permission Matrix
router.get('/roles', requireAdmin, getRoles);
router.put('/roles', requireAdmin, updateRolePermissions);

// Bulk Academic Operations
router.post('/bulk-operations', requireAdmin, executeBulkOperation);

// Archives & Transcripts
router.get('/archives', requireTeacherOrAdmin, getArchives);
router.post('/archives', requireAdmin, createArchiveSnapshot);
router.get('/transcript/:studentId', validateObjectIdParam('studentId'), getStudentTranscript);

// Custom Report Templates
router.get('/report-templates', requireTeacherOrAdmin, getReportTemplates);
router.post('/report-templates', requireTeacherOrAdmin, saveReportTemplate);
router.delete('/report-templates/:id', validateObjectIdParam('id'), requireTeacherOrAdmin, deleteReportTemplate);

// Encrypted Backup & Restore
router.get('/backups', requireAdmin, getBackups);
router.post('/backups', requireAdmin, createEncryptedBackup);
router.post('/backups/:id/restore', validateObjectIdParam('id'), requireAdmin, restoreEncryptedBackup);

// Automated Daily/Weekly Summaries
router.get('/digests', requireTeacherOrAdmin, getAttendanceDigests);

module.exports = router;
