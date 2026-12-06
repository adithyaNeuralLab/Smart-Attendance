const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const Subject = require('../models/Subject');
const Teacher = require('../models/Teacher');
const LeaveRequest = require('../models/LeaveRequest');
const {
  isValidObjectId,
  isValidDateString,
  asCleanString,
  VALID_ATTENDANCE_STATUSES
} = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

const toDateString = (dateInput) => {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Verify that a teacher is authorized to modify attendance for a given subject
 * (Admins are always authorized; unassigned subjects are open to teachers).
 */
async function ensureSubjectAccess(user, subject) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!subject.teacherId) return true;
  const teacher = await Teacher.findOne({ $or: [{ userId: user._id }, { email: user.email }] });
  if (!teacher) return false;
  return String(subject.teacherId) === String(teacher._id);
}

// @desc    Record or update attendance session with student marks
// @route   POST /api/attendance/sessions
// @access  Private (Teacher or Admin)
exports.saveAttendanceSession = async (req, res, next) => {
  try {
    const { subjectId, date, records, remarks } = req.body;

    if (!subjectId || !date || !Array.isArray(records) || records.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide subjectId, date, and a non-empty array of student records.'
      });
    }

    if (!isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId format.' });
    }

    const inputDate = new Date(date);
    if (Number.isNaN(inputDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date provided.'
      });
    }

    const today = new Date();
    today.setHours(23, 59, 59, 999);
    if (inputDate > today && req.user.role !== 'admin') {
      return res.status(400).json({
        success: false,
        message: 'Attendance cannot be marked for future dates.'
      });
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found'
      });
    }

    const allowed = await ensureSubjectAccess(req.user, subject);
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You are not assigned to mark attendance for this subject.'
      });
    }

    // Validate every student record before writing
    for (const rec of records) {
      if (!rec || !isValidObjectId(String(rec.studentId))) {
        return res.status(400).json({
          success: false,
          message: 'Each attendance record must include a valid studentId.'
        });
      }
      if (!VALID_ATTENDANCE_STATUSES.has(rec.status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status '${rec.status}'. Allowed values: Present, Absent, Leave.`
        });
      }
    }

    const dateString = toDateString(typeof date === 'string' && isValidDateString(date) ? date : inputDate);

    let presentCount = 0;
    let absentCount = 0;
    let leaveCount = 0;

    for (const rec of records) {
      if (rec.status === 'Present') presentCount++;
      else if (rec.status === 'Absent') absentCount++;
      else if (rec.status === 'Leave') leaveCount++;
    }

    let session = await AttendanceSession.findOne({
      subjectId: subject._id,
      dateString
    });

    let isNewSession = false;
    const cleanRemarks = asCleanString(remarks || '', 300);

    if (!session) {
      isNewSession = true;
      session = new AttendanceSession({
        subjectId: subject._id,
        date: inputDate,
        dateString,
        department: subject.department,
        semester: subject.semester,
        section: subject.section,
        markedBy: req.user._id,
        totalStudents: records.length,
        presentCount,
        absentCount,
        leaveCount,
        remarks: cleanRemarks
      });
      await session.save();
    } else {
      session.markedBy = req.user._id;
      session.totalStudents = records.length;
      session.presentCount = presentCount;
      session.absentCount = absentCount;
      session.leaveCount = leaveCount;
      if (remarks !== undefined) session.remarks = cleanRemarks;
      await session.save();
    }

    const bulkOps = records.map((rec) => ({
      updateOne: {
        filter: {
          sessionId: session._id,
          studentId: rec.studentId
        },
        update: {
          $set: {
            subjectId: subject._id,
            date: inputDate,
            dateString,
            status: rec.status,
            remarks: asCleanString(rec.remarks || '', 200),
            markedAt: new Date()
          }
        },
        upsert: true
      }
    }));

    if (bulkOps.length > 0) {
      await AttendanceRecord.bulkWrite(bulkOps);
    }

    await recordAudit({
      req,
      action: isNewSession ? 'ATTENDANCE_SESSION_CREATED' : 'ATTENDANCE_SESSION_UPDATED',
      targetType: 'AttendanceSession',
      targetId: session._id,
      details: `${subject.subjectCode} on ${dateString} (P:${presentCount}, A:${absentCount}, L:${leaveCount})`
    });

    const populatedSession = await AttendanceSession.findById(session._id)
      .populate('subjectId', 'subjectName subjectCode department semester section')
      .populate('markedBy', 'name email role');

    res.status(isNewSession ? 201 : 200).json({
      success: true,
      message: isNewSession
        ? 'Attendance recorded successfully'
        : 'Existing attendance session updated successfully',
      data: populatedSession
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get attendance sessions with filtering
// @route   GET /api/attendance/sessions
// @access  Private (Teacher or Admin)
exports.getAttendanceSessions = async (req, res, next) => {
  try {
    const { subjectId, date, startDate, endDate, department, semester, section } = req.query;
    const query = {};

    if (subjectId) {
      if (!isValidObjectId(String(subjectId))) {
        return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
      }
      query.subjectId = subjectId;
    }
    if (department && typeof department === 'string') query.department = department.trim();
    if (semester !== undefined && semester !== '' && !Number.isNaN(Number(semester))) {
      query.semester = Number(semester);
    }
    if (section && typeof section === 'string') query.section = section.trim().toUpperCase();

    if (date && isValidDateString(String(date))) {
      query.dateString = String(date).trim();
    } else if (startDate || endDate) {
      query.dateString = {};
      if (startDate && isValidDateString(String(startDate))) query.dateString.$gte = String(startDate).trim();
      if (endDate && isValidDateString(String(endDate))) query.dateString.$lte = String(endDate).trim();
    }

    const sessions = await AttendanceSession.find(query)
      .populate('subjectId', 'subjectName subjectCode department semester section')
      .populate('markedBy', 'name email role')
      .sort({ dateString: -1, createdAt: -1 })
      .limit(200);

    res.status(200).json({
      success: true,
      count: sessions.length,
      data: sessions
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get a single attendance session with full student record marks
// @route   GET /api/attendance/sessions/:id
// @access  Private (Teacher or Admin)
exports.getSessionById = async (req, res, next) => {
  try {
    const session = await AttendanceSession.findById(req.params.id)
      .populate('subjectId', 'subjectName subjectCode department semester section')
      .populate('markedBy', 'name email role');

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Attendance session not found'
      });
    }

    const records = await AttendanceRecord.find({ sessionId: session._id })
      .populate('studentId', 'name usn email phone department semester section');

    // Sort cleanly by USN in JS since Mongoose sort on populated path isn't applied at DB level
    records.sort((a, b) => {
      const usnA = a.studentId?.usn || '';
      const usnB = b.studentId?.usn || '';
      return usnA.localeCompare(usnB);
    });

    res.status(200).json({
      success: true,
      data: {
        session,
        records
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Check if session exists for a subject and date (+ approved leaves on that date)
// @route   GET /api/attendance/check
// @access  Private (Teacher or Admin)
exports.checkExistingSession = async (req, res, next) => {
  try {
    const { subjectId, date } = req.query;

    if (!subjectId || !date) {
      return res.status(400).json({
        success: false,
        message: 'Please provide subjectId and date query parameters'
      });
    }

    if (!isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId parameter.' });
    }

    const dateString = toDateString(date);

    // Fetch approved leave requests covering this date (for subject or all subjects)
    const approvedLeaves = await LeaveRequest.find({
      status: 'Approved',
      startDate: { $lte: dateString },
      endDate: { $gte: dateString },
      $or: [{ subjectId: null }, { subjectId }]
    }).select('studentId leaveType reason');

    const approvedLeaveStudentIds = approvedLeaves.map((l) => ({
      studentId: l.studentId,
      leaveType: l.leaveType,
      reason: l.reason
    }));

    const session = await AttendanceSession.findOne({ subjectId, dateString })
      .populate('subjectId', 'subjectName subjectCode')
      .populate('markedBy', 'name email');

    if (!session) {
      return res.status(200).json({
        success: true,
        exists: false,
        approvedLeaves: approvedLeaveStudentIds
      });
    }

    const records = await AttendanceRecord.find({ sessionId: session._id })
      .populate('studentId', 'name usn email');

    res.status(200).json({
      success: true,
      exists: true,
      approvedLeaves: approvedLeaveStudentIds,
      data: {
        session,
        records
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update single or multiple records for an existing session
// @route   PUT /api/attendance/sessions/:id
// @access  Private (Teacher or Admin)
exports.updateSessionRecords = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { records, remarks } = req.body;

    const session = await AttendanceSession.findById(id);
    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Attendance session not found'
      });
    }

    const subject = await Subject.findById(session.subjectId);
    if (subject && !(await ensureSubjectAccess(req.user, subject))) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You are not assigned to update attendance for this subject.'
      });
    }

    if (remarks !== undefined) {
      session.remarks = asCleanString(remarks, 300);
    }

    if (records && Array.isArray(records)) {
      for (const rec of records) {
        if (!rec || !isValidObjectId(String(rec.studentId)) || !VALID_ATTENDANCE_STATUSES.has(rec.status)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid studentId or status in records array.'
          });
        }
      }

      for (const rec of records) {
        await AttendanceRecord.findOneAndUpdate(
          { sessionId: session._id, studentId: rec.studentId },
          {
            $set: {
              subjectId: session.subjectId,
              date: session.date,
              dateString: session.dateString,
              status: rec.status,
              remarks: asCleanString(rec.remarks || '', 200),
              markedAt: new Date()
            }
          },
          { upsert: true, runValidators: true }
        );
      }

      const counts = await AttendanceRecord.aggregate([
        { $match: { sessionId: session._id } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]);

      let present = 0;
      let absent = 0;
      let leave = 0;
      let total = 0;

      counts.forEach((c) => {
        total += c.count;
        if (c._id === 'Present') present = c.count;
        else if (c._id === 'Absent') absent = c.count;
        else if (c._id === 'Leave') leave = c.count;
      });

      session.totalStudents = total;
      session.presentCount = present;
      session.absentCount = absent;
      session.leaveCount = leave;
      session.markedBy = req.user._id;
    }

    await session.save();

    await recordAudit({
      req,
      action: 'ATTENDANCE_SESSION_UPDATED',
      targetType: 'AttendanceSession',
      targetId: session._id,
      details: `Updated session on ${session.dateString}`
    });

    res.status(200).json({
      success: true,
      message: 'Session attendance updated successfully',
      data: session
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete an attendance session and its records
// @route   DELETE /api/attendance/sessions/:id
// @access  Private (Admin or Subject Teacher)
exports.deleteSession = async (req, res, next) => {
  try {
    const session = await AttendanceSession.findById(req.params.id);
    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Attendance session not found'
      });
    }

    const subject = await Subject.findById(session.subjectId);
    if (subject && !(await ensureSubjectAccess(req.user, subject))) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only an administrator or the assigned subject teacher can delete this session.'
      });
    }

    await AttendanceRecord.deleteMany({ sessionId: session._id });
    await AttendanceSession.findByIdAndDelete(session._id);

    await recordAudit({
      req,
      action: 'ATTENDANCE_SESSION_DELETED',
      targetType: 'AttendanceSession',
      targetId: session._id,
      details: `Deleted session for ${subject ? subject.subjectCode : session.subjectId} on ${session.dateString}`
    });

    res.status(200).json({
      success: true,
      message: 'Attendance session and its records deleted successfully.'
    });
  } catch (err) {
    next(err);
  }
};
