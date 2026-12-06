const AuditLog = require('../models/AuditLog');

// @desc    Get recent security & activity audit logs
// @route   GET /api/audit
// @access  Private (Admin only)
exports.getAuditLogs = async (req, res, next) => {
  try {
    const { action, role, limit = 100 } = req.query;
    const query = {};
    if (action && typeof action === 'string') query.action = action.trim();
    if (role && ['admin', 'teacher', 'student', 'system'].includes(role)) query.actorRole = role;

    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));

    const logs = await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(limitNum);

    res.status(200).json({
      success: true,
      count: logs.length,
      data: logs
    });
  } catch (err) {
    next(err);
  }
};
