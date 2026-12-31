const express = require('express');
const router = express.Router();
const { getSystemInfo, executeBatchRequests } = require('../controllers/systemController');
const { protect, requireAdmin } = require('../middleware/authMiddleware');

router.get('/info', protect, requireAdmin, getSystemInfo);
router.post('/batch', protect, executeBatchRequests);

module.exports = router;
