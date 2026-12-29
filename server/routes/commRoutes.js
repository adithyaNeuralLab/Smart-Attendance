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
const comm = require('../controllers/commController');

const messagingRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 200 : env.MSG_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'MSG_RATE_LIMIT_EXCEEDED',
    message: 'Too many messages sent. Please wait before sending more messages.'
  }
});

router.use(protect);

// 1. Targeted Announcements
router.get('/announcements', comm.listAnnouncements);
router.post('/announcements', requireTeacherOrAdmin, comm.createAnnouncement);
router.get(
  '/announcements/:id/attachment',
  validateObjectIdParam('id'),
  comm.downloadAnnouncementAttachment
);
router.post('/announcements/:id/read', validateObjectIdParam('id'), comm.markAnnouncementRead);
router.post(
  '/announcements/:id/acknowledge',
  validateObjectIdParam('id'),
  comm.acknowledgeAnnouncement
);

// 2. Two-Way Messaging + HoD Moderation
router.get('/threads/directory', comm.listMessageDirectory);
router.get('/threads', comm.listThreads);
router.post('/threads', messagingRateLimiter, comm.createThread);
router.post(
  '/threads/:id/messages',
  messagingRateLimiter,
  validateObjectIdParam('id'),
  comm.replyToThread
);
router.post(
  '/threads/:id/moderate',
  requireHoDOrAdmin,
  validateObjectIdParam('id'),
  comm.moderateThread
);

// 3. Parent-Teacher Meeting (PTM) Scheduler + .ics Export
router.get('/ptm/slots', comm.listPtmSlots);
router.post('/ptm/slots', requireTeacherOrAdmin, comm.createPtmSlot);
router.post('/ptm/slots/:id/book', validateObjectIdParam('id'), comm.bookPtmSlot);
router.get('/ptm/slots/:id/ics', validateObjectIdParam('id'), comm.downloadPtmIcs);
router.post(
  '/ptm/slots/:id/remind',
  requireTeacherOrAdmin,
  validateObjectIdParam('id'),
  comm.sendPtmReminder
);

// 4. Real Web Push (VAPID)
router.get('/push/vapid-public-key', comm.getVapidKey);
router.get('/push/subscriptions', comm.listMyPushSubscriptions);
router.post('/push/subscribe', comm.subscribePush);
router.delete('/push/subscriptions/:id', validateObjectIdParam('id'), comm.unsubscribePush);
router.post('/push/test', comm.sendTestPush);

// 5. Notification Preference Center
router.get('/preferences', comm.getMyPreferences);
router.put('/preferences', comm.updateMyPreferences);

// 6. Admin Template Manager (Email / SMS / WhatsApp + India DLT)
router.get('/templates', requireAdmin, comm.listTemplates);
router.post('/templates', requireAdmin, comm.createOrUpdateTemplate);
router.put(
  '/templates/:id',
  requireAdmin,
  validateObjectIdParam('id'),
  comm.createOrUpdateTemplate
);
router.post('/templates/preview', requireAdmin, comm.previewTemplate);

module.exports = router;
