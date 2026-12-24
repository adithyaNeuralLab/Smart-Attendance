const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    actorRole: {
      type: String,
      enum: ['admin', 'hod', 'coordinator', 'teacher', 'staff', 'student', 'parent', 'system'],
      default: 'system'
    },
    actorName: {
      type: String,
      trim: true,
      default: 'System'
    },
    actorIdentifier: {
      type: String,
      trim: true,
      default: ''
    },
    action: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    targetType: {
      type: String,
      trim: true,
      default: 'System'
    },
    targetId: {
      type: String,
      trim: true,
      default: ''
    },
    details: {
      type: String,
      trim: true,
      default: ''
    },
    ipAddress: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

auditLogSchema.index({ createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);
module.exports = AuditLog;
