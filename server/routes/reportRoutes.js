const express = require('express');
const router = express.Router();
const {
  getReportSummary,
  exportCsvReport
} = require('../controllers/reportController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get('/summary', getReportSummary);
router.get('/export/csv', exportCsvReport);

module.exports = router;
