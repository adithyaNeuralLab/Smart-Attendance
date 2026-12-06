const express = require('express');
const router = express.Router();
const {
  applyLeave,
  getMyLeaves,
  getAllLeaves,
  reviewLeave
} = require('../controllers/leaveController');
const { protect, requireStudent, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);

// Student endpoints
router.post('/', requireStudent, applyLeave);
router.get('/my', requireStudent, getMyLeaves);

// Teacher & Admin endpoints
router.get('/', requireTeacherOrAdmin, getAllLeaves);
router.put('/:id/review', validateObjectIdParam('id'), requireTeacherOrAdmin, reviewLeave);

module.exports = router;
