const express = require('express');
const router = express.Router();
const { getAuditLogs } = require('../controllers/auditController');
const { protect, requireAdmin } = require('../middleware/authMiddleware');

router.use(protect);
router.use(requireAdmin);

router.get('/', getAuditLogs);

module.exports = router;
