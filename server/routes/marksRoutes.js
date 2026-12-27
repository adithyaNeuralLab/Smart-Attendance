const express = require('express');
const router = express.Router();
const {
  getAssessments,
  createAssessment,
  getAssessmentGrid,
  saveAssessmentMarks,
  lockAssessment,
  unlockAssessment,
  getGradeScale,
  updateGradeScale,
  getMyMarksAndGpa,
  simulateCgpa,
  getAttendanceMarksCorrelation,
  getCoPoReport,
  exportMarksCsv
} = require('../controllers/marksController');
const {
  protect,
  requireStudent,
  requireTeacherOrAdmin,
  requireHoDOrAdmin,
  requireAdmin
} = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

// Student-only personal marks, anonymized rank band & SGPA/CGPA calculator
router.get('/student/me', requireStudent, getMyMarksAndGpa);
router.post('/student/cgpa-simulate', requireStudent, simulateCgpa);

// Campus Grade Scale
router.get('/grade-scale', getGradeScale);
router.put('/grade-scale', requireHoDOrAdmin, updateGradeScale);

// Faculty / HoD / Admin Assessments & Marks Grid
router.get('/assessments', requireTeacherOrAdmin, getAssessments);
router.post('/assessments', requireTeacherOrAdmin, createAssessment);
router.get(
  '/assessments/:id/grid',
  validateObjectIdParam('id'),
  requireTeacherOrAdmin,
  getAssessmentGrid
);
router.put(
  '/assessments/:id/entries',
  validateObjectIdParam('id'),
  requireTeacherOrAdmin,
  saveAssessmentMarks
);
router.post(
  '/assessments/:id/lock',
  validateObjectIdParam('id'),
  requireHoDOrAdmin,
  lockAssessment
);
router.post('/assessments/:id/unlock', validateObjectIdParam('id'), requireAdmin, unlockAssessment);

// Correlation Analytics & NBA/NAAC CO/PO Reporting + Formula-Safe CSV Export
router.get('/correlation', requireTeacherOrAdmin, getAttendanceMarksCorrelation);
router.get('/co-po', requireTeacherOrAdmin, getCoPoReport);
router.get('/export/csv', requireTeacherOrAdmin, exportMarksCsv);

module.exports = router;
