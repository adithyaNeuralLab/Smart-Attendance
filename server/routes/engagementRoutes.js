const express = require('express');
const router = express.Router();
const {
  getMyEngagement,
  updateEngagementPreferences,
  getSectionLeaderboard,
  simulateWhatIf,
  getMyGoals,
  upsertSubjectGoal,
  getRecoveryPlan,
  getWeeklyRecap
} = require('../controllers/engagementController');
const { protect, requireStudent } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

// Student Engagement Hub, Preferences, What-If Planner, Goals, Recovery Plan & Weekly Recap
router.get('/me', requireStudent, getMyEngagement);
router.put('/preferences', requireStudent, updateEngagementPreferences);
router.post('/what-if', requireStudent, simulateWhatIf);
router.get('/goals', requireStudent, getMyGoals);
router.put(
  '/goals/:subjectId',
  requireStudent,
  validateObjectIdParam('subjectId'),
  upsertSubjectGoal
);
router.get('/recovery-plan', requireStudent, getRecoveryPlan);
router.get('/weekly-recap', requireStudent, getWeeklyRecap);

// Opt-In Section Leaderboard (accessible to Student or Staff)
router.get('/leaderboard', getSectionLeaderboard);

module.exports = router;
