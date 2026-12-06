const express = require('express');
const router = express.Router();
const {
  getTimetable,
  getTodaySchedule,
  createTimetableSlot,
  deleteTimetableSlot,
  getCalendarEvents,
  createCalendarEvent,
  deleteCalendarEvent,
  getSubstitutions,
  createSubstitution,
  updateSubstitutionStatus
} = require('../controllers/timetableController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

router.get('/', getTimetable);
router.get('/today', getTodaySchedule);
router.post('/', requireTeacherOrAdmin, createTimetableSlot);
router.delete('/:id', validateObjectIdParam('id'), requireTeacherOrAdmin, deleteTimetableSlot);

router.get('/calendar', getCalendarEvents);
router.post('/calendar', requireTeacherOrAdmin, createCalendarEvent);
router.delete('/calendar/:id', validateObjectIdParam('id'), requireTeacherOrAdmin, deleteCalendarEvent);

router.get('/substitutions', requireTeacherOrAdmin, getSubstitutions);
router.post('/substitutions', requireTeacherOrAdmin, createSubstitution);
router.put('/substitutions/:id', validateObjectIdParam('id'), requireTeacherOrAdmin, updateSubstitutionStatus);

module.exports = router;
