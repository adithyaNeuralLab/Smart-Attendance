const express = require('express');
const router = express.Router();
const { getParentDashboard } = require('../controllers/parentController');
const { protect, requireParent } = require('../middleware/authMiddleware');

router.use(protect);
router.use(requireParent);

router.get('/dashboard', getParentDashboard);

module.exports = router;
