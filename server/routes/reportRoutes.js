const express = require('express');
const router = express.Router();
const {
  getReportSummary,
  exportCsvReport,
  exportXlsxReport,
  exportPdfReport,
  verifyExportedReport,
  enqueueAsyncReportExport,
  downloadAsyncReportExport
} = require('../controllers/reportController');
const { protect, requireTeacherOrAdmin } = require('../middleware/authMiddleware');
const { validateObjectIdParam } = require('../middleware/validate');
const { cacheResponse } = require('../services/cacheService');

// Public cryptographic verification endpoint linked from PDF/XLSX QR verification stamps
router.get('/verify/:reportId', verifyExportedReport);

router.use(protect);
router.use(requireTeacherOrAdmin);

router.get(
  '/summary',
  cacheResponse({ prefix: 'reports:summary', ttlSeconds: 60 }),
  getReportSummary
);
router.get('/export/csv', exportCsvReport);
router.get('/export/xlsx', exportXlsxReport);
router.get('/export/pdf', exportPdfReport);
router.post('/export/async', enqueueAsyncReportExport);
router.get(
  '/export/jobs/:jobRunId/download',
  validateObjectIdParam('jobRunId'),
  downloadAsyncReportExport
);

module.exports = router;
