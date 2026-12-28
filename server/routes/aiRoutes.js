const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const env = require('../config/env');
const {
  protect,
  requireAdmin,
  requireHoDOrAdmin,
  requireTeacherOrAdmin
} = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const aiController = require('../controllers/aiController');

// Dedicated rate limiter for AI Assistant endpoints
const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 200 : env.AI_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'AI_RATE_LIMIT_EXCEEDED',
    message: 'Too many AI Assistant requests. Please wait a few minutes before trying again.'
  }
});

router.use(protect);

// Natural-Language Tool-Calling Assistant (All Authenticated Roles — tool access enforced per role)
router.get('/assistant/tools', aiController.getAssistantCapabilities);
router.post('/assistant/chat', aiRateLimiter, aiController.assistantChat);

// Auto-Generated Narrative Summaries
router.get('/summaries/hod-weekly', requireHoDOrAdmin, aiController.getWeeklyHodBrief);
router.post(
  '/summaries/counselling-draft',
  requireTeacherOrAdmin,
  aiController.createCounsellingDraft
);

// Admin Model Lab (Logistic Regression Trainer, Metrics & Comparison vs Rule-Based Engine)
router.get('/model-lab/models', requireAdmin, aiController.listModelLabVersions);
router.post('/model-lab/train', requireAdmin, aiController.trainModelLabLogisticRegression);
router.post(
  '/model-lab/models/:id/activate',
  requireAdmin,
  validateObjectIdParam('id'),
  aiController.activateModelVersion
);

// AI Privacy & External-LLM PII Policy (Admin)
router.get('/policy', requireAdmin, aiController.getAiPolicy);
router.put('/policy', requireAdmin, aiController.updateAiPolicy);

module.exports = router;
