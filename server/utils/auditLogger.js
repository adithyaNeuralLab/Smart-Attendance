const AuditLog = require('../models/AuditLog');

/**
 * Record an administrative or security-relevant event asynchronously
 * without blocking or failing the primary API response.
 */
async function recordAudit({ req, actor, action, targetType = 'System', targetId = '', details = '' }) {
  try {
    const user = actor || (req && req.user) || {};
    const ip =
      (req && (req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || req.socket?.remoteAddress)) ||
      'local';

    await AuditLog.create({
      actorId: user._id || user.id || null,
      actorRole: user.role || 'system',
      actorName: user.name || user.usn || 'System',
      actorIdentifier: user.email || user.usn || '',
      action,
      targetType,
      targetId: targetId ? String(targetId) : '',
      details: String(details || '').slice(0, 500),
      ipAddress: String(ip).slice(0, 64)
    });
  } catch (err) {
    // Never fail an API request due to audit logging issues
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[AuditLog Warning]', err.message);
    }
  }
}

module.exports = { recordAudit };
