const FraudAlert = require('../models/FraudAlert');
const FraudSettings = require('../models/FraudSettings');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const AttendanceSession = require('../models/AttendanceSession');
const env = require('../config/env');
const { DEFAULT_FRAUD_POLICY } = require('../utils/fraudEngine');
const { asCleanString, isValidObjectId } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const { invalidateAttendanceCaches } = require('../services/cacheService');
const { sendNotification } = require('../services/notificationService');
const { AppError } = require('../utils/AppError');

function buildCampusScope(user) {
  const filter = {};
  if (user && user.campusId) {
    filter.$or = [{ campusId: user.campusId }, { campusId: null }];
  }
  if (user && user.role === 'hod' && user.department) {
    filter.department = user.department;
  }
  return filter;
}

// GET /api/v1/fraud/alerts
exports.getFraudAlerts = async (req, res, next) => {
  try {
    const { status, minScore, subjectId, limit = 100 } = req.query;
    const filter = buildCampusScope(req.user);

    if (status && ['open', 'dismissed', 'confirmed'].includes(String(status))) {
      filter.status = String(status);
    }
    if (minScore !== undefined && minScore !== '' && !Number.isNaN(Number(minScore))) {
      filter.score = { $gte: Number(minScore) };
    }
    if (subjectId) {
      if (!isValidObjectId(String(subjectId))) {
        return next(AppError.badRequest('Invalid subjectId parameter.'));
      }
      filter.subjectId = subjectId;
    }

    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));

    const [alerts, statusBuckets, pendingDevicesCount] = await Promise.all([
      FraudAlert.find(filter)
        .populate('subjectId', 'subjectCode subjectName department semester section')
        .populate('sessionId', 'dateString presentCount absentCount markingMode')
        .populate('reviewedBy', 'name role')
        .sort({ status: -1, score: -1, createdAt: -1 })
        .limit(safeLimit)
        .lean(),
      FraudAlert.aggregate([
        { $match: buildCampusScope(req.user) },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Student.countDocuments({
        'pendingDeviceApproval.status': 'pending',
        ...(req.user.campusId
          ? { $or: [{ campusId: req.user.campusId }, { campusId: null }] }
          : {}),
        ...(req.user.role === 'hod' && req.user.department
          ? { department: req.user.department }
          : {})
      })
    ]);

    const summary = {
      total: 0,
      open: 0,
      confirmed: 0,
      dismissed: 0,
      pendingDeviceApprovals: pendingDevicesCount
    };
    for (const b of statusBuckets) {
      if (summary[b._id] !== undefined) summary[b._id] = b.count;
      summary.total += b.count;
    }

    res.status(200).json({
      success: true,
      summary,
      count: alerts.length,
      data: alerts
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/fraud/alerts/:id
exports.getFraudAlertById = async (req, res, next) => {
  try {
    const alert = await FraudAlert.findById(req.params.id)
      .populate('subjectId', 'subjectCode subjectName department semester section')
      .populate('sessionId', 'dateString presentCount absentCount markingMode')
      .populate('reviewedBy', 'name role')
      .lean();

    if (!alert) {
      return next(AppError.notFound('Fraud alert not found.'));
    }
    if (
      req.user.campusId &&
      alert.campusId &&
      String(alert.campusId) !== String(req.user.campusId)
    ) {
      return next(AppError.forbidden('Access denied for fraud alert outside your campus scope.'));
    }

    res.status(200).json({ success: true, data: alert });
  } catch (err) {
    next(err);
  }
};

// PUT /api/v1/fraud/alerts/:id/review
exports.reviewFraudAlert = async (req, res, next) => {
  try {
    const status = asCleanString(req.body.status, 20).toLowerCase();
    const reviewNotes = asCleanString(req.body.reviewNotes || '', 400);
    const markAbsent = Boolean(req.body.markAbsent);

    if (!['dismissed', 'confirmed'].includes(status)) {
      return next(AppError.badRequest("Review status must be 'dismissed' or 'confirmed'."));
    }

    const alert = await FraudAlert.findById(req.params.id);
    if (!alert) {
      return next(AppError.notFound('Fraud alert not found.'));
    }
    if (
      req.user.campusId &&
      alert.campusId &&
      String(alert.campusId) !== String(req.user.campusId)
    ) {
      return next(AppError.forbidden('Access denied for fraud alert outside your campus scope.'));
    }

    alert.status = status;
    alert.reviewedBy = req.user._id;
    alert.reviewedByName = req.user.name;
    alert.reviewedAt = new Date();
    alert.reviewNotes = reviewNotes;

    let revokedCount = 0;
    if (status === 'confirmed' && markAbsent && alert.students.length > 0) {
      const studentIds = alert.students.map((s) => s.studentId);
      const records = await AttendanceRecord.find({
        sessionId: alert.sessionId,
        studentId: { $in: studentIds },
        status: 'Present'
      });

      for (const rec of records) {
        rec.changeHistory.push({
          previousStatus: rec.status,
          newStatus: 'Absent',
          changedBy: req.user._id,
          changedByName: req.user.name,
          reason: `Proxy fraud confirmed: ${reviewNotes || alert.signals.map((s) => s.code).join(', ')}`,
          changedAt: new Date()
        });
        rec.status = 'Absent';
        rec.remarks = 'Revoked (confirmed proxy attendance)';
        await rec.save();
        revokedCount++;
      }

      if (revokedCount > 0) {
        const counts = await AttendanceRecord.aggregate([
          { $match: { sessionId: alert.sessionId } },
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
        await AttendanceSession.findByIdAndUpdate(alert.sessionId, {
          totalStudents: total,
          presentCount: present,
          absentCount: absent,
          leaveCount: leave
        });
        await invalidateAttendanceCaches();
      }
      alert.actionTaken = 'marked_absent';
    } else {
      alert.actionTaken = status === 'confirmed' ? 'warning_issued' : 'dismissed_false_positive';
    }

    await alert.save();

    await recordAudit({
      req,
      action: status === 'confirmed' ? 'FRAUD_ALERT_CONFIRMED' : 'FRAUD_ALERT_DISMISSED',
      targetType: 'FraudAlert',
      targetId: alert._id,
      details: `${req.user.name} (${req.user.role}) marked fraud alert ${status} (score=${alert.score}, revoked=${revokedCount}, notes='${reviewNotes}')`
    });

    res.status(200).json({
      success: true,
      message: `Fraud alert ${status}.${revokedCount > 0 ? ` ${revokedCount} record(s) revoked to Absent.` : ''}`,
      revokedCount,
      data: alert
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/fraud/settings
exports.getFraudSettings = async (req, res, next) => {
  try {
    const campusId = req.user.campusId || null;
    const saved =
      (campusId && (await FraudSettings.findOne({ campusId }).lean())) ||
      (await FraudSettings.findOne({ campusId: null }).lean());

    const settings = {
      ...DEFAULT_FRAUD_POLICY,
      alertThreshold: env.FRAUD_ALERT_THRESHOLD,
      defaultRotationIntervalSeconds: env.FRAUD_QR_ROTATION_SECONDS,
      ...(saved || {})
    };

    res.status(200).json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
};

// PUT /api/v1/fraud/settings (HoD / Admin configurable false-positive threshold)
exports.updateFraudSettings = async (req, res, next) => {
  try {
    const campusId = req.user.campusId || null;
    const updates = { updatedBy: req.user._id };

    if (req.body.alertThreshold !== undefined) {
      const val = Number(req.body.alertThreshold);
      if (Number.isNaN(val) || val < 10 || val > 95) {
        return next(AppError.badRequest('alertThreshold must be between 10 and 95.'));
      }
      updates.alertThreshold = val;
    }

    if (req.body.highSeverityThreshold !== undefined) {
      const val = Number(req.body.highSeverityThreshold);
      if (Number.isNaN(val) || val < 30 || val > 100) {
        return next(AppError.badRequest('highSeverityThreshold must be between 30 and 100.'));
      }
      updates.highSeverityThreshold = val;
    }

    if (req.body.maxFacultyDistanceMeters !== undefined) {
      const val = Number(req.body.maxFacultyDistanceMeters);
      if (Number.isNaN(val) || val < 15 || val > 2000) {
        return next(AppError.badRequest('maxFacultyDistanceMeters must be between 15 and 2000.'));
      }
      updates.maxFacultyDistanceMeters = val;
    }

    if (req.body.ipClusterWindowSeconds !== undefined) {
      const val = Number(req.body.ipClusterWindowSeconds);
      if (Number.isNaN(val) || val < 1 || val > 60) {
        return next(AppError.badRequest('ipClusterWindowSeconds must be between 1 and 60.'));
      }
      updates.ipClusterWindowSeconds = val;
    }

    if (req.body.maxTravelSpeedKmh !== undefined) {
      const val = Number(req.body.maxTravelSpeedKmh);
      if (Number.isNaN(val) || val < 20 || val > 500) {
        return next(AppError.badRequest('maxTravelSpeedKmh must be between 20 and 500.'));
      }
      updates.maxTravelSpeedKmh = val;
    }

    if (req.body.defaultRotationIntervalSeconds !== undefined) {
      const val = Number(req.body.defaultRotationIntervalSeconds);
      if (Number.isNaN(val) || val < 15 || val > 30) {
        return next(
          AppError.badRequest('defaultRotationIntervalSeconds must be between 15 and 30.')
        );
      }
      updates.defaultRotationIntervalSeconds = val;
    }

    if (req.body.requireProximityChallengeByDefault !== undefined) {
      updates.requireProximityChallengeByDefault = Boolean(
        req.body.requireProximityChallengeByDefault
      );
    }

    if (req.body.enforceDeviceBinding !== undefined) {
      updates.enforceDeviceBinding = Boolean(req.body.enforceDeviceBinding);
    }

    const doc = await FraudSettings.findOneAndUpdate(
      { campusId },
      { $set: updates },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    await recordAudit({
      req,
      action: 'FRAUD_SETTINGS_UPDATED',
      targetType: 'FraudSettings',
      targetId: doc._id,
      details: `Updated fraud policy: alertThreshold=${doc.alertThreshold}, maxFacultyDistanceMeters=${doc.maxFacultyDistanceMeters}, enforceDeviceBinding=${doc.enforceDeviceBinding}`
    });

    res.status(200).json({
      success: true,
      message: 'Anti-proxy fraud detection settings updated.',
      data: doc
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/fraud/device-requests
exports.getPendingDeviceRequests = async (req, res, next) => {
  try {
    const filter = {
      'pendingDeviceApproval.status': 'pending',
      ...(req.user.campusId ? { $or: [{ campusId: req.user.campusId }, { campusId: null }] } : {}),
      ...(req.user.role === 'hod' && req.user.department ? { department: req.user.department } : {})
    };

    const students = await Student.find(filter)
      .select('name usn email department semester section boundDevice pendingDeviceApproval')
      .sort({ 'pendingDeviceApproval.requestedAt': -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: students.length,
      data: students
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/v1/fraud/device-requests/:studentId/review
exports.reviewDeviceRequest = async (req, res, next) => {
  try {
    const decision = asCleanString(req.body.decision, 20).toLowerCase();
    if (!['approve', 'reject'].includes(decision)) {
      return next(AppError.badRequest("Decision must be 'approve' or 'reject'."));
    }

    const student = await Student.findById(req.params.studentId);
    if (!student) {
      return next(AppError.notFound('Student not found.'));
    }
    if (
      req.user.campusId &&
      student.campusId &&
      String(student.campusId) !== String(req.user.campusId)
    ) {
      return next(AppError.forbidden('Access denied for student outside your campus scope.'));
    }
    if (!student.pendingDeviceApproval || student.pendingDeviceApproval.status !== 'pending') {
      return next(
        AppError.badRequest('No pending device approval request exists for this student.')
      );
    }

    const pendingHash = student.pendingDeviceApproval.fingerprintHash;
    const pendingPlatform = student.pendingDeviceApproval.platform;
    const pendingUa = student.pendingDeviceApproval.userAgentSummary;

    if (decision === 'approve') {
      student.boundDevice = {
        fingerprintHash: pendingHash,
        platform: pendingPlatform,
        userAgentSummary: pendingUa,
        boundAt: new Date(),
        approvedBy: req.user._id
      };
      student.pendingDeviceApproval = {
        fingerprintHash: '',
        platform: '',
        userAgentSummary: '',
        requestedAt: null,
        status: 'approved'
      };
    } else {
      student.pendingDeviceApproval.status = 'rejected';
    }

    await student.save();

    await sendNotification({
      recipientId: student._id,
      recipientRole: 'student',
      recipientName: student.name,
      recipientContact: student.email,
      channels: ['inApp', 'email'],
      category: 'Security',
      title: `Device Change Request ${decision === 'approve' ? 'Approved' : 'Rejected'}`,
      message:
        decision === 'approve'
          ? `Your new device (${pendingPlatform}) has been approved by ${req.user.name}. You may now sign in.`
          : `Your new device login request was rejected by ${req.user.name}. Contact your faculty if this was you.`
    });

    await recordAudit({
      req,
      action: decision === 'approve' ? 'STUDENT_DEVICE_APPROVED' : 'STUDENT_DEVICE_REJECTED',
      targetType: 'Student',
      targetId: student._id,
      details: `${req.user.name} (${req.user.role}) ${decision}d new device (${pendingPlatform}, hash:${pendingHash.slice(0, 10)}) for ${student.usn}`
    });

    res.status(200).json({
      success: true,
      message: `Student device request ${decision}d.`,
      data: {
        studentId: student._id,
        usn: student.usn,
        boundDevice: student.boundDevice,
        pendingDeviceApproval: student.pendingDeviceApproval
      }
    });
  } catch (err) {
    next(err);
  }
};
