const mongoose = require('mongoose');
const Campus = require('../models/Campus');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const TimetableSlot = require('../models/TimetableSlot');
const AcademicEvent = require('../models/AcademicEvent');
const MarkEntry = require('../models/MarkEntry');
const ReportTemplate = require('../models/ReportTemplate');
const ScheduledReportSubscription = require('../models/ScheduledReportSubscription');
const { AppError } = require('../utils/AppError');
const { isValidObjectId, asCleanString, escapeRegex } = require('../middleware/validate');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { predictStudentTrajectory } = require('../utils/predictionEngine');
const {
  buildCalendarHeatmap,
  buildWeekdayPeriodMatrix,
  buildCohortTrends,
  buildOperationalDashboards,
  forecastNextWeekClassSize
} = require('../utils/analyticsLabEngine');
const jobQueue = require('../services/jobQueue');
const { JOB_NAMES } = require('../services/jobProcessors');
const { recordAudit } = require('../utils/auditLogger');

function buildCampusFilter(campusId) {
  if (!campusId) return {};
  return { $or: [{ campusId }, { campusId: null }] };
}

function resolveScopedDepartment(req) {
  if (req.user.role === 'hod' && req.user.department) {
    return req.user.department;
  }
  return req.query.department ? asCleanString(String(req.query.department), 120) : '';
}

// 1. GET /api/v1/analytics-lab/overview — Heatmaps, Cohort Trends, 5 Operational Dashboards & Next-Week Forecast
exports.getAnalyticsLabOverview = async (req, res, next) => {
  try {
    const campusFilter = buildCampusFilter(req.user.campusId || null);
    const department = resolveScopedDepartment(req);
    const semester = req.query.semester ? Number(req.query.semester) : null;
    const subjectId =
      req.query.subjectId && isValidObjectId(String(req.query.subjectId))
        ? String(req.query.subjectId)
        : null;

    const studentFilter = { ...campusFilter };
    const sessionFilter = { ...campusFilter };
    const subjectFilter = {};
    const slotFilter = { ...campusFilter };

    if (department) {
      studentFilter.department = department;
      sessionFilter.department = department;
      subjectFilter.department = department;
      slotFilter.department = department;
    }
    if (Number.isFinite(semester) && semester >= 1 && semester <= 8) {
      studentFilter.semester = semester;
      sessionFilter.semester = semester;
      subjectFilter.semester = semester;
      slotFilter.semester = semester;
    }
    if (subjectId) {
      sessionFilter.subjectId = subjectId;
      subjectFilter._id = subjectId;
      slotFilter.subjectId = subjectId;
    }

    const [students, subjects, sessions, timetableSlots, holidays] = await Promise.all([
      Student.find(studentFilter).select('-passwordHash').lean(),
      Subject.find(subjectFilter).populate('teacherId', 'name').sort({ subjectCode: 1 }).lean(),
      AttendanceSession.find(sessionFilter)
        .populate('markedBy', 'name role')
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ dateString: 1 })
        .lean(),
      TimetableSlot.find(slotFilter).lean(),
      AcademicEvent.find({
        ...campusFilter,
        eventType: 'Holiday'
      }).lean()
    ]);

    const studentIds = students.map((s) => s._id);
    const recordFilter = { studentId: { $in: studentIds } };
    if (subjectId) recordFilter.subjectId = subjectId;

    const [records, marks] = await Promise.all([
      AttendanceRecord.find(recordFilter).select('studentId subjectId dateString status').lean(),
      MarkEntry.find({ studentId: { $in: studentIds } })
        .populate('assessmentId', 'maxMarks weight')
        .lean()
    ]);

    const calendarHeatmap = buildCalendarHeatmap(records);
    const weekdayPeriodMatrix = buildWeekdayPeriodMatrix(sessions);
    const cohortTrends = buildCohortTrends(sessions);
    const dashboards = buildOperationalDashboards({
      sessions,
      students,
      records,
      subjects,
      marks,
      timetableSlots
    });
    const nextWeekForecast = forecastNextWeekClassSize({
      sessions,
      timetableSlots,
      holidays,
      avgClassRosterSize: Math.max(10, Math.round(students.length / Math.max(1, subjects.length)))
    });

    res.status(200).json({
      success: true,
      scope: { department: department || 'All', semester: semester || 'All', subjectId },
      data: {
        calendarHeatmap,
        weekdayPeriodMatrix,
        cohortTrends,
        dashboards,
        nextWeekForecast,
        subjects: subjects.map((s) => ({
          _id: s._id,
          subjectCode: s.subjectCode,
          subjectName: s.subjectName,
          department: s.department,
          semester: s.semester,
          section: s.section
        }))
      }
    });
  } catch (err) {
    next(err);
  }
};

// 2. GET /api/v1/analytics-lab/drilldown — Server-Side Paginated Student Drill-Down (Click Chart Bar -> Students)
exports.getDrilldownStudents = async (req, res, next) => {
  try {
    const campusFilter = buildCampusFilter(req.user.campusId || null);
    const department = resolveScopedDepartment(req);
    const semester = req.query.semester ? Number(req.query.semester) : null;
    const section = req.query.section
      ? asCleanString(String(req.query.section), 8).toUpperCase()
      : '';
    const subjectId =
      req.query.subjectId && isValidObjectId(String(req.query.subjectId))
        ? new mongoose.Types.ObjectId(String(req.query.subjectId))
        : null;
    const riskStage = asCleanString(String(req.query.riskStage || ''), 30);
    const search = asCleanString(String(req.query.search || ''), 80);

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));

    const studentFilter = { ...campusFilter };
    if (department) studentFilter.department = department;
    if (Number.isFinite(semester) && semester >= 1 && semester <= 8)
      studentFilter.semester = semester;
    if (section) studentFilter.section = section;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      studentFilter.$or = [{ name: rx }, { usn: rx }, { email: rx }];
    }

    const allMatchedStudents = await Student.find(studentFilter)
      .select('-passwordHash')
      .sort({ usn: 1 })
      .lean();

    const sIds = allMatchedStudents.map((s) => s._id);
    const recMatch = { studentId: { $in: sIds } };
    if (subjectId) recMatch.subjectId = subjectId;

    const agg = await AttendanceRecord.aggregate([
      { $match: recMatch },
      {
        $group: {
          _id: '$studentId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      }
    ]);
    const aggMap = new Map(agg.map((a) => [String(a._id), a]));

    let enriched = allMatchedStudents.map((st) => {
      const a = aggMap.get(String(st._id)) || { present: 0, absent: 0, leave: 0 };
      const pct = calculatePercentage(a.present, a.absent);
      return {
        studentId: st._id,
        usn: st.usn,
        name: st.name,
        email: st.email,
        department: st.department,
        semester: st.semester,
        section: st.section,
        internalScore: st.internalScore ?? 75,
        present: a.present,
        absent: a.absent,
        leave: a.leave,
        eligibleClasses: a.present + a.absent,
        percentage: pct,
        status: getAttendanceStatus(pct)
      };
    });

    if (riskStage === 'watchlist') enriched = enriched.filter((r) => r.percentage < 82);
    else if (riskStage === 'below_75') enriched = enriched.filter((r) => r.percentage < 75);
    else if (riskStage === 'below_65') enriched = enriched.filter((r) => r.percentage < 65);
    else if (riskStage === 'urgent') {
      enriched = enriched.filter((r) => r.percentage < 65 && r.internalScore < 60);
    }

    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = enriched.slice(start, start + limit);

    res.status(200).json({
      success: true,
      pagination: {
        page: safePage,
        limit,
        total,
        totalPages
      },
      data: items
    });
  } catch (err) {
    next(err);
  }
};

// 3. GET /api/v1/analytics-lab/student-profile/:studentId — RBAC & Campus-Scoped Drill-Down Student Profile
exports.getDrilldownStudentProfile = async (req, res, next) => {
  try {
    const filter = { _id: req.params.studentId, ...buildCampusFilter(req.user.campusId || null) };
    if (req.user.role === 'hod' && req.user.department) {
      filter.department = req.user.department;
    }

    const student = await Student.findOne(filter).select('-passwordHash').lean();
    if (!student) {
      return next(
        AppError.notFound('Student not found within your authorized campus/department scope.')
      );
    }

    const [records, marks] = await Promise.all([
      AttendanceRecord.find({ studentId: student._id })
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ dateString: 1 })
        .lean(),
      MarkEntry.find({ studentId: student._id })
        .populate('assessmentId', 'title type maxMarks dateString')
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ createdAt: -1 })
        .limit(15)
        .lean()
    ]);

    const prediction = predictStudentTrajectory(records, student.internalScore ?? 78, 75);
    const calendarHeatmap = buildCalendarHeatmap(records);

    const bySubject = new Map();
    for (const r of records) {
      if (!r.subjectId) continue;
      const code = r.subjectId.subjectCode;
      if (!bySubject.has(code)) {
        bySubject.set(code, {
          subjectCode: code,
          subjectName: r.subjectId.subjectName,
          present: 0,
          absent: 0,
          leave: 0
        });
      }
      const b = bySubject.get(code);
      if (r.status === 'Present') b.present++;
      else if (r.status === 'Absent') b.absent++;
      else b.leave++;
    }

    const subjects = [...bySubject.values()].map((s) => ({
      ...s,
      percentage: calculatePercentage(s.present, s.absent)
    }));

    res.status(200).json({
      success: true,
      data: {
        student,
        prediction,
        calendarHeatmap,
        subjects,
        recentMarks: marks.map((m) => ({
          subjectCode: m.subjectId?.subjectCode || '',
          title: m.assessmentId?.title || '',
          type: m.assessmentId?.type || '',
          marks: m.absentFlag ? 'AB' : `${m.marks}/${m.assessmentId?.maxMarks || 100}`,
          dateString: m.assessmentId?.dateString || ''
        }))
      }
    });
  } catch (err) {
    next(err);
  }
};

// 4. GET /api/v1/analytics-lab/naac-register — Print-Ready NAAC / NBA Attendance Register Layout
exports.getNaacNbaRegister = async (req, res, next) => {
  try {
    const campus =
      (req.user.campusId && (await Campus.findById(req.user.campusId).lean())) ||
      (await Campus.findOne().sort({ createdAt: 1 }).lean());

    const subjFilter = {};
    if (req.user.role === 'hod' && req.user.department) subjFilter.department = req.user.department;
    if (req.query.subjectId) {
      if (!isValidObjectId(String(req.query.subjectId))) {
        return next(AppError.badRequest('Invalid subjectId.'));
      }
      subjFilter._id = req.query.subjectId;
    }

    const subject = await Subject.findOne(subjFilter).populate('teacherId', 'name email').lean();
    if (!subject) return next(AppError.notFound('No subject found for NAAC/NBA register.'));

    const [sessions, students] = await Promise.all([
      AttendanceSession.find({ subjectId: subject._id }).sort({ dateString: 1 }).limit(30).lean(),
      Student.find({
        department: subject.department,
        semester: subject.semester,
        section: subject.section,
        ...buildCampusFilter(req.user.campusId || null)
      })
        .select('_id usn name')
        .sort({ usn: 1 })
        .lean()
    ]);

    const sessionIds = sessions.map((s) => s._id);
    const records = await AttendanceRecord.find({
      sessionId: { $in: sessionIds },
      studentId: { $in: students.map((s) => s._id) }
    })
      .select('sessionId studentId status')
      .lean();

    const statusGrid = new Map();
    for (const r of records) {
      statusGrid.set(`${String(r.studentId)}:${String(r.sessionId)}`, r.status);
    }

    const rows = students.map((st, idx) => {
      let present = 0;
      let absent = 0;
      let leave = 0;
      const marksBySession = sessions.map((sess) => {
        const raw = statusGrid.get(`${String(st._id)}:${String(sess._id)}`) || '-';
        if (raw === 'Present') {
          present++;
          return 'P';
        }
        if (raw === 'Absent') {
          absent++;
          return 'A';
        }
        if (raw === 'Leave') {
          leave++;
          return 'L';
        }
        return '-';
      });
      const pct = calculatePercentage(present, absent);
      return {
        slNo: idx + 1,
        usn: st.usn,
        name: st.name,
        marksBySession,
        present,
        absent,
        leave,
        eligibleClasses: present + absent,
        percentage: pct,
        eligibility: pct >= 75 ? 'Eligible' : 'Shortage (<75%)'
      };
    });

    res.status(200).json({
      success: true,
      data: {
        campus: {
          name: campus?.name || 'Main Engineering Campus',
          code: campus?.code || 'MAIN-01',
          academicYear: campus?.academicYear || '2026-2027',
          address: campus?.address || ''
        },
        subject: {
          _id: subject._id,
          subjectCode: subject.subjectCode,
          subjectName: subject.subjectName,
          department: subject.department,
          semester: subject.semester,
          section: subject.section,
          facultyName: subject.teacherId?.name || 'Assigned Faculty'
        },
        dates: sessions.map((s) => ({
          sessionId: s._id,
          dateString: s.dateString,
          shortLabel: s.dateString.slice(5)
        })),
        rows,
        generatedAt: new Date().toISOString()
      }
    });
  } catch (err) {
    next(err);
  }
};

// 5. Scheduled Report Subscriptions (Saved ReportTemplate -> daily/weekly/monthly PDF/XLSX email job)
exports.listScheduledReports = async (req, res, next) => {
  try {
    const campusFilter = buildCampusFilter(req.user.campusId || null);
    const filter =
      req.user.role === 'admin' || req.user.role === 'hod'
        ? campusFilter
        : { ...campusFilter, subscriberId: req.user._id };

    const [subs, templates] = await Promise.all([
      ScheduledReportSubscription.find(filter).sort({ createdAt: -1 }).lean(),
      ReportTemplate.find().sort({ createdAt: -1 }).lean()
    ]);

    res.status(200).json({ success: true, data: subs, templates });
  } catch (err) {
    next(err);
  }
};

exports.createScheduledReport = async (req, res, next) => {
  try {
    const { templateId, recipientEmail, frequency = 'weekly', format = 'pdf' } = req.body || {};
    if (!templateId || !isValidObjectId(String(templateId))) {
      return next(AppError.badRequest('Valid saved ReportTemplate ID is required.'));
    }
    const cleanEmail = asCleanString(recipientEmail || req.user.email || '', 150).toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return next(AppError.badRequest('Valid recipientEmail is required.'));
    }
    const cleanFreq = ['daily', 'weekly', 'monthly'].includes(frequency) ? frequency : 'weekly';
    const cleanFormat = format === 'xlsx' ? 'xlsx' : 'pdf';

    const template = await ReportTemplate.findById(templateId).lean();
    if (!template) return next(AppError.notFound('Saved report template not found.'));

    const sub = await ScheduledReportSubscription.create({
      campusId: req.user.campusId || null,
      templateId: template._id,
      templateName: template.name,
      subscriberId: req.user._id,
      subscriberName: req.user.name,
      recipientEmail: cleanEmail,
      frequency: cleanFreq,
      format: cleanFormat,
      enabled: true
    });

    await recordAudit({
      req,
      action: 'SCHEDULED_REPORT_SUBSCRIBED',
      targetType: 'System',
      targetId: sub._id,
      details: `Subscribed template '${template.name}' (${cleanFreq}, ${cleanFormat.toUpperCase()}) -> ${cleanEmail}`
    });

    res
      .status(201)
      .json({ success: true, message: 'Scheduled report subscription created.', data: sub });
  } catch (err) {
    next(err);
  }
};

exports.deleteScheduledReport = async (req, res, next) => {
  try {
    const filter =
      req.user.role === 'admin'
        ? { _id: req.params.id }
        : { _id: req.params.id, subscriberId: req.user._id };
    const deleted = await ScheduledReportSubscription.findOneAndDelete(filter);
    if (!deleted) return next(AppError.notFound('Scheduled report subscription not found.'));
    res.status(200).json({ success: true, message: 'Scheduled report subscription removed.' });
  } catch (err) {
    next(err);
  }
};

exports.runScheduledReportNow = async (req, res, next) => {
  try {
    const sub = await ScheduledReportSubscription.findById(req.params.id).lean();
    if (!sub) return next(AppError.notFound('Scheduled report subscription not found.'));

    const { jobRun } = await jobQueue.enqueue(
      JOB_NAMES.SCHEDULED_REPORT_DISPATCH,
      { subscriptionId: String(sub._id), campusId: req.user.campusId || null },
      {
        triggeredBy: req.user._id,
        triggeredByName: req.user.name,
        campusId: req.user.campusId || null
      }
    );

    res.status(202).json({
      success: true,
      message: `Dispatched scheduled ${sub.format.toUpperCase()} report job.`,
      data: jobRun
    });
  } catch (err) {
    next(err);
  }
};
