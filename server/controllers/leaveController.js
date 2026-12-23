const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const LeaveRequest = require('../models/LeaveRequest');
const Subject = require('../models/Subject');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const AttendanceSession = require('../models/AttendanceSession');
const { isValidObjectId, isValidDateString, asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const { sendNotification } = require('../services/notificationService');
const { invalidateAttendanceCaches } = require('../services/cacheService');
const eventBus = require('../utils/eventBus');

const UPLOAD_DIR = path.resolve(__dirname, '../../uploads/leaves');
const ALLOWED_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg']);

function saveSafeAttachment(attachmentData) {
  if (!attachmentData || typeof attachmentData !== 'object') return null;
  const { fileName, mimeType, base64Data } = attachmentData;
  if (!fileName || !mimeType || !base64Data) return null;
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new Error('Only PDF, PNG, and JPEG supporting documents are allowed.');
  }
  const cleanB64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0 || buffer.length > 1024 * 1024) {
    throw new Error('Attachment file must be between 1 byte and 1 MB.');
  }

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const ext = mimeType === 'application/pdf' ? '.pdf' : mimeType === 'image/png' ? '.png' : '.jpg';
  const storageKey = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, storageKey), buffer);

  return {
    fileName: asCleanString(fileName, 120),
    mimeType,
    sizeBytes: buffer.length,
    storageKey
  };
}

function daysBetweenInclusive(startStr, endStr) {
  const s = new Date(`${startStr}T00:00:00Z`);
  const e = new Date(`${endStr}T00:00:00Z`);
  return Math.max(1, Math.round((e - s) / 86400000) + 1);
}

async function reconcileAttendanceForApprovedLeave(leave, reviewer) {
  const filter = {
    studentId: leave.studentId._id || leave.studentId,
    dateString: { $gte: leave.startDate, $lte: leave.endDate },
    status: 'Absent'
  };
  if (leave.subjectId) filter.subjectId = leave.subjectId;

  const matchingRecords = await AttendanceRecord.find(filter);
  let reconciled = 0;
  const affectedSessionIds = new Set();

  for (const rec of matchingRecords) {
    rec.changeHistory.push({
      previousStatus: rec.status,
      newStatus: 'Leave',
      changedBy: reviewer._id,
      changedByName: reviewer.name,
      reason: `Leave auto-reconciliation (${leave.leaveType})`,
      changedAt: new Date()
    });
    rec.status = 'Leave';
    rec.markingMethod = 'LeaveReconciliation';
    rec.remarks = `Approved ${leave.leaveType}`;
    await rec.save();
    reconciled++;
    affectedSessionIds.add(String(rec.sessionId));
  }

  for (const sessId of affectedSessionIds) {
    const counts = await AttendanceRecord.aggregate([
      { $match: { sessionId: new (require('mongoose').Types.ObjectId)(sessId) } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    let present = 0;
    let absent = 0;
    let lv = 0;
    counts.forEach((c) => {
      if (c._id === 'Present') present = c.count;
      else if (c._id === 'Absent') absent = c.count;
      else if (c._id === 'Leave') lv = c.count;
    });
    await AttendanceSession.findByIdAndUpdate(sessId, {
      presentCount: present,
      absentCount: absent,
      leaveCount: lv
    });
  }

  return reconciled;
}

exports.applyLeave = async (req, res, next) => {
  try {
    const startDate = asCleanString(req.body.startDate, 20);
    const endDate = asCleanString(req.body.endDate, 20);
    const leaveType = asCleanString(req.body.leaveType, 40) || 'Medical';
    const reason = asCleanString(req.body.reason, 500);
    const subjectId = req.body.subjectId || null;

    if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid startDate and endDate in YYYY-MM-DD format.'
      });
    }
    if (endDate < startDate) {
      return res.status(400).json({ success: false, message: 'End date cannot be earlier than start date.' });
    }
    if (!reason || reason.length < 5) {
      return res.status(400).json({ success: false, message: 'Please provide a clear reason (at least 5 characters).' });
    }
    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId.' });
    }

    let attachmentMeta = { fileName: '', mimeType: '', sizeBytes: 0, storageKey: '' };
    if (req.body.attachment) {
      try {
        const saved = saveSafeAttachment(req.body.attachment);
        if (saved) attachmentMeta = saved;
      } catch (attErr) {
        return res.status(400).json({ success: false, message: attErr.message });
      }
    }

    const daysCount = daysBetweenInclusive(startDate, endDate);
    const needsHodStage = daysCount >= 3 || leaveType === 'Duty Leave';

    const leave = await LeaveRequest.create({
      studentId: req.user.id,
      campusId: req.user.campusId || null,
      subjectId: subjectId || null,
      startDate,
      endDate,
      leaveType,
      reason,
      approvalStage: 'Faculty',
      hodReview: { status: needsHodStage ? 'Pending' : 'NotRequired' },
      attachment: attachmentMeta
    });

    await recordAudit({
      req,
      action: 'LEAVE_APPLIED',
      targetType: 'LeaveRequest',
      targetId: leave._id,
      details: `${req.user.usn} applied for ${leaveType} (${startDate} to ${endDate})`
    });

    await invalidateAttendanceCaches();
    eventBus.broadcast('leave_updated', { leaveId: leave._id, status: 'Pending', usn: req.user.usn });

    const populated = await LeaveRequest.findById(leave._id).populate('subjectId', 'subjectName subjectCode');

    res.status(201).json({
      success: true,
      message: 'Leave request submitted successfully.',
      data: populated
    });
  } catch (err) {
    next(err);
  }
};

exports.getMyLeaves = async (req, res, next) => {
  try {
    const [leaves, subjects, student] = await Promise.all([
      LeaveRequest.find({ studentId: req.user.id })
        .populate('subjectId', 'subjectName subjectCode')
        .populate('reviewedBy', 'name role')
        .sort({ createdAt: -1 }),
      Subject.find({
        department: req.user.department,
        semester: req.user.semester,
        section: req.user.section
      }).select('subjectName subjectCode'),
      Student.findById(req.user.id).select('leaveBalances')
    ]);

    res.status(200).json({
      success: true,
      count: leaves.length,
      data: leaves,
      subjects,
      leaveBalances: student?.leaveBalances || { medical: 10, academic: 8, duty: 10, personal: 5 }
    });
  } catch (err) {
    next(err);
  }
};

exports.getAllLeaves = async (req, res, next) => {
  try {
    const { status } = req.query;
    const query = {};
    if (status && ['Pending', 'Approved', 'Rejected'].includes(status)) {
      query.status = status;
    }

    const leaves = await LeaveRequest.find(query)
      .populate('studentId', 'name usn department semester section email leaveBalances')
      .populate('subjectId', 'subjectName subjectCode')
      .populate('reviewedBy', 'name email role')
      .sort({ createdAt: -1 })
      .limit(200);

    res.status(200).json({ success: true, count: leaves.length, data: leaves });
  } catch (err) {
    next(err);
  }
};

exports.reviewLeave = async (req, res, next) => {
  try {
    const { status, reviewRemarks } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Review status must be Approved or Rejected.' });
    }

    const leave = await LeaveRequest.findById(req.params.id).populate('studentId', 'name usn email leaveBalances');
    if (!leave) {
      return res.status(404).json({ success: false, message: 'Leave request not found.' });
    }

    const remarks = asCleanString(reviewRemarks || '', 300);

    if (status === 'Rejected') {
      leave.status = 'Rejected';
      leave.approvalStage = 'Completed';
      if (req.user.role === 'hod') {
        leave.hodReview = { status: 'Rejected', reviewedBy: req.user._id, remarks, reviewedAt: new Date() };
      } else {
        leave.facultyReview = { status: 'Rejected', reviewedBy: req.user._id, remarks, reviewedAt: new Date() };
      }
      leave.reviewRemarks = remarks;
      leave.reviewedBy = req.user._id;
      leave.reviewedAt = new Date();
    } else {
      // Multi-level: if HoD approval is required and reviewer is teacher (not HoD/admin), escalate to HoD
      const needsHod = leave.hodReview?.status === 'Pending';
      if (needsHod && req.user.role !== 'hod' && req.user.role !== 'admin') {
        leave.facultyReview = { status: 'Approved', reviewedBy: req.user._id, remarks, reviewedAt: new Date() };
        leave.approvalStage = 'HoD';
        leave.reviewRemarks = `Faculty approved (${req.user.name}); awaiting HoD final approval.`;
      } else {
        if (leave.facultyReview?.status === 'Pending') {
          leave.facultyReview = { status: 'Approved', reviewedBy: req.user._id, remarks, reviewedAt: new Date() };
        }
        if (needsHod) {
          leave.hodReview = { status: 'Approved', reviewedBy: req.user._id, remarks, reviewedAt: new Date() };
        }
        leave.status = 'Approved';
        leave.approvalStage = 'Completed';
        leave.reviewRemarks = remarks;
        leave.reviewedBy = req.user._id;
        leave.reviewedAt = new Date();

        // Deduct leave balance & reconcile any matching Absent records
        const daysCount = daysBetweenInclusive(leave.startDate, leave.endDate);
        const balField =
          leave.leaveType === 'Medical'
            ? 'leaveBalances.medical'
            : leave.leaveType === 'Duty Leave'
            ? 'leaveBalances.duty'
            : leave.leaveType === 'Personal'
            ? 'leaveBalances.personal'
            : 'leaveBalances.academic';

        await Student.findByIdAndUpdate(leave.studentId._id, { $inc: { [balField]: -daysCount } });
        leave.reconciledCount = await reconcileAttendanceForApprovedLeave(leave, req.user);
      }
    }

    await leave.save();

    if (leave.studentId) {
      await sendNotification({
        recipientId: leave.studentId._id,
        recipientRole: 'student',
        recipientName: leave.studentId.name,
        recipientContact: leave.studentId.email,
        channels: ['inApp', 'email'],
        category: 'Leave',
        title: `Leave Update: ${leave.status}`,
        message: `Your ${leave.leaveType} request (${leave.startDate} to ${leave.endDate}) is ${leave.status}. ${leave.reviewRemarks}`
      });
    }

    await recordAudit({
      req,
      action: `LEAVE_${leave.status.toUpperCase()}`,
      targetType: 'LeaveRequest',
      targetId: leave._id,
      details: `${leave.status} leave (${leave.approvalStage}) for ${leave.studentId ? leave.studentId.usn : leave.studentId}`
    });

    await invalidateAttendanceCaches();
    eventBus.broadcast('leave_updated', { leaveId: leave._id, status: leave.status });

    const populated = await LeaveRequest.findById(leave._id)
      .populate('studentId', 'name usn department semester section email leaveBalances')
      .populate('subjectId', 'subjectName subjectCode')
      .populate('reviewedBy', 'name email role');

    res.status(200).json({
      success: true,
      message: `Leave request ${leave.status.toLowerCase()} (${leave.approvalStage}).`,
      data: populated
    });
  } catch (err) {
    next(err);
  }
};

exports.downloadAttachment = async (req, res, next) => {
  try {
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave || !leave.attachment?.storageKey) {
      return res.status(404).json({ success: false, message: 'Attachment not found.' });
    }

    if (req.user.role === 'student' && String(leave.studentId) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const safeFile = path.basename(leave.attachment.storageKey);
    const fullPath = path.join(UPLOAD_DIR, safeFile);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, message: 'Attachment file missing on server.' });
    }

    res.setHeader('Content-Type', leave.attachment.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${leave.attachment.fileName || safeFile}"`);
    res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
};
