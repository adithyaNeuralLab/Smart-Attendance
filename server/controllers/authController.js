const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const {
  calculatePercentage,
  getAttendanceStatus,
  calculateEligibilityAdvice
} = require('../utils/attendanceMath');
const { asCleanString, validatePassword } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

const generateToken = (payload) =>
  jwt.sign(payload, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRE
  });

// @desc    Teacher/Admin Login
// @route   POST /api/auth/login or POST /api/auth/teacher-login
// @access  Public
exports.login = async (req, res, next) => {
  try {
    const email = asCleanString(req.body.email, 150).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email address and password.'
      });
    }

    const user = await User.findOne({ email });
    const isMatch = user ? await user.comparePassword(password) : false;

    // Generic error message prevents user enumeration
    if (!user || !isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email address or password.'
      });
    }

    const token = generateToken({
      id: user._id,
      role: user.role,
      name: user.name,
      email: user.email
    });

    await recordAudit({
      req,
      actor: user,
      action: 'USER_LOGIN',
      targetType: 'User',
      targetId: user._id,
      details: `${user.role} signed in (${user.email})`
    });

    res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Student Login with USN and Password
// @route   POST /api/auth/student-login
// @access  Public
exports.studentLogin = async (req, res, next) => {
  try {
    const cleanUSN = asCleanString(req.body.usn, 40).toUpperCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!cleanUSN || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both your University Seat Number (USN) and password.'
      });
    }

    const student = await Student.findOne({ usn: cleanUSN });
    const isMatch = student ? await student.comparePassword(password) : false;

    if (!student || !isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid USN or password.'
      });
    }

    const token = generateToken({
      id: student._id,
      role: 'student',
      name: student.name,
      usn: student.usn,
      email: student.email
    });

    await recordAudit({
      req,
      actor: { _id: student._id, role: 'student', name: student.name, usn: student.usn },
      action: 'STUDENT_LOGIN',
      targetType: 'Student',
      targetId: student._id,
      details: `Student signed in (${student.usn})`
    });

    res.status(200).json({
      success: true,
      message: 'Student login successful',
      token,
      user: {
        id: student._id,
        name: student.name,
        usn: student.usn,
        email: student.email,
        department: student.department,
        semester: student.semester,
        section: student.section,
        phone: student.phone,
        role: 'student'
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get Current Student's Personal Attendance Dashboard Data (Strictly Own Records)
// @route   GET /api/auth/student-dashboard
// @access  Private (Student only)
exports.getStudentDashboardData = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student record not found'
      });
    }

    const subjectAttendance = await AttendanceRecord.aggregate([
      { $match: { studentId: student._id } },
      {
        $group: {
          _id: '$subjectId',
          totalConducted: { $sum: 1 },
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          leave: { $sum: { $cond: [{ $eq: ['$status', 'Leave'] }, 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'subjects',
          localField: '_id',
          foreignField: '_id',
          as: 'subjectInfo'
        }
      },
      { $unwind: '$subjectInfo' },
      { $sort: { 'subjectInfo.subjectCode': 1 } }
    ]);

    let overallPresent = 0;
    let overallAbsent = 0;
    let overallLeave = 0;
    let totalClassesConducted = 0;

    const subjectsBreakdown = subjectAttendance.map((item) => {
      const eligible = item.present + item.absent;
      const pct = calculatePercentage(item.present, item.absent);
      const advice = calculateEligibilityAdvice(item.present, item.absent, 75);

      totalClassesConducted += item.totalConducted;
      overallPresent += item.present;
      overallAbsent += item.absent;
      overallLeave += item.leave;

      return {
        subjectId: item._id,
        subjectName: item.subjectInfo.subjectName,
        subjectCode: item.subjectInfo.subjectCode,
        totalConducted: item.totalConducted,
        eligibleClasses: eligible,
        present: item.present,
        absent: item.absent,
        leave: item.leave,
        percentage: pct,
        status: getAttendanceStatus(pct),
        eligibilityAdvice: advice
      };
    });

    const overallEligible = overallPresent + overallAbsent;
    const overallPercentage = calculatePercentage(overallPresent, overallAbsent);
    const overallStatus = getAttendanceStatus(overallPercentage);
    const overallAdvice = calculateEligibilityAdvice(overallPresent, overallAbsent, 75);

    const recentRecords = await AttendanceRecord.find({ studentId: student._id })
      .populate('subjectId', 'subjectName subjectCode')
      .sort({ date: -1 })
      .limit(25);

    const leaveRequests = await LeaveRequest.find({ studentId: student._id })
      .populate('subjectId', 'subjectName subjectCode')
      .sort({ createdAt: -1 })
      .limit(10);

    res.status(200).json({
      success: true,
      student: {
        id: student._id,
        name: student.name,
        usn: student.usn,
        email: student.email,
        department: student.department,
        semester: student.semester,
        section: student.section,
        phone: student.phone
      },
      analytics: {
        totalClassesConducted,
        eligibleClasses: overallEligible,
        classesAttended: overallPresent,
        classesMissed: overallAbsent,
        classesOnLeave: overallLeave,
        overallPercentage,
        attendanceStatus: overallStatus,
        eligibilityAdvice: overallAdvice,
        subjectsBreakdown,
        recentRecords,
        leaveRequests
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
// @access  Public
exports.logout = async (req, res) => {
  res.setHeader('Clear-Site-Data', '"storage"');
  res.status(200).json({
    success: true,
    message: 'User logged out successfully.'
  });
};

// @desc    Get current logged in user profile
// @route   GET /api/auth/me
// @access  Private
exports.getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: req.user
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Change logged-in user's password
// @route   PUT /api/auth/change-password
// @access  Private
exports.changePassword = async (req, res, next) => {
  try {
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both your current password and a new password.'
      });
    }

    const pwdError = validatePassword(newPassword, 6);
    if (pwdError) {
      return res.status(400).json({ success: false, message: pwdError });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from your current password.'
      });
    }

    if (req.user.role === 'student') {
      const student = await Student.findById(req.user.id);
      if (!student || !(await student.comparePassword(currentPassword))) {
        return res.status(401).json({
          success: false,
          message: 'Current password is incorrect.'
        });
      }
      student.passwordHash = await Student.hashPassword(newPassword);
      await student.save();
    } else {
      const user = await User.findById(req.user._id);
      if (!user || !(await user.comparePassword(currentPassword))) {
        return res.status(401).json({
          success: false,
          message: 'Current password is incorrect.'
        });
      }
      user.passwordHash = await User.hashPassword(newPassword);
      await user.save();
    }

    await recordAudit({
      req,
      action: 'PASSWORD_CHANGED',
      targetType: req.user.role === 'student' ? 'Student' : 'User',
      targetId: req.user.id || req.user._id,
      details: 'Account password updated'
    });

    res.status(200).json({
      success: true,
      message: 'Password updated successfully.'
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update logged-in user's profile (phone / name)
// @route   PUT /api/auth/profile
// @access  Private
exports.updateProfile = async (req, res, next) => {
  try {
    const phone = req.body.phone !== undefined ? asCleanString(req.body.phone, 25) : undefined;
    const name = req.body.name !== undefined ? asCleanString(req.body.name, 100) : undefined;

    if (req.user.role === 'student') {
      const student = await Student.findById(req.user.id);
      if (!student) {
        return res.status(404).json({ success: false, message: 'Student not found' });
      }
      if (phone !== undefined) student.phone = phone;
      await student.save();

      return res.status(200).json({
        success: true,
        message: 'Profile updated successfully.',
        user: {
          id: student._id,
          name: student.name,
          usn: student.usn,
          email: student.email,
          department: student.department,
          semester: student.semester,
          section: student.section,
          phone: student.phone,
          role: 'student'
        }
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (name && name.length >= 2) user.name = name;
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Register initial Admin account (only allowed when no admin exists)
// @route   POST /api/auth/setup-admin
// @access  Public
exports.setupAdmin = async (req, res, next) => {
  try {
    const adminCount = await User.countDocuments({ role: 'admin' });
    if (adminCount > 0) {
      return res.status(403).json({
        success: false,
        message: 'An administrator account already exists. Please login using your admin credentials.'
      });
    }

    const name = asCleanString(req.body.name, 100);
    const email = asCleanString(req.body.email, 150).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const department = asCleanString(req.body.department, 100) || 'Administration';

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, and password.'
      });
    }

    const pwdError = validatePassword(password, 8);
    if (pwdError) {
      return res.status(400).json({ success: false, message: pwdError });
    }

    const passwordHash = await User.hashPassword(password);
    const admin = await User.create({
      name,
      email,
      passwordHash,
      role: 'admin',
      department
    });

    const token = generateToken({
      id: admin._id,
      role: admin.role,
      name: admin.name,
      email: admin.email
    });

    await recordAudit({
      req,
      actor: admin,
      action: 'ADMIN_INITIAL_SETUP',
      targetType: 'User',
      targetId: admin._id,
      details: `Initial admin account created (${admin.email})`
    });

    res.status(201).json({
      success: true,
      message: 'Initial administrator account created successfully',
      token,
      user: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        department: admin.department
      }
    });
  } catch (err) {
    next(err);
  }
};
