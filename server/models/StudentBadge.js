const mongoose = require('mongoose');

const studentBadgeSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true
    },
    badgeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Badge',
      required: true
    },
    badgeCode: {
      type: String,
      required: true,
      trim: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    reason: {
      type: String,
      default: ''
    },
    awardedAt: {
      type: Date,
      default: Date.now
    }
  },
  { timestamps: true }
);

studentBadgeSchema.index({ studentId: 1, badgeCode: 1 }, { unique: true });

module.exports = mongoose.model('StudentBadge', studentBadgeSchema);
