const express = require('express');
const router = express.Router();
const {
  getAiPredictions,
  getAnomalies,
  getEngagementRisk,
  addCounsellingNote,
  getStudentCounsellingNotes,
  getComparativeAnalytics,
  getHodPortalData,
  getInstitutionalInsights
} = require('../controllers/insightsController');
const { protect, requireTeacherOrAdmin, requireHoDOrAdmin } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/ai-predictions', requireTeacherOrAdmin, getAiPredictions);
router.get('/anomalies', requireTeacherOrAdmin, getAnomalies);
router.get('/engagement-risk', requireTeacherOrAdmin, getEngagementRisk);
router.post('/counselling', requireTeacherOrAdmin, addCounsellingNote);
router.get('/counselling/:studentId', requireTeacherOrAdmin, getStudentCounsellingNotes);
router.get('/comparative', requireTeacherOrAdmin, getComparativeAnalytics);
router.get('/hod-portal', requireHoDOrAdmin, getHodPortalData);
router.get('/institutional', requireTeacherOrAdmin, getInstitutionalInsights);

module.exports = router;
