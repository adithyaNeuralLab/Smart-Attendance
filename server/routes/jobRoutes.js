const express = require('express');
const router = express.Router();
const {
  getJobRuns,
  getJobRunById,
  triggerJob,
  rerunJob,
  getSchedules,
  updateSchedule,
  runScheduleNow,
  getCacheStats,
  flushCache
} = require('../controllers/jobController');
const { protect, requireAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');

router.use(protect);
router.use(requireAdmin);

router.get('/', getJobRuns);
router.post('/trigger', triggerJob);

router.get('/schedules', getSchedules);
router.put('/schedules/:key', updateSchedule);
router.post('/schedules/:key/run', runScheduleNow);

router.get('/cache/stats', getCacheStats);
router.post('/cache/flush', flushCache);

router.get('/:id', validateObjectIdParam('id'), getJobRunById);
router.post('/:id/rerun', validateObjectIdParam('id'), rerunJob);

module.exports = router;
