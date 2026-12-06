const LeaveRequest = require('../models/LeaveRequest');
const Subject = require('../models/Subject');
const { isValidObjectId, isValidDateString, asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

// @desc    Student applies for leave
// @route   POST /api/leaves
// @access  Private (Student only)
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
      return res.status(400).json({
        success: false,
        message: 'End date cannot be earlier than start date.'
      });
    }

    if (!reason || reason.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a clear reason (at least 5 characters).'
      });
    }

    if (subjectId && !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId.' });
    }

    const leave = await LeaveRequest.create({
      studentId: req.user.id,
      subjectId: subjectId || null,
      startDate,
      endDate,
      leaveType,
      reason
    });

    await recordAudit({
      req,
      action: 'LEAVE_APPLIED',
      targetType: 'LeaveRequest',
      targetId: leave._id,
      details: `${req.user.usn} applied for ${leaveType} (${startDate} to ${endDate})`
    });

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

// @desc    Get logged-in student's own leave requests & available subjects
// @route   GET /api/leaves/my
// @access  Private (Student only)
exports.getMyLeaves = async (req, res, next) => {
  try {
    const [leaves, subjects] = await Promise.all([
      LeaveRequest.find({ studentId: req.user.id })
        .populate('subjectId', 'subjectName subjectCode')
        .populate('reviewedBy', 'name role')
        .sort({ createdAt: -1 }),
      Subject.find({
        department: req.user.department,
        semester: req.user.semester,
        section: req.user.section
      }).select('subjectName subjectCode')
    ]);

    res.status(200).json({
      success: true,
      count: leaves.length,
      data: leaves,
      subjects
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get all student leave requests (Teacher / Admin)
// @route   GET /api/leaves
// @access  Private (Teacher or Admin)
exports.getAllLeaves = async (req, res, next) => {
  try {
    const { status } = req.query;
    const query = {};
    if (status && ['Pending', 'Approved', 'Rejected'].includes(status)) {
      query.status = status;
    }

    const leaves = await LeaveRequest.find(query)
      .populate('studentId', 'name usn department semester section email')
      .populate('subjectId', 'subjectName subjectCode')
      .populate('reviewedBy', 'name email role')
      .sort({ createdAt: -1 })
      .limit(200);

    res.status(200).json({
      success: true,
      count: leaves.length,
      data: leaves
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Approve or Reject a student leave request
// @route   PUT /api/leaves/:id/review
// @access  Private (Teacher or Admin)
exports.reviewLeave = async (req, res, next) => {
  try {
    const { status, reviewRemarks } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Review status must be Approved or Rejected.'
      });
    }

    const leave = await LeaveRequest.findById(req.params.id).populate('studentId', 'name usn');
    if (!leave) {
      return res.status(404).json({ success: false, message: 'Leave request not found.' });
    }

    leave.status = status;
    leave.reviewRemarks = asCleanString(reviewRemarks || '', 300);
    leave.reviewedBy = req.user._id;
    leave.reviewedAt = new Date();
    await leave.save();

    await recordAudit({
      req,
      action: `LEAVE_${status.toUpperCase()}`,
      targetType: 'LeaveRequest',
      targetId: leave._id,
      details: `${status} leave for ${leave.studentId ? leave.studentId.usn : leave.studentId}`
    });

    const populated = await LeaveRequest.findById(leave._id)
      .populate('studentId', 'name usn department semester section email')
      .populate('subjectId', 'subjectName subjectCode')
      .populate('reviewedBy', 'name email role');

    res.status(200).json({
      success: true,
      message: `Leave request ${status.toLowerCase()} successfully.`,
      data: populated
    });
  } catch (err) {
    next(err);
  }
};
