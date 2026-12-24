const mongoose = require('mongoose');

const fraudAlertSchema = new mongoose.Schema(
  {
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AttendanceSession',
      required: true,
      index: true
    },
    qrTokenId: {
      type: String,
      default: '',
      index: true
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    department: {
      type: String,
      default: '',
      index: true
    },
    dateString: {
      type: String,
      required: true
    },
    students: [
      {
        studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
        usn: { type: String, default: '' },
        name: { type: String, default: '' }
      }
    ],
    signals: [
      {
        code: { type: String, required: true },
        label: { type: String, required: true },
        weight: { type: Number, required: true },
        details: { type: String, default: '' },
        evidence: { type: mongoose.Schema.Types.Mixed, default: {} }
      }
    ],
    score: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      index: true
    },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium'
    },
    thresholdUsed: {
      type: Number,
      default: 40
    },
    status: {
      type: String,
      enum: ['open', 'dismissed', 'confirmed'],
      default: 'open',
      index: true
    },
    evidence: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    reviewedByName: {
      type: String,
      default: ''
    },
    reviewedAt: {
      type: Date,
      default: null
    },
    reviewNotes: {
      type: String,
      default: ''
    },
    actionTaken: {
      type: String,
      enum: ['none', 'marked_absent', 'warning_issued', 'dismissed_false_positive'],
      default: 'none'
    }
  },
  { timestamps: true }
);

fraudAlertSchema.index({ campusId: 1, status: 1, score: -1 });

module.exports = mongoose.model('FraudAlert', fraudAlertSchema);
