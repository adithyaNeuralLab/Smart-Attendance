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
const { cacheResponse } = require('../services/cacheService');

router.use(protect);

router.get('/ai-predictions', requireTeacherOrAdmin, cacheResponse({ prefix: 'insights:predictions', ttlSeconds: 120 }), getAiPredictions);
router.get('/anomalies', requireTeacherOrAdmin, cacheResponse({ prefix: 'insights:anomalies', ttlSeconds: 120 }), getAnomalies);
router.get('/engagement-risk', requireTeacherOrAdmin, cacheResponse({ prefix: 'insights:engagement', ttlSeconds: 120 }), getEngagementRisk);
router.post('/counselling', requireTeacherOrAdmin, addCounsellingNote);
router.get('/counselling/:studentId', requireTeacherOrAdmin, getStudentCounsellingNotes);
router.get('/comparative', requireTeacherOrAdmin, cacheResponse({ prefix: 'insights:comparative', ttlSeconds: 120 }), getComparativeAnalytics);
router.get('/hod-portal', requireHoDOrAdmin, getHodPortalData);
router.get('/institutional', requireTeacherOrAdmin, cacheResponse({ prefix: 'insights:institutional', ttlSeconds: 120 }), getInstitutionalInsights);

module.exports = router;
