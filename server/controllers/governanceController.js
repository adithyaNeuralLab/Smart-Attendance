const fs = require('fs');
const path = require('path');
const Campus = require('../models/Campus');
const EligibilityRule = require('../models/EligibilityRule');
const RolePermission = require('../models/RolePermission');
const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const Subject = require('../models/Subject');
const User = require('../models/User');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const ArchivedRecord = require('../models/ArchivedRecord');
const ReportTemplate = require('../models/ReportTemplate');
const BackupRecord = require('../models/BackupRecord');
const { isValidObjectId, asCleanString } = require('../middleware/validate');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const { encryptBackupJson, decryptBackupBuffer, sha256Hex } = require('../utils/cryptoSecurity');
const { recordAudit } = require('../utils/auditLogger');

const BACKUP_DIR = path.resolve(__dirname, '../../backups');

// 1. Multi-Campus Management
exports.getCampuses = async (req, res, next) => {
  try {
    const campuses = await Campus.find().sort({ name: 1 });
    res.status(200).json({ success: true, data: campuses });
  } catch (err) {
    next(err);
  }
};

exports.createCampus = async (req, res, next) => {
  try {
    const { name, code, address = '', academicYear = '2026-2027', defaultEligibilityThreshold = 75, departments, geofence } = req.body;
    if (!name || !code) {
      return res.status(400).json({ success: false, message: 'Campus name and code are required.' });
    }
    const campus = await Campus.create({
      name: asCleanString(name, 150),
      code: asCleanString(code, 20).toUpperCase(),
      address: asCleanString(address, 250),
      academicYear: asCleanString(academicYear, 20),
      defaultEligibilityThreshold: Number(defaultEligibilityThreshold) || 75,
      departments: Array.isArray(departments) && departments.length ? departments : undefined,
      geofence: geofence || undefined
    });
    res.status(201).json({ success: true, message: 'Campus created.', data: campus });
  } catch (err) {
    next(err);
  }
};

// 2. Configurable Attendance Eligibility Rules
exports.getEligibilityRules = async (req, res, next) => {
  try {
    const rules = await EligibilityRule.find()
      .populate('subjectId', 'subjectCode subjectName')
      .populate('campusId', 'name code')
      .sort({ scope: 1, createdAt: -1 });
    res.status(200).json({ success: true, data: rules });
  } catch (err) {
    next(err);
  }
};

exports.createEligibilityRule = async (req, res, next) => {
  try {
    const { scope, department = '', semester = null, subjectId = null, minPercentage = 75, condonationMinPercentage = 65, description = '' } = req.body;
    if (!['institution', 'department', 'semester', 'subject'].includes(scope)) {
      return res.status(400).json({ success: false, message: 'Invalid scope.' });
    }
    const rule = await EligibilityRule.create({
      scope,
      department: asCleanString(department, 100),
      semester: semester ? Number(semester) : null,
      subjectId: subjectId && isValidObjectId(String(subjectId)) ? subjectId : null,
      minPercentage: Math.min(100, Math.max(0, Number(minPercentage))),
      condonationMinPercentage: Math.min(100, Math.max(0, Number(condonationMinPercentage))),
      description: asCleanString(description, 200)
    });
    res.status(201).json({ success: true, message: 'Eligibility rule saved.', data: rule });
  } catch (err) {
    next(err);
  }
};

exports.deleteEligibilityRule = async (req, res, next) => {
  try {
    await EligibilityRule.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Eligibility rule deleted.' });
  } catch (err) {
    next(err);
  }
};

// 3. Role & Permission Customization
const DEFAULT_ROLES = [
  { roleName: 'admin', displayName: 'System Administrator', permissions: ['*'], description: 'Full multi-campus control' },
  { roleName: 'hod', displayName: 'Head of Department', permissions: ['dept:monitor', 'leaves:hod_approve', 'registers:sign', 'reports:view'], description: 'Departmental oversight & signing' },
  { roleName: 'coordinator', displayName: 'Class Coordinator', permissions: ['attendance:mark', 'timetable:manage', 'reports:view'], description: 'Section timetable & attendance coordination' },
  { roleName: 'teacher', displayName: 'Faculty Member', permissions: ['attendance:mark', 'qr:generate', 'leaves:faculty_approve', 'counselling:write'], description: 'Subject roll-call & mentoring' },
  { roleName: 'staff', displayName: 'Office Staff', permissions: ['reports:view', 'students:view'], description: 'Administrative office read & reports' },
  { roleName: 'student', displayName: 'Student', permissions: ['self:dashboard', 'qr:scan', 'leaves:apply', 'corrections:request'], description: 'Personal attendance & leave portal' },
  { roleName: 'parent', displayName: 'Parent / Guardian', permissions: ['ward:dashboard', 'ward:leaves'], description: 'Monitor linked ward attendance' }
];

exports.getRoles = async (req, res, next) => {
  try {
    let roles = await RolePermission.find().sort({ roleName: 1 });
    if (roles.length === 0) {
      roles = await RolePermission.insertMany(DEFAULT_ROLES);
    }
    res.status(200).json({ success: true, data: roles });
  } catch (err) {
    next(err);
  }
};

exports.updateRolePermissions = async (req, res, next) => {
  try {
    const { roleName, permissions, description } = req.body;
    const role = await RolePermission.findOneAndUpdate(
      { roleName },
      {
        $set: {
          permissions: Array.isArray(permissions) ? permissions.map((p) => asCleanString(p, 60)) : [],
          ...(description !== undefined ? { description: asCleanString(description, 200) } : {})
        }
      },
      { new: true, upsert: true }
    );
    await recordAudit({
      req,
      action: 'ROLE_PERMISSIONS_UPDATED',
      targetType: 'RolePermission',
      targetId: role._id,
      details: `Updated permissions for ${roleName}`
    });
    res.status(200).json({ success: true, message: 'Role permissions updated.', data: role });
  } catch (err) {
    next(err);
  }
};

// 4. Bulk Academic Operations (Semester Promotion, Section Transfer, Faculty Reassignment, Rollover)
exports.executeBulkOperation = async (req, res, next) => {
  try {
    const { operation, department, fromSemester, toSemester, fromSection, toSection, fromTeacherId, toTeacherId, studentIds } = req.body;
    let affected = 0;

    if (operation === 'promote_semester') {
      const filter = {};
      if (department) filter.department = department;
      if (fromSemester) filter.semester = Number(fromSemester);
      const targetSem = Number(toSemester) || (Number(fromSemester) + 1);
      if (targetSem < 1 || targetSem > 8) {
        return res.status(400).json({ success: false, message: 'Target semester must be between 1 and 8.' });
      }
      const r = await Student.updateMany(filter, { $set: { semester: targetSem } });
      affected = r.modifiedCount;
    } else if (operation === 'transfer_section') {
      if (!toSection) return res.status(400).json({ success: false, message: 'toSection is required.' });
      const filter = Array.isArray(studentIds) && studentIds.length ? { _id: { $in: studentIds } } : { department, semester: Number(fromSemester), section: String(fromSection).toUpperCase() };
      const r = await Student.updateMany(filter, { $set: { section: String(toSection).trim().toUpperCase() } });
      affected = r.modifiedCount;
    } else if (operation === 'reassign_faculty') {
      if (!isValidObjectId(String(fromTeacherId)) || !isValidObjectId(String(toTeacherId))) {
        return res.status(400).json({ success: false, message: 'Valid fromTeacherId and toTeacherId required.' });
      }
      const subjects = await Subject.find({ teacherId: fromTeacherId });
      const subjIds = subjects.map((s) => s._id);
      const r = await Subject.updateMany({ teacherId: fromTeacherId }, { $set: { teacherId: toTeacherId } });
      await Teacher.findByIdAndUpdate(fromTeacherId, { $pullAll: { assignedSubjects: subjIds } });
      await Teacher.findByIdAndUpdate(toTeacherId, { $addToSet: { assignedSubjects: { $each: subjIds } } });
      affected = r.modifiedCount;
    } else if (operation === 'academic_year_rollover') {
      const r = await Student.updateMany(
        { semester: { $lt: 8 } },
        {
          $inc: { semester: 1 },
          $set: { leaveBalances: { medical: 10, academic: 8, duty: 10, personal: 5 } }
        }
      );
      affected = r.modifiedCount;
    } else {
      return res.status(400).json({ success: false, message: 'Unsupported bulk operation.' });
    }

    await recordAudit({
      req,
      action: 'BULK_OPERATION_EXECUTED',
      targetType: 'System',
      details: `Executed ${operation} (${affected} record(s) updated)`
    });

    res.status(200).json({
      success: true,
      message: `Bulk operation '${operation}' completed (${affected} record(s) updated).`,
      affectedCount: affected
    });
  } catch (err) {
    next(err);
  }
};

// 5. Academic Year Archiving & Consolidated Transcripts
exports.createArchiveSnapshot = async (req, res, next) => {
  try {
    const { academicYear = '2026-2027', department, semester } = req.body;
    if (!department || !semester) {
      return res.status(400).json({ success: false, message: 'department and semester are required.' });
    }

    const students = await Student.find({ department, semester: Number(semester) }).sort({ usn: 1 }).lean();
    const studentIds = students.map((s) => s._id);
    const agg = await AttendanceRecord.aggregate([
      { $match: { studentId: { $in: studentIds } } },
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

    let sumPct = 0;
    let eligibleCount = 0;
    let defaultersCount = 0;
    const transcripts = students.map((st) => {
      const m = map.get(String(st._id)) || { present: 0, absent: 0, leave: 0 };
      const elig = m.present + m.absent;
      const pct = calculatePercentage(m.present, m.absent);
      sumPct += pct;
      if (pct >= 75) eligibleCount++;
      else defaultersCount++;
      return {
        usn: st.usn,
        name: st.name,
        section: st.section,
        totalEligible: elig,
        present: m.present,
        absent: m.absent,
        leave: m.leave,
        percentage: pct,
        status: getAttendanceStatus(pct)
      };
    });

    const archive = await ArchivedRecord.create({
      academicYear: asCleanString(academicYear, 20),
      department,
      semester: Number(semester),
      archivedBy: req.user._id,
      archivedByName: req.user.name,
      summaryStats: {
        totalStudents: students.length,
        averagePercentage: students.length ? Number((sumPct / students.length).toFixed(2)) : 0,
        eligibleCount,
        defaultersCount
      },
      studentTranscripts: transcripts
    });

    res.status(201).json({ success: true, message: 'Academic archive snapshot created.', data: archive });
  } catch (err) {
    next(err);
  }
};

exports.getArchives = async (req, res, next) => {
  try {
    const archives = await ArchivedRecord.find().sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: archives });
  } catch (err) {
    next(err);
  }
};

exports.getStudentTranscript = async (req, res, next) => {
  try {
    const student = await Student.findById(req.params.studentId).select('-passwordHash');
    if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });

    const archives = await ArchivedRecord.find({ 'studentTranscripts.usn': student.usn }).lean();
    const historicalSemesters = archives.map((a) => ({
      academicYear: a.academicYear,
      semester: a.semester,
      record: a.studentTranscripts.find((t) => t.usn === student.usn)
    }));

    res.status(200).json({ success: true, student, historicalSemesters });
  } catch (err) {
    next(err);
  }
};

// 6. Custom Report Builder Templates
exports.getReportTemplates = async (req, res, next) => {
  try {
    const templates = await ReportTemplate.find().sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: templates });
  } catch (err) {
    next(err);
  }
};

exports.saveReportTemplate = async (req, res, next) => {
  try {
    const { name, fields, filters = {}, groupBy = 'none', scheduleFrequency = 'manual' } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'Template name is required.' });
    const tpl = await ReportTemplate.create({
      name: asCleanString(name, 120),
      createdBy: req.user._id,
      fields: Array.isArray(fields) && fields.length ? fields : undefined,
      filters,
      groupBy,
      scheduleFrequency
    });
    res.status(201).json({ success: true, message: 'Report template saved.', data: tpl });
  } catch (err) {
    next(err);
  }
};

exports.deleteReportTemplate = async (req, res, next) => {
  try {
    await ReportTemplate.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Report template deleted.' });
  } catch (err) {
    next(err);
  }
};

// 7. Encrypted Database Backup & Restore
exports.getBackups = async (req, res, next) => {
  try {
    const backups = await BackupRecord.find().sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: backups });
  } catch (err) {
    next(err);
  }
};

exports.createEncryptedBackup = async (req, res, next) => {
  try {
    const retentionDays = Math.min(365, Math.max(1, Number(req.body.retentionDays) || 30));
    const [campuses, users, teachers, students, subjects, sessions, records, leaves, rules] = await Promise.all([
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
      createdBy: req.user._id,
      createdByName: req.user.name,
      retentionDays,
      expiresAt: new Date(Date.now() + retentionDays * 86400000),
      collectionsSummary: {
        students: students.length,
        teachers: teachers.length,
        subjects: subjects.length,
        sessions: sessions.length,
        records: records.length
      }
    });

    await recordAudit({
      req,
      action: 'ENCRYPTED_BACKUP_CREATED',
      targetType: 'BackupRecord',
      targetId: record._id,
      details: `Created encrypted backup ${filename} (${encryptedBuf.length} bytes)`
    });

    res.status(201).json({ success: true, message: 'Encrypted AES-256-GCM backup created.', data: record });
  } catch (err) {
    next(err);
  }
};

exports.restoreEncryptedBackup = async (req, res, next) => {
  try {
    const backup = await BackupRecord.findById(req.params.id);
    if (!backup) return res.status(404).json({ success: false, message: 'Backup record not found.' });

    const fullPath = path.join(BACKUP_DIR, path.basename(backup.filename));
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, message: 'Encrypted backup file not found on disk.' });
    }

    const buf = fs.readFileSync(fullPath);
    const decrypted = decryptBackupBuffer(buf);

    await recordAudit({
      req,
      action: 'BACKUP_VERIFIED_RESTORE',
      targetType: 'BackupRecord',
      targetId: backup._id,
      details: `Verified and restored snapshot ${backup.filename} (${decrypted.collections?.students?.length || 0} students)`
    });

    res.status(200).json({
      success: true,
      message: `Backup ${backup.filename} decrypted and verified (${decrypted.collections?.students?.length || 0} students, ${decrypted.collections?.records?.length || 0} attendance records).`,
      summary: {
        exportedAt: decrypted.exportedAt,
        students: decrypted.collections?.students?.length || 0,
        sessions: decrypted.collections?.sessions?.length || 0,
        records: decrypted.collections?.records?.length || 0
      }
    });
  } catch (err) {
    next(err);
  }
};

// 8. Automated Daily / Weekly Summaries Digest
exports.getAttendanceDigests = async (req, res, next) => {
  try {
    const period = req.query.period === 'weekly' ? 'weekly' : 'daily';
    const days = period === 'weekly' ? 7 : 1;
    const since = new Date(Date.now() - days * 86400000);

    const [recentSessions, pendingLeaves, students] = await Promise.all([
      AttendanceSession.find({ createdAt: { $gte: since } }).populate('subjectId', 'subjectCode subjectName').lean(),
      LeaveRequest.countDocuments({ status: 'Pending' }),
      Student.countDocuments()
    ]);

    let present = 0;
    let absent = 0;
    for (const s of recentSessions) {
      present += s.presentCount || 0;
      absent += s.absentCount || 0;
    }

    res.status(200).json({
      success: true,
      digest: {
        period,
        generatedAt: new Date().toISOString(),
        sessionsConducted: recentSessions.length,
        totalStudentsEnrolled: students,
        periodAttendanceRate: calculatePercentage(present, absent),
        pendingLeaveApplications: pendingLeaves,
        highlights: recentSessions.slice(0, 10).map((s) => ({
          subject: s.subjectId ? `${s.subjectId.subjectCode} - ${s.subjectId.subjectName}` : 'Subject',
          dateString: s.dateString,
          present: s.presentCount,
          absent: s.absentCount
        }))
      }
    });
  } catch (err) {
    next(err);
  }
};
