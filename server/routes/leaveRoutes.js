const express = require('express');
const router = express.Router();
const {
  applyLeave,
  getMyLeaves,
  getAllLeaves,
  reviewLeave,
  downloadAttachment
} = require('../controllers/leaveController');
const { protect, requireStudent, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const { idempotencyMiddleware } = require('../middleware/idempotency');

router.use(protect);

router.post('/', requireStudent, idempotencyMiddleware('leaves:create'), applyLeave);
router.get('/my', requireStudent, getMyLeaves);
router.get('/', requireTeacherOrAdmin, getAllLeaves);
router.put('/:id/review', validateObjectIdParam('id'), requireTeacherOrAdmin, reviewLeave);
router.get('/:id/attachment', validateObjectIdParam('id'), downloadAttachment);

module.exports = router;
