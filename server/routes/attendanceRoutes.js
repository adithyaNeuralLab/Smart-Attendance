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

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get('/check', checkExistingSession);

router.route('/sessions')
  .post(saveAttendanceSession)
  .get(getAttendanceSessions);

router.route('/sessions/:id')
  .all(validateObjectIdParam('id'))
  .get(getSessionById)
  .put(updateSessionRecords)
  .delete(deleteSession);

module.exports = router;
