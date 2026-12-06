const express = require('express');
const router = express.Router();
const {
  issueRealtimeTicket,
  streamRealtimeEvents,
  getMyNotifications,
  markNotificationRead,
  broadcastAnnouncement
} = require('../controllers/notificationController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

// SSE stream authenticated via short-lived single-use ticket
router.get('/stream', streamRealtimeEvents);

router.use(protect);
router.post('/ticket', issueRealtimeTicket);
router.get('/my', getMyNotifications);
router.put('/:id/read', validateObjectIdParam('id'), markNotificationRead);
router.post('/broadcast', requireTeacherOrAdmin, broadcastAnnouncement);

module.exports = router;
