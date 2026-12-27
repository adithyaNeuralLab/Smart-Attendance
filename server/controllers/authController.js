const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const Student = require('../models/Student');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const UserSession = require('../models/UserSession');
const AcademicEvent = require('../models/AcademicEvent');
const FraudSettings = require('../models/FraudSettings');
const MarkEntry = require('../models/MarkEntry');
const { computeDeviceFingerprintHash } = require('../utils/fraudEngine');
const { computeAssessmentTrend } = require('../utils/marksMath');
const {
  calculatePercentage,
  getAttendanceStatus,
  calculateEligibilityAdvice
} = require('../utils/attendanceMath');
const { asCleanString, validatePassword, isValidObjectId } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const {
  sha256Hex,
  generateRandomToken,
  generateNumericOtp,
  generateBase32Secret,
  verifyTotp
} = require('../utils/cryptoSecurity');
const { sendNotification } = require('../services/notificationService');
const { resolveEligibilityThreshold } = require('../services/eligibilityService');
const { predictStudentTrajectory } = require('../utils/predictionEngine');

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

const generateAccessToken = (payload) =>
  jwt.sign(payload, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRE
  });

const generateChallengeToken = (payload) =>
  jwt.sign({ ...payload, purpose: '2fa_challenge' }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '5m'
  });

async function issueSessionAndTokens({ req, userDoc, userModel, tokenPayload }) {
  const token = generateAccessToken(tokenPayload);
  const rawRefresh = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'local';
  const deviceLabel = String(req.headers['user-agent'] || 'Web Browser').slice(0, 120);

  await UserSession.create({
    userId: userDoc._id,
    userModel,
    role: tokenPayload.role,
    refreshTokenHash: sha256Hex(rawRefresh),
    deviceLabel,
    ipAddress: String(ip).slice(0, 64),
    expiresAt
  });

  // Suspicious login check if IP changed from previous login
  if (userDoc.lastLoginIp && userDoc.lastLoginIp !== String(ip)) {
    await sendNotification({
      recipientId: userDoc._id,
      recipientRole: tokenPayload.role,
      recipientName: userDoc.name,
      recipientContact: userDoc.email,
      channels: ['inApp', 'email'],
      category: 'Security',
      title: 'New Sign-In Detected',
      message: `Your account signed in from a new IP/network (${ip}) at ${new Date().toLocaleString()}.`
    });
  }

  userDoc.failedLoginAttempts = 0;
  userDoc.lockUntil = null;
  userDoc.lastLoginIp = String(ip).slice(0, 64);
  userDoc.lastLoginAt = new Date();
  await userDoc.save();

  return { token, refreshToken: rawRefresh };
}

async function handleFailedAttempt(doc) {
  if (!doc) return;
  doc.failedLoginAttempts = (doc.failedLoginAttempts || 0) + 1;
  if (doc.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
    doc.lockUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
  }
  await doc.save();
}

// @desc    Staff / Faculty / HoD / Admin / Parent Login
// @route   POST /api/auth/login or POST /api/auth/teacher-login or /api/auth/parent-login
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
    if (user && user.lockUntil && user.lockUntil > new Date()) {
      return res.status(423).json({
        success: false,
        message:
          'Account temporarily locked due to multiple failed attempts. Try again in 15 minutes.'
      });
    }

    const isMatch = user ? await user.comparePassword(password) : false;
    if (!user || !isMatch) {
      if (user) await handleFailedAttempt(user);
      return res.status(401).json({
        success: false,
        message: 'Invalid email address or password.'
      });
    }

    if (user.twoFactorEnabled) {
      const otp = generateNumericOtp(6);
      user.emailOtpHash = sha256Hex(otp);
      user.emailOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
      await user.save();

      await sendNotification({
        recipientId: user._id,
        recipientRole: user.role,
        recipientName: user.name,
        recipientContact: user.email,
        channels: ['email', 'inApp'],
        category: 'Security',
        title: 'Two-Factor Verification Code',
        message: `Your one-time login verification code is ${otp}. Valid for 10 minutes.`
      });

      const challengeToken = generateChallengeToken({
        id: user._id,
        role: user.role,
        userModel: 'User'
      });

      return res.status(200).json({
        success: true,
        requiresTwoFactor: true,
        challengeToken,
        message: 'Two-factor verification code required.'
      });
    }

    const { token, refreshToken } = await issueSessionAndTokens({
      req,
      userDoc: user,
      userModel: 'User',
      tokenPayload: { id: user._id, role: user.role, name: user.name, email: user.email }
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
      refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department,
        campusId: user.campusId,
        twoFactorEnabled: user.twoFactorEnabled,
        linkedStudents: user.linkedStudents || []
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Student Login with USN and Password
// @route   POST /api/auth/student-login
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
    if (student && student.lockUntil && student.lockUntil > new Date()) {
      return res.status(423).json({
        success: false,
        message:
          'Student account temporarily locked due to multiple failed attempts. Try again in 15 minutes.'
      });
    }

    const isMatch = student ? await student.comparePassword(password) : false;
    if (!student || !isMatch) {
      if (student) await handleFailedAttempt(student);
      return res.status(401).json({
        success: false,
        message: 'Invalid USN or password.'
      });
    }

    // Non-invasive device binding (hashed userAgent + platform + stable client salt)
    const rawSalt = asCleanString(req.body.deviceSalt || req.headers['x-device-salt'] || '', 128);
    const rawPlatform = asCleanString(
      req.body.devicePlatform || req.headers['x-device-platform'] || 'web',
      80
    );
    const rawExplicitFp = asCleanString(
      req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || '',
      128
    );
    const ua = String(req.headers['user-agent'] || '').slice(0, 300);

    let incomingDeviceHash = '';
    if (rawSalt) {
      incomingDeviceHash = computeDeviceFingerprintHash({
        userAgent: ua,
        platform: rawPlatform,
        clientSalt: rawSalt
      });
    } else if (rawExplicitFp) {
      incomingDeviceHash = sha256Hex(rawExplicitFp);
    }

    if (incomingDeviceHash && env.ENABLE_DEVICE_BINDING) {
      const policy =
        (student.campusId &&
          (await FraudSettings.findOne({ campusId: student.campusId }).lean())) ||
        (await FraudSettings.findOne({ campusId: null }).lean());
      const enforceBinding = policy ? policy.enforceDeviceBinding !== false : true;

      if (enforceBinding) {
        if (!student.boundDevice || !student.boundDevice.fingerprintHash) {
          // First login binds this student to their primary device
          student.boundDevice = {
            fingerprintHash: incomingDeviceHash,
            platform: rawPlatform,
            userAgentSummary: ua.slice(0, 120),
            boundAt: new Date(),
            approvedBy: null
          };
          student.pendingDeviceApproval = {
            fingerprintHash: '',
            platform: '',
            userAgentSummary: '',
            requestedAt: null,
            status: 'none'
          };
          await student.save();

          await recordAudit({
            req,
            actor: { _id: student._id, role: 'student', name: student.name, usn: student.usn },
            action: 'STUDENT_DEVICE_BOUND',
            targetType: 'Student',
            targetId: student._id,
            details: `Bound primary device (${rawPlatform}, hash:${incomingDeviceHash.slice(0, 10)}) for ${student.usn}`
          });
        } else if (student.boundDevice.fingerprintHash !== incomingDeviceHash) {
          // Different device detected — queue for faculty / HoD approval
          student.pendingDeviceApproval = {
            fingerprintHash: incomingDeviceHash,
            platform: rawPlatform,
            userAgentSummary: ua.slice(0, 120),
            requestedAt: new Date(),
            status: 'pending'
          };
          await student.save();

          await recordAudit({
            req,
            actor: { _id: student._id, role: 'student', name: student.name, usn: student.usn },
            action: 'STUDENT_NEW_DEVICE_BLOCKED',
            targetType: 'Student',
            targetId: student._id,
            details: `Blocked login from unbound device (${rawPlatform}, hash:${incomingDeviceHash.slice(0, 10)}) for ${student.usn}; awaiting faculty/HoD approval`
          });

          return res.status(403).json({
            success: false,
            code: 'DEVICE_APPROVAL_REQUIRED',
            requiresDeviceApproval: true,
            message:
              'New device detected. Faculty or HoD approval is required before signing in from this device.'
          });
        }
      }
    }

    if (student.twoFactorEnabled) {
      const otp = generateNumericOtp(6);
      student.emailOtpHash = sha256Hex(otp);
      student.emailOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
      await student.save();

      await sendNotification({
        recipientId: student._id,
        recipientRole: 'student',
        recipientName: student.name,
        recipientContact: student.email,
        channels: ['email', 'inApp'],
        category: 'Security',
        title: 'Student 2FA Code',
        message: `Your student portal login code is ${otp}. Valid for 10 minutes.`
      });

      const challengeToken = generateChallengeToken({
        id: student._id,
        role: 'student',
        userModel: 'Student'
      });

      return res.status(200).json({
        success: true,
        requiresTwoFactor: true,
        challengeToken,
        message: 'Two-factor verification code required.'
      });
    }

    const { token, refreshToken } = await issueSessionAndTokens({
      req,
      userDoc: student,
      userModel: 'Student',
      tokenPayload: {
        id: student._id,
        role: 'student',
        name: student.name,
        usn: student.usn,
        email: student.email
      }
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
      refreshToken,
      user: {
        id: student._id,
        name: student.name,
        usn: student.usn,
        email: student.email,
        department: student.department,
        semester: student.semester,
        section: student.section,
        phone: student.phone,
        campusId: student.campusId,
        twoFactorEnabled: student.twoFactorEnabled,
        role: 'student'
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Verify 2FA TOTP or Email OTP Challenge
// @route   POST /api/auth/2fa/verify
exports.verifyTwoFactorChallenge = async (req, res, next) => {
  try {
    const { challengeToken, code } = req.body;
    if (!challengeToken || !code) {
      return res
        .status(400)
        .json({ success: false, message: 'Challenge token and verification code are required.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(challengeToken, env.JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded.purpose !== '2fa_challenge') throw new Error('Invalid challenge');
    } catch (e) {
      return res.status(401).json({ success: false, message: 'Invalid or expired 2FA challenge.' });
    }

    const cleanCode = String(code).trim();
    if (decoded.userModel === 'Student') {
      const student = await Student.findById(decoded.id);
      if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });
      const validOtp =
        student.emailOtpExpires &&
        student.emailOtpExpires > new Date() &&
        student.emailOtpHash === sha256Hex(cleanCode);
      if (!validOtp) {
        return res
          .status(401)
          .json({ success: false, message: 'Invalid or expired verification code.' });
      }
      student.emailOtpHash = '';
      student.emailOtpExpires = null;
      const { token, refreshToken } = await issueSessionAndTokens({
        req,
        userDoc: student,
        userModel: 'Student',
        tokenPayload: {
          id: student._id,
          role: 'student',
          name: student.name,
          usn: student.usn,
          email: student.email
        }
      });
      return res.status(200).json({
        success: true,
        token,
        refreshToken,
        user: {
          id: student._id,
          name: student.name,
          usn: student.usn,
          email: student.email,
          department: student.department,
          semester: student.semester,
          section: student.section,
          role: 'student'
        }
      });
    }

    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    const validTotp = user.twoFactorSecret && verifyTotp(user.twoFactorSecret, cleanCode);
    const validOtp =
      user.emailOtpExpires &&
      user.emailOtpExpires > new Date() &&
      user.emailOtpHash === sha256Hex(cleanCode);

    if (!validTotp && !validOtp) {
      return res.status(401).json({ success: false, message: 'Invalid or expired 2FA code.' });
    }

    user.emailOtpHash = '';
    user.emailOtpExpires = null;
    const { token, refreshToken } = await issueSessionAndTokens({
      req,
      userDoc: user,
      userModel: 'User',
      tokenPayload: { id: user._id, role: user.role, name: user.name, email: user.email }
    });

    res.status(200).json({
      success: true,
      token,
      refreshToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department,
        twoFactorEnabled: user.twoFactorEnabled
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Rotate Refresh Token & Issue Fresh Access Token
// @route   POST /api/auth/refresh
exports.refreshToken = async (req, res, next) => {
  try {
    const rawRefresh = asCleanString(req.body.refreshToken, 128);
    if (!rawRefresh) {
      return res.status(400).json({ success: false, message: 'Refresh token is required.' });
    }

    const hash = sha256Hex(rawRefresh);
    const session = await UserSession.findOne({ refreshTokenHash: hash, revoked: false });
    if (!session || session.expiresAt < new Date()) {
      return res.status(401).json({ success: false, message: 'Invalid or expired refresh token.' });
    }

    const newRaw = generateRandomToken(32);
    session.refreshTokenHash = sha256Hex(newRaw);
    session.lastActiveAt = new Date();
    await session.save();

    let payload;
    if (session.userModel === 'Student') {
      const st = await Student.findById(session.userId);
      if (!st) return res.status(401).json({ success: false, message: 'Student not found.' });
      payload = { id: st._id, role: 'student', name: st.name, usn: st.usn, email: st.email };
    } else {
      const u = await User.findById(session.userId);
      if (!u) return res.status(401).json({ success: false, message: 'User not found.' });
      payload = { id: u._id, role: u.role, name: u.name, email: u.email };
    }

    const token = generateAccessToken(payload);
    res.status(200).json({ success: true, token, refreshToken: newRaw });
  } catch (err) {
    next(err);
  }
};

// @desc    Get Active Devices/Sessions for Logged-in User
// @route   GET /api/auth/sessions
exports.getMySessions = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const sessions = await UserSession.find({ userId, revoked: false })
      .select('-refreshTokenHash')
      .sort({ lastActiveAt: -1 });
    res.status(200).json({ success: true, data: sessions });
  } catch (err) {
    next(err);
  }
};

// @desc    Revoke a Specific Device/Session
// @route   DELETE /api/auth/sessions/:id
exports.revokeMySession = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid session ID.' });
    }
    const userId = req.user.id || req.user._id;
    const session = await UserSession.findOne({ _id: req.params.id, userId });
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found.' });
    }
    session.revoked = true;
    await session.save();
    res.status(200).json({ success: true, message: 'Device session revoked.' });
  } catch (err) {
    next(err);
  }
};

// @desc    Setup & Enable / Disable Two-Factor Authentication
// @route   POST /api/auth/2fa/setup
exports.setupTwoFactor = async (req, res, next) => {
  try {
    const secret = generateBase32Secret(20);
    const label = encodeURIComponent(`SmartAttendance:${req.user.email || req.user.usn}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=SmartAttendance`;

    if (req.user.role !== 'student') {
      await User.findByIdAndUpdate(req.user._id, { twoFactorSecret: secret });
    }
    res.status(200).json({ success: true, secret, otpauthUrl });
  } catch (err) {
    next(err);
  }
};

// @route   POST /api/auth/2fa/toggle
exports.toggleTwoFactor = async (req, res, next) => {
  try {
    const enabled = Boolean(req.body.enabled);
    if (req.user.role === 'student') {
      await Student.findByIdAndUpdate(req.user.id, { twoFactorEnabled: enabled });
    } else {
      await User.findByIdAndUpdate(req.user._id, { twoFactorEnabled: enabled });
    }
    await recordAudit({
      req,
      action: enabled ? '2FA_ENABLED' : '2FA_DISABLED',
      targetType: req.user.role === 'student' ? 'Student' : 'User',
      targetId: req.user.id || req.user._id,
      details: `2FA set to ${enabled}`
    });
    res
      .status(200)
      .json({
        success: true,
        twoFactorEnabled: enabled,
        message: `Two-factor authentication ${enabled ? 'enabled' : 'disabled'}.`
      });
  } catch (err) {
    next(err);
  }
};

// @desc    Request Password Reset OTP via Email Verification
// @route   POST /api/auth/forgot-password
exports.forgotPassword = async (req, res, next) => {
  try {
    const identifier = asCleanString(req.body.identifier, 150);
    if (!identifier) {
      return res.status(400).json({ success: false, message: 'Provide email address or USN.' });
    }

    const otp = generateNumericOtp(6);
    const otpHash = sha256Hex(otp);
    const exp = new Date(Date.now() + 15 * 60 * 1000);

    const user = await User.findOne({ email: identifier.toLowerCase() });
    if (user) {
      user.resetTokenHash = otpHash;
      user.resetTokenExpires = exp;
      await user.save();
      await sendNotification({
        recipientId: user._id,
        recipientRole: user.role,
        recipientName: user.name,
        recipientContact: user.email,
        channels: ['email'],
        category: 'Security',
        title: 'Password Reset Verification Code',
        message: `Your password reset code is ${otp}. Valid for 15 minutes.`
      });
    } else {
      const student = await Student.findOne({
        $or: [{ usn: identifier.toUpperCase() }, { email: identifier.toLowerCase() }]
      });
      if (student) {
        student.resetTokenHash = otpHash;
        student.resetTokenExpires = exp;
        await student.save();
        await sendNotification({
          recipientId: student._id,
          recipientRole: 'student',
          recipientName: student.name,
          recipientContact: student.email,
          channels: ['email'],
          category: 'Security',
          title: 'Student Password Reset Code',
          message: `Your password reset code is ${otp}. Valid for 15 minutes.`
        });
      }
    }

    res.status(200).json({
      success: true,
      message:
        'If a matching account exists, a verification code has been dispatched to the registered email.'
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Reset Password with Verification Code
// @route   POST /api/auth/reset-password
exports.resetPassword = async (req, res, next) => {
  try {
    const identifier = asCleanString(req.body.identifier, 150);
    const code = asCleanString(req.body.code, 20);
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (!identifier || !code || !newPassword) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'Identifier, verification code, and new password are required.'
        });
    }
    const pwdErr = validatePassword(newPassword, 6);
    if (pwdErr) return res.status(400).json({ success: false, message: pwdErr });

    const hash = sha256Hex(code);
    const user = await User.findOne({
      email: identifier.toLowerCase(),
      resetTokenHash: hash,
      resetTokenExpires: { $gt: new Date() }
    });

    if (user) {
      user.passwordHash = await User.hashPassword(newPassword);
      user.resetTokenHash = '';
      user.resetTokenExpires = null;
      user.failedLoginAttempts = 0;
      user.lockUntil = null;
      await user.save();
      return res.status(200).json({ success: true, message: 'Password reset successfully.' });
    }

    const student = await Student.findOne({
      $or: [{ usn: identifier.toUpperCase() }, { email: identifier.toLowerCase() }],
      resetTokenHash: hash,
      resetTokenExpires: { $gt: new Date() }
    });
    if (student) {
      student.passwordHash = await Student.hashPassword(newPassword);
      student.resetTokenHash = '';
      student.resetTokenExpires = null;
      student.failedLoginAttempts = 0;
      student.lockUntil = null;
      await student.save();
      return res.status(200).json({ success: true, message: 'Password reset successfully.' });
    }

    return res.status(400).json({ success: false, message: 'Invalid or expired reset code.' });
  } catch (err) {
    next(err);
  }
};

// @desc    Get Current Student's Personal Attendance Dashboard Data (+ AI Prediction & Calendar)
// @route   GET /api/auth/student-dashboard
exports.getStudentDashboardData = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) {
      return res.status(404).json({ success: false, message: 'Student record not found' });
    }

    const thresholdPct = await resolveEligibilityThreshold({
      campusId: student.campusId,
      department: student.department,
      semester: student.semester
    });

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

    const subjectsBreakdown = [];
    for (const item of subjectAttendance) {
      const eligible = item.present + item.absent;
      const subjThreshold = await resolveEligibilityThreshold({
        campusId: student.campusId,
        department: student.department,
        semester: student.semester,
        subjectId: item._id
      });
      const pct = calculatePercentage(item.present, item.absent);
      const advice = calculateEligibilityAdvice(item.present, item.absent, subjThreshold);

      totalClassesConducted += item.totalConducted;
      overallPresent += item.present;
      overallAbsent += item.absent;
      overallLeave += item.leave;

      subjectsBreakdown.push({
        subjectId: item._id,
        subjectName: item.subjectInfo.subjectName,
        subjectCode: item.subjectInfo.subjectCode,
        totalConducted: item.totalConducted,
        eligibleClasses: eligible,
        present: item.present,
        absent: item.absent,
        leave: item.leave,
        percentage: pct,
        requiredPercentage: subjThreshold,
        status: getAttendanceStatus(pct, subjThreshold),
        eligibilityAdvice: advice
      });
    }

    const overallEligible = overallPresent + overallAbsent;
    const overallPercentage = calculatePercentage(overallPresent, overallAbsent);
    const overallStatus = getAttendanceStatus(overallPercentage, thresholdPct);
    const overallAdvice = calculateEligibilityAdvice(overallPresent, overallAbsent, thresholdPct);

    const [allRecordsAsc, studentMarks] = await Promise.all([
      AttendanceRecord.find({ studentId: student._id }).sort({ date: 1 }).lean(),
      MarkEntry.find({ studentId: student._id })
        .populate('assessmentId', 'maxMarks dateString')
        .sort({ createdAt: 1 })
        .lean()
    ]);
    const markPoints = studentMarks
      .filter((m) => m.assessmentId && m.assessmentId.maxMarks > 0)
      .map((m) => ({
        dateString: m.assessmentId.dateString || '',
        percentage: m.absentFlag ? 0 : (m.marks / m.assessmentId.maxMarks) * 100
      }))
      .sort((a, b) => a.dateString.localeCompare(b.dateString));
    const assessmentTrend = computeAssessmentTrend(markPoints);
    const prediction = predictStudentTrajectory(
      allRecordsAsc,
      student.internalScore ?? 78,
      thresholdPct,
      20,
      assessmentTrend
    );

    const recentRecords = await AttendanceRecord.find({ studentId: student._id })
      .populate('subjectId', 'subjectName subjectCode')
      .sort({ date: -1 })
      .limit(25);

    const [leaveRequests, calendarEvents] = await Promise.all([
      LeaveRequest.find({ studentId: student._id })
        .populate('subjectId', 'subjectName subjectCode')
        .sort({ createdAt: -1 })
        .limit(10),
      AcademicEvent.find({
        $or: [{ department: '' }, { department: student.department }]
      })
        .sort({ startDate: 1 })
        .limit(20)
    ]);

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
        phone: student.phone,
        rfidUid: student.rfidUid || '',
        internalScore: student.internalScore,
        leaveBalances: student.leaveBalances,
        biometricConsent: student.biometricConsent
      },
      analytics: {
        thresholdPercentage: thresholdPct,
        totalClassesConducted,
        eligibleClasses: overallEligible,
        classesAttended: overallPresent,
        classesMissed: overallAbsent,
        classesOnLeave: overallLeave,
        overallPercentage,
        attendanceStatus: overallStatus,
        eligibilityAdvice: overallAdvice,
        prediction,
        subjectsBreakdown,
        recentRecords,
        leaveRequests,
        calendarEvents
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.logout = async (req, res) => {
  res.setHeader('Clear-Site-Data', '"storage"');
  res.status(200).json({ success: true, message: 'User logged out successfully.' });
};

exports.getMe = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, user: req.user });
  } catch (err) {
    next(err);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const currentPassword =
      typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both your current password and a new password.'
      });
    }

    const pwdError = validatePassword(newPassword, 6);
    if (pwdError) return res.status(400).json({ success: false, message: pwdError });

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from your current password.'
      });
    }

    if (req.user.role === 'student') {
      const student = await Student.findById(req.user.id);
      if (!student || !(await student.comparePassword(currentPassword))) {
        return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
      }
      student.passwordHash = await Student.hashPassword(newPassword);
      await student.save();
    } else {
      const user = await User.findById(req.user._id);
      if (!user || !(await user.comparePassword(currentPassword))) {
        return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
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

    res.status(200).json({ success: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
};

exports.updateProfile = async (req, res, next) => {
  try {
    const phone = req.body.phone !== undefined ? asCleanString(req.body.phone, 25) : undefined;
    const name = req.body.name !== undefined ? asCleanString(req.body.name, 100) : undefined;

    if (req.user.role === 'student') {
      const student = await Student.findById(req.user.id);
      if (!student) return res.status(404).json({ success: false, message: 'Student not found' });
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
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (name && name.length >= 2) user.name = name;
    if (phone !== undefined) user.phone = phone;
    if (req.body.notificationPrefs && typeof req.body.notificationPrefs === 'object') {
      user.notificationPrefs = {
        email: Boolean(req.body.notificationPrefs.email),
        sms: Boolean(req.body.notificationPrefs.sms),
        whatsapp: Boolean(req.body.notificationPrefs.whatsapp),
        inApp: Boolean(req.body.notificationPrefs.inApp)
      };
    }
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department,
        phone: user.phone,
        notificationPrefs: user.notificationPrefs
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.setupAdmin = async (req, res, next) => {
  try {
    const adminCount = await User.countDocuments({ role: 'admin' });
    if (adminCount > 0) {
      return res.status(403).json({
        success: false,
        message:
          'An administrator account already exists. Please login using your admin credentials.'
      });
    }

    const name = asCleanString(req.body.name, 100);
    const email = asCleanString(req.body.email, 150).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const department = asCleanString(req.body.department, 100) || 'Administration';

    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ success: false, message: 'Please provide name, email, and password.' });
    }

    const pwdError = validatePassword(password, 8);
    if (pwdError) return res.status(400).json({ success: false, message: pwdError });

    const passwordHash = await User.hashPassword(password);
    const admin = await User.create({ name, email, passwordHash, role: 'admin', department });

    const token = generateAccessToken({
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
