const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const JobRun = require('../models/JobRun');
const { isValidObjectId, isValidDateString } = require('../middleware/validate');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { toCsv } = require('../utils/csvExporter');
const jobQueue = require('../services/jobQueue');
const { JOB_NAMES, REPORT_EXPORT_DIR } = require('../services/jobProcessors');
const {
  generateBrandedXlsxReport,
  generateBrandedPdfReport,
  verifyReportIntegrity
} = require('../services/reportExportEngine');

async function computeReportDataset({
  department,
  semester,
  section,
  subjectId,
  startDate,
  endDate
}) {
  const studentFilter = {};
  if (department && typeof department === 'string') studentFilter.department = department.trim();
  if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
    studentFilter.semester = Number(semester);
  }
  if (section && typeof section === 'string') studentFilter.section = section.trim().toUpperCase();

  const students = await Student.find(studentFilter).select('-passwordHash').sort({ usn: 1 });
  const studentIds = students.map((s) => s._id);

  const recordMatch = { studentId: { $in: studentIds } };
  if (subjectId) {
    recordMatch.subjectId = new mongoose.Types.ObjectId(String(subjectId));
  }
  if (startDate || endDate) {
    recordMatch.dateString = {};
    if (startDate && isValidDateString(String(startDate)))
      recordMatch.dateString.$gte = String(startDate).trim();
    if (endDate && isValidDateString(String(endDate)))
      recordMatch.dateString.$lte = String(endDate).trim();
    if (Object.keys(recordMatch.dateString).length === 0) delete recordMatch.dateString;
  }

  const recordAggregates = await AttendanceRecord.aggregate([
    { $match: recordMatch },
    {
      $group: {
        _id: '$studentId',
        present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
        absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
        leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
      }
    }
  ]);

  const map = {};
  recordAggregates.forEach((r) => {
    map[r._id.toString()] = r;
  });

  const rows = students.map((st) => {
    const r = map[st._id.toString()] || { present: 0, absent: 0, leave: 0 };
    const eligible = r.present + r.absent;
    const pct = calculatePercentage(r.present, r.absent);
    return {
      _id: st._id,
      usn: st.usn,
      name: st.name,
      email: st.email,
      department: st.department,
      semester: st.semester,
      section: st.section,
      eligibleClasses: eligible,
      present: r.present,
      absent: r.absent,
      leave: r.leave,
      percentage: pct,
      status: getAttendanceStatus(pct),
      examEligible: pct >= 75 || eligible === 0
    };
  });

  return rows;
}

// @desc    Get institutional summary report (students, subjects, departments)
// @route   GET /api/reports/summary
// @access  Private (Teacher or Admin)
exports.getReportSummary = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId, startDate, endDate } = req.query;

    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    const studentsReport = await computeReportDataset({
      department,
      semester,
      section,
      subjectId,
      startDate,
      endDate
    });

    const subjectFilter = {};
    if (department) subjectFilter.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      subjectFilter.semester = Number(semester);
    }
    if (section) subjectFilter.section = section.trim().toUpperCase();
    if (subjectId) subjectFilter._id = subjectId;

    const subjects = await Subject.find(subjectFilter)
      .populate('teacherId', 'name email')
      .sort({ subjectCode: 1 });
    const subjectIds = subjects.map((s) => s._id);

    const sessionCounts = await AttendanceSession.aggregate([
      { $match: { subjectId: { $in: subjectIds } } },
      {
        $group: {
          _id: '$subjectId',
          sessions: { $sum: 1 },
          totalPresent: { $sum: '$presentCount' },
          totalAbsent: { $sum: '$absentCount' },
          totalLeave: { $sum: '$leaveCount' }
        }
      }
    ]);

    const subjMap = {};
    sessionCounts.forEach((sc) => {
      subjMap[sc._id.toString()] = sc;
    });

    const subjectSummary = subjects.map((s) => {
      const sc = subjMap[s._id.toString()] || {
        sessions: 0,
        totalPresent: 0,
        totalAbsent: 0,
        totalLeave: 0
      };
      const pct = calculatePercentage(sc.totalPresent, sc.totalAbsent);
      return {
        _id: s._id,
        subjectCode: s.subjectCode,
        subjectName: s.subjectName,
        department: s.department,
        semester: s.semester,
        section: s.section,
        teacherName: s.teacherId ? s.teacherId.name : 'Unassigned',
        sessionsCount: sc.sessions,
        totalPresent: sc.totalPresent,
        totalAbsent: sc.totalAbsent,
        totalLeave: sc.totalLeave,
        averagePercentage: pct
      };
    });

    const totalStudents = studentsReport.length;
    const eligibleStudents = studentsReport.filter(
      (s) => s.percentage >= 75 && s.eligibleClasses > 0
    ).length;
    const defaultersCount = studentsReport.filter(
      (s) => s.percentage < 75 && s.eligibleClasses > 0
    ).length;
    const counted = studentsReport.filter((s) => s.eligibleClasses > 0);
    const overallAvg =
      counted.length > 0
        ? Number((counted.reduce((acc, s) => acc + s.percentage, 0) / counted.length).toFixed(2))
        : 0;

    res.status(200).json({
      success: true,
      generatedAt: new Date().toISOString(),
      overview: {
        totalStudents,
        eligibleStudents,
        defaultersCount,
        overallAveragePercentage: overallAvg,
        totalSubjects: subjectSummary.length
      },
      subjectSummary,
      students: studentsReport
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Export filtered attendance report as formula-safe CSV
// @route   GET /api/reports/export/csv
// @access  Private (Teacher or Admin)
exports.exportCsvReport = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId, startDate, endDate, onlyLow } = req.query;

    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    let rowsData = await computeReportDataset({
      department,
      semester,
      section,
      subjectId,
      startDate,
      endDate
    });

    if (onlyLow === 'true') {
      rowsData = rowsData.filter((r) => r.percentage < 75 && r.eligibleClasses > 0);
    }

    const headers = [
      'USN',
      'Student Name',
      'Email',
      'Department',
      'Semester',
      'Section',
      'Eligible Classes',
      'Present',
      'Absent',
      'Approved Leave',
      'Attendance %',
      'Standing',
      'Exam Eligibility'
    ];

    const csvRows = rowsData.map((r) => [
      r.usn,
      r.name,
      r.email,
      r.department,
      r.semester,
      r.section,
      r.eligibleClasses,
      r.present,
      r.absent,
      r.leave,
      `${r.percentage}%`,
      r.status,
      r.examEligible ? 'Eligible (>=75%)' : 'At Risk (<75%)'
    ]);

    const csvString = toCsv(headers, csvRows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filePrefix = onlyLow === 'true' ? 'low-attendance-defaulters' : 'attendance-report';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filePrefix}-${dateStamp}.csv"`);
    res.status(200).send(csvString);
  } catch (err) {
    next(err);
  }
};

// @desc    Enqueue an asynchronous report CSV export job (off the request path)
// @route   POST /api/v1/reports/export/async
// @access  Private (Teacher or Admin)
exports.enqueueAsyncReportExport = async (req, res, next) => {
  try {
    const {
      department,
      semester,
      section,
      subjectId,
      startDate,
      endDate,
      onlyLow = false
    } = req.body || {};

    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    const { jobRun } = await jobQueue.enqueue(
      JOB_NAMES.REPORT_EXPORT,
      {
        department,
        semester,
        section,
        subjectId,
        startDate,
        endDate,
        onlyLow,
        campusId: req.user.campusId || null
      },
      {
        triggeredBy: req.user._id,
        triggeredByName: req.user.name,
        campusId: req.user.campusId || null
      }
    );

    res.status(202).json({
      success: true,
      message: 'Report export queued for background generation.',
      data: jobRun
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Download a completed background CSV report export
// @route   GET /api/v1/reports/export/jobs/:jobRunId/download
// @access  Private (Teacher or Admin)
exports.downloadAsyncReportExport = async (req, res, next) => {
  try {
    const run = await JobRun.findById(req.params.jobRunId).lean();
    if (!run || run.name !== JOB_NAMES.REPORT_EXPORT) {
      return res.status(404).json({ success: false, message: 'Report export job not found.' });
    }
    if (run.status !== 'completed' || !run.result?.filename) {
      return res.status(409).json({
        success: false,
        message: `Report export is currently '${run.status}' and not ready for download.`
      });
    }

    const safeFile = path.basename(run.result.filename);
    const fullPath = path.join(REPORT_EXPORT_DIR, safeFile);
    if (!fs.existsSync(fullPath)) {
      return res
        .status(404)
        .json({ success: false, message: 'Generated CSV file is no longer available on disk.' });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
};

const BRANDED_REPORT_COLUMNS = [
  { header: 'USN', key: 'usn', width: 16, pdfWidth: 82 },
  { header: 'Student Name', key: 'name', width: 24, pdfWidth: 115 },
  { header: 'Department', key: 'department', width: 26, pdfWidth: 130 },
  { header: 'Sem', key: 'semester', width: 8, pdfWidth: 35 },
  { header: 'Sec', key: 'section', width: 8, pdfWidth: 35 },
  { header: 'Eligible', key: 'eligibleClasses', width: 10, pdfWidth: 48 },
  { header: 'Present', key: 'present', width: 10, pdfWidth: 48 },
  { header: 'Absent', key: 'absent', width: 10, pdfWidth: 48 },
  { header: 'Leave', key: 'leave', width: 10, pdfWidth: 42 },
  { header: 'Attendance %', key: 'percentageLabel', width: 14, pdfWidth: 68 },
  { header: 'Status', key: 'status', width: 16, pdfWidth: 90 }
];

// @desc    Export campus-branded, formula-safe XLSX workbook (ExcelJS) with Verification sheet
// @route   GET /api/v1/reports/export/xlsx
// @access  Private (Teacher or Admin)
exports.exportXlsxReport = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId, startDate, endDate, onlyLow } = req.query;
    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    let rowsData = await computeReportDataset({
      department,
      semester,
      section,
      subjectId,
      startDate,
      endDate
    });
    if (onlyLow === 'true') {
      rowsData = rowsData.filter((r) => r.percentage < 75 && r.eligibleClasses > 0);
    }
    const formatted = rowsData.map((r) => ({ ...r, percentageLabel: `${r.percentage}%` }));
    const basePublicUrl = `${req.protocol}://${req.get('host')}`;

    const out = await generateBrandedXlsxReport({
      title:
        onlyLow === 'true' ? 'Low-Attendance Defaulters Report' : 'Institutional Attendance Report',
      columns: BRANDED_REPORT_COLUMNS,
      rows: formatted,
      campusId: req.user.campusId || null,
      filters: { department, semester, section, subjectId, startDate, endDate, onlyLow },
      generatedBy: req.user._id,
      generatedByName: req.user.name,
      basePublicUrl
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="attendance-report-${out.reportId}.xlsx"`
    );
    res.setHeader('X-Report-Id', out.reportId);
    res.setHeader('X-Report-Hash', out.payloadHash);
    res.setHeader('X-Report-Verify-Url', out.verifyPath);
    res.status(200).send(out.buffer);
  } catch (err) {
    next(err);
  }
};

// @desc    Export campus-branded PDF (PDFKit) with headers/footers, page numbers & QR verification stamp
// @route   GET /api/v1/reports/export/pdf
// @access  Private (Teacher or Admin)
exports.exportPdfReport = async (req, res, next) => {
  try {
    const { department, semester, section, subjectId, startDate, endDate, onlyLow } = req.query;
    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    let rowsData = await computeReportDataset({
      department,
      semester,
      section,
      subjectId,
      startDate,
      endDate
    });
    if (onlyLow === 'true') {
      rowsData = rowsData.filter((r) => r.percentage < 75 && r.eligibleClasses > 0);
    }
    const formatted = rowsData.map((r) => ({ ...r, percentageLabel: `${r.percentage}%` }));
    const basePublicUrl = `${req.protocol}://${req.get('host')}`;

    const out = await generateBrandedPdfReport({
      title:
        onlyLow === 'true' ? 'Low-Attendance Defaulters Report' : 'Institutional Attendance Report',
      columns: BRANDED_REPORT_COLUMNS,
      rows: formatted,
      campusId: req.user.campusId || null,
      filters: { department, semester, section, subjectId, startDate, endDate, onlyLow },
      generatedBy: req.user._id,
      generatedByName: req.user.name,
      basePublicUrl
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="attendance-report-${out.reportId}.pdf"`
    );
    res.setHeader('X-Report-Id', out.reportId);
    res.setHeader('X-Report-Hash', out.payloadHash);
    res.setHeader('X-Report-Verify-Url', out.verifyPath);
    res.status(200).send(out.buffer);
  } catch (err) {
    next(err);
  }
};

// @desc    Public QR Report Authenticity & Tamper Detection Verification Endpoint
// @route   GET /api/v1/reports/verify/:reportId
// @access  Public
exports.verifyExportedReport = async (req, res, next) => {
  try {
    const result = await verifyReportIntegrity(req.params.reportId, req.query.hash || '');
    const statusCode = !result.found ? 404 : result.tampered ? 409 : 200;
    res.status(statusCode).json({
      success: result.verified,
      ...result
    });
  } catch (err) {
    next(err);
  }
};
