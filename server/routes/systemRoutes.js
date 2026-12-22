const express = require('express');
const router = express.Router();
const { getSystemInfo } = require('../controllers/systemController');
const { protect, requireAdmin } = require('../middleware/authMiddleware');

router.get('/info', protect, requireAdmin, getSystemInfo);

module.exports = router;
