const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const Campus = require('../models/Campus');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const EligibilityRule = require('../models/EligibilityRule');
const BackupRecord = require('../models/BackupRecord');

const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { predictStudentTrajectory } = require('../utils/predictionEngine');
const { encryptBackupJson, sha256Hex } = require('../utils/cryptoSecurity');
const { toCsv } = require('../utils/csvExporter');
const { resolveEligibilityThreshold } = require('./eligibilityService');
const { deliverNotificationNow } = require('./notificationService');
const { evaluateAllStudentsBadges } = require('./badgeService');
const cacheService = require('./cacheService');
const jobQueue = require('./jobQueue');

const BACKUP_DIR = path.resolve(__dirname, '../../backups');
const REPORT_EXPORT_DIR = path.resolve(__dirname, '../../uploads/reports');

const JOB_NAMES = Object.freeze({
  NOTIFICATION_DISPATCH: 'notification.dispatch',
  DIGEST_GENERATE: 'digest.generate',
  REPORT_EXPORT: 'report.export',
  BACKUP_CREATE: 'backup.create',
  AI_RISK_RECALCULATE: 'ai.risk.recalculate',
  BADGES_AWARD: 'badges.award'
});

/**
 * 1. Background Notification Dispatch Processor
 */
async function processNotificationDispatch(payload = {}) {
  return deliverNotificationNow(payload);
}

/**
 * 2. Daily Parent Absence Digest & Weekly HoD Summary Digest Processor
 */
async function processDigestGenerate(payload = {}) {
  const period = payload.period === 'weekly' ? 'weekly' : 'daily';
  const audience = payload.audience || (period === 'weekly' ? 'hods' : 'parents');
  const campusFilter = payload.campusId ? { campusId: payload.campusId } : {};

  if (audience === 'parents') {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentAbsences = await AttendanceRecord.find({
      status: 'Absent',
      createdAt: { $gte: since }
    })
      .populate('studentId', 'name usn email campusId department')
      .populate('subjectId', 'subjectCode subjectName')
      .lean();

    const filteredAbsences = payload.campusId
      ? recentAbsences.filter(
          (r) => r.studentId && String(r.studentId.campusId) === String(payload.campusId)
        )
      : recentAbsences;

    const byStudent = new Map();
    for (const rec of filteredAbsences) {
      if (!rec.studentId) continue;
      const sid = String(rec.studentId._id);
      if (!byStudent.has(sid)) {
        byStudent.set(sid, { student: rec.studentId, subjects: [] });
      }
      byStudent.get(sid).subjects.push(rec.subjectId ? rec.subjectId.subjectCode : 'Class');
    }

    const absentStudentIds = Array.from(byStudent.keys());
    const parents = absentStudentIds.length
      ? await User.find({
          role: 'parent',
          linkedStudentIds: { $in: absentStudentIds },
          ...campusFilter
        }).lean()
      : [];

    let notifiedParents = 0;
    for (const parent of parents) {
      const wardSummaries = [];
      for (const wardId of parent.linkedStudentIds || []) {
        const entry = byStudent.get(String(wardId));
        if (entry) {
          wardSummaries.push(
            `${entry.student.name} (${entry.student.usn}): ${entry.subjects.join(', ')}`
          );
        }
      }
      if (wardSummaries.length === 0) continue;

      await deliverNotificationNow({
        recipientId: parent._id,
        recipientRole: 'parent',
        recipientName: parent.name,
        recipientContact: parent.email,
        channels: ['inApp', 'email'],
        category: 'Digest',
        title: 'Daily Absence Digest (7:00 AM)',
        message: `Absence summary for your ward(s): ${wardSummaries.join(' | ')}`
      });
      notifiedParents++;
    }

    return {
      period,
      audience,
      absentStudentsCount: absentStudentIds.length,
      notifiedParents,
      generatedAt: new Date().toISOString()
    };
  }

  // Weekly (or Daily) HoD / Admin Summary Digest
  const days = period === 'weekly' ? 7 : 1;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [sessions, pendingLeaves, hods] = await Promise.all([
    AttendanceSession.find({ createdAt: { $gte: since }, ...campusFilter }).lean(),
    LeaveRequest.countDocuments({ status: 'Pending', ...campusFilter }),
    User.find({ role: { $in: ['hod', 'admin'] }, ...campusFilter }).lean()
  ]);

  let present = 0;
  let absent = 0;
  for (const s of sessions) {
    present += s.presentCount || 0;
    absent += s.absentCount || 0;
  }
  const avgPct = calculatePercentage(present, absent);

  let notifiedHods = 0;
  for (const hod of hods) {
    await deliverNotificationNow({
      recipientId: hod._id,
      recipientRole: hod.role,
      recipientName: hod.name,
      recipientContact: hod.email,
      channels: ['inApp', 'email'],
      category: 'Digest',
      title: `${period === 'weekly' ? 'Weekly' : 'Daily'} Departmental Attendance Digest`,
      message: `Sessions conducted: ${sessions.length} | Attendance Rate: ${avgPct}% | Pending Leaves: ${pendingLeaves}.`
    });
    notifiedHods++;
  }

  return {
    period,
    audience,
    sessionsConducted: sessions.length,
    periodAttendanceRate: avgPct,
    pendingLeaves,
    notifiedHods,
    generatedAt: new Date().toISOString()
  };
}

/**
 * 3. Async Report Builder CSV Export Processor (formula-injection safe)
 */
async function processReportExport(payload = {}) {
  const {
    department,
    semester,
    section,
    subjectId,
    startDate,
    endDate,
    onlyLow = false,
    campusId = null
  } = payload;

  const studentFilter = {};
  if (campusId) studentFilter.campusId = campusId;
  if (department && typeof department === 'string') studentFilter.department = department.trim();
  if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
    studentFilter.semester = Number(semester);
  }
  if (section && typeof section === 'string') studentFilter.section = section.trim().toUpperCase();

  const students = await Student.find(studentFilter)
    .select('-passwordHash')
    .sort({ usn: 1 })
    .lean();
  const studentIds = students.map((s) => s._id);

  const recordMatch = { studentId: { $in: studentIds } };
  if (subjectId && mongoose.Types.ObjectId.isValid(String(subjectId))) {
    recordMatch.subjectId = new mongoose.Types.ObjectId(String(subjectId));
  }
  if (startDate || endDate) {
    recordMatch.dateString = {};
    if (startDate) recordMatch.dateString.$gte = String(startDate).trim();
    if (endDate) recordMatch.dateString.$lte = String(endDate).trim();
  }

  const agg = await AttendanceRecord.aggregate([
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

  const map = new Map(agg.map((a) => [String(a._id), a]));
  let rows = students.map((st) => {
    const r = map.get(String(st._id)) || { present: 0, absent: 0, leave: 0 };
    const eligible = r.present + r.absent;
    const pct = calculatePercentage(r.present, r.absent);
    return {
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

  if (onlyLow === true || onlyLow === 'true') {
    rows = rows.filter((r) => r.percentage < 75 && r.eligibleClasses > 0);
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

  const csvRows = rows.map((r) => [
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

  const csvContent = toCsv(headers, csvRows);
  fs.mkdirSync(REPORT_EXPORT_DIR, { recursive: true });
  const filename = `report-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
  const fullPath = path.join(REPORT_EXPORT_DIR, filename);
  fs.writeFileSync(fullPath, csvContent, 'utf8');

  return {
    filename,
    rowCount: rows.length,
    sizeBytes: Buffer.byteLength(csvContent, 'utf8'),
    generatedAt: new Date().toISOString()
  };
}

/**
 * 4. Encrypted Backup Creation + Retention Cleanup Processor
 */
async function createEncryptedBackupSnapshot({
  retentionDays = 30,
  createdBy = null,
  createdByName = 'Scheduled Job',
  runRetentionCleanup = false
} = {}) {
  const safeRetention = Math.min(365, Math.max(1, Number(retentionDays) || 30));
  const [campuses, users, teachers, students, subjects, sessions, records, leaves, rules] =
    await Promise.all([
      Campus.find().lean(),
      User.find().lean(),
      Teacher.find().lean(),
      Student.find().lean(),
      Subject.find().lean(),
      AttendanceSession.find().lean(),
      AttendanceRecord.find().lean(),
      LeaveRequest.find().lean(),
      EligibilityRule.find().lean()
    ]);

  const payload = {
    version: '3.0.0',
    exportedAt: new Date().toISOString(),
    collections: { campuses, users, teachers, students, subjects, sessions, records, leaves, rules }
  };

  const encryptedBuf = encryptBackupJson(payload);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const filename = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.enc`;
  fs.writeFileSync(path.join(BACKUP_DIR, filename), encryptedBuf);

  const record = await BackupRecord.create({
    filename,
    encrypted: true,
    sizeBytes: encryptedBuf.length,
    checksumSha256: sha256Hex(encryptedBuf),
    createdBy,
    createdByName,
    retentionDays: safeRetention,
    expiresAt: new Date(Date.now() + safeRetention * 86400000),
    collectionsSummary: {
      students: students.length,
      teachers: teachers.length,
      subjects: subjects.length,
      sessions: sessions.length,
      records: records.length
    }
  });

  let purgedCount = 0;
  if (runRetentionCleanup) {
    const expired = await BackupRecord.find({ expiresAt: { $lt: new Date() } });
    for (const old of expired) {
      const filePath = path.join(BACKUP_DIR, path.basename(old.filename));
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (_e) {}
      await BackupRecord.findByIdAndDelete(old._id);
      purgedCount++;
    }
  }

  return {
    backupRecord: record,
    backupId: String(record._id),
    filename: record.filename,
    sizeBytes: record.sizeBytes,
    purgedExpiredBackups: purgedCount
  };
}

async function processBackupCreate(payload = {}) {
  const outcome = await createEncryptedBackupSnapshot({
    retentionDays: payload.retentionDays || 30,
    createdBy: payload.createdBy || null,
    createdByName: payload.createdByName || 'Scheduled Job',
    runRetentionCleanup: Boolean(payload.runRetentionCleanup)
  });

  return {
    backupId: outcome.backupId,
    filename: outcome.filename,
    sizeBytes: outcome.sizeBytes,
    purgedExpiredBackups: outcome.purgedExpiredBackups
  };
}

/**
 * 5. AI Attendance Risk Recalculation Processor
 */
async function processAiRiskRecalculate(payload = {}) {
  const filter = {};
  if (payload.campusId) filter.campusId = payload.campusId;
  if (payload.department) filter.department = String(payload.department).trim();

  const students = await Student.find(filter).select('-passwordHash').sort({ usn: 1 }).lean();
  const studentIds = students.map((s) => s._id);
  const records = await AttendanceRecord.find({ studentId: { $in: studentIds } })
    .sort({ date: 1 })
    .lean();

  const recordsByStudent = new Map();
  for (const r of records) {
    const k = String(r.studentId);
    if (!recordsByStudent.has(k)) recordsByStudent.set(k, []);
    recordsByStudent.get(k).push(r);
  }

  let criticalCount = 0;
  let highRiskCount = 0;
  let watchlistCount = 0;
  let safeCount = 0;
  let predictedDefaulters = 0;

  for (const st of students) {
    const thresholdPct = await resolveEligibilityThreshold({
      campusId: st.campusId,
      department: st.department,
      semester: st.semester
    });
    const pred = predictStudentTrajectory(
      recordsByStudent.get(String(st._id)) || [],
      st.internalScore ?? 78,
      thresholdPct
    );
    if (pred.riskCategory === 'Critical Risk') criticalCount++;
    else if (pred.riskCategory === 'High Risk') highRiskCount++;
    else if (pred.riskCategory === 'Watchlist') watchlistCount++;
    else safeCount++;
    if (!pred.willMeetThreshold) predictedDefaulters++;
  }

  await cacheService.invalidatePrefix('insights:');

  const summary = {
    totalEvaluated: students.length,
    criticalCount,
    highRiskCount,
    watchlistCount,
    safeCount,
    predictedDefaulters,
    recalculatedAt: new Date().toISOString()
  };

  await cacheService.set(`ai:risk:snapshot:${payload.campusId || 'all'}`, summary, 3600);
  return summary;
}

/**
 * 6. Rule-Based Student Badges & Off-Track Personal Goal Reminder Processor
 */
async function processBadgesAward(payload = {}) {
  return evaluateAllStudentsBadges({
    campusId: payload.campusId || null,
    sendReminders: payload.sendReminders !== false
  });
}

function registerAllJobProcessors() {
  jobQueue.registerProcessor(JOB_NAMES.NOTIFICATION_DISPATCH, processNotificationDispatch);
  jobQueue.registerProcessor(JOB_NAMES.DIGEST_GENERATE, processDigestGenerate);
  jobQueue.registerProcessor(JOB_NAMES.REPORT_EXPORT, processReportExport);
  jobQueue.registerProcessor(JOB_NAMES.BACKUP_CREATE, processBackupCreate);
  jobQueue.registerProcessor(JOB_NAMES.AI_RISK_RECALCULATE, processAiRiskRecalculate);
  jobQueue.registerProcessor(JOB_NAMES.BADGES_AWARD, processBadgesAward);
}

module.exports = {
  JOB_NAMES,
  REPORT_EXPORT_DIR,
  registerAllJobProcessors,
  createEncryptedBackupSnapshot,
  processNotificationDispatch,
  processDigestGenerate,
  processReportExport,
  processBackupCreate,
  processAiRiskRecalculate,
  processBadgesAward
};
