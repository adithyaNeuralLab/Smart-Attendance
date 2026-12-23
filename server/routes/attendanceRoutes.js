const express = require('express');
const router = express.Router();
const {
  saveAttendanceSession,
  getAttendanceSessions,
  getSessionById,
  checkExistingSession,
  updateSessionRecords,
  deleteSession
} = require('../controllers/attendanceController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const { idempotencyMiddleware } = require('../middleware/idempotency');

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get('/check', checkExistingSession);
router.post('/mark', idempotencyMiddleware('attendance:mark'), saveAttendanceSession);

router.route('/sessions')
  .post(idempotencyMiddleware('attendance:sessions'), saveAttendanceSession)
  .get(getAttendanceSessions);

router.route('/sessions/:id')
  .all(validateObjectIdParam('id'))
  .get(getSessionById)
  .put(updateSessionRecords)
  .delete(deleteSession);

module.exports = router;
