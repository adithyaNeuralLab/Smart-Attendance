const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const Student = require('../models/Student');

const STAFF_ROLES = new Set(['admin', 'hod', 'coordinator', 'teacher', 'staff']);
const TEACHING_ROLES = new Set(['admin', 'hod', 'coordinator', 'teacher']);

const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized. Please log in to access this resource.'
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256']
    });
  } catch (jwtErr) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token. Please log in again.'
    });
  }

  try {
    if (decoded.role === 'student') {
      const student = await Student.findById(decoded.id).select('-passwordHash');
      if (!student) {
        return res.status(401).json({
          success: false,
          message: 'The student belonging to this token no longer exists.'
        });
      }

      req.user = {
        _id: student._id,
        id: student._id,
        name: student.name,
        usn: student.usn,
        email: student.email,
        department: student.department,
        semester: student.semester,
        section: student.section,
        phone: student.phone,
        campusId: student.campusId || null,
        twoFactorEnabled: Boolean(student.twoFactorEnabled),
        biometricConsent: student.biometricConsent || { consented: false },
        role: 'student'
      };
      return next();
    }

    if (!STAFF_ROLES.has(decoded.role) && decoded.role !== 'parent') {
      return res.status(401).json({
        success: false,
        message: 'Invalid token role.'
      });
    }

    const user = await User.findById(decoded.id).select('-passwordHash');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'The user belonging to this token no longer exists.'
      });
    }

    req.user = user;
    next();
  } catch (dbErr) {
    next(dbErr);
  }
};

const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Administrator privileges are required for this action.'
    });
  }
  next();
};

const requireHoDOrAdmin = (req, res, next) => {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'hod')) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. HoD or Administrator privileges required.'
    });
  }
  next();
};

const requireTeacherOrAdmin = (req, res, next) => {
  if (!req.user || !TEACHING_ROLES.has(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Authorized faculty or administrator access required.'
    });
  }
  next();
};

const requireStudent = (req, res, next) => {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Student portal access required.'
    });
  }
  next();
};

const requireParent = (req, res, next) => {
  if (!req.user || req.user.role !== 'parent') {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Parent/Guardian portal access required.'
    });
  }
  next();
};

module.exports = {
  protect,
  requireAdmin,
  requireHoDOrAdmin,
  requireTeacherOrAdmin,
  requireStudent,
  requireParent,
  STAFF_ROLES,
  TEACHING_ROLES
};
