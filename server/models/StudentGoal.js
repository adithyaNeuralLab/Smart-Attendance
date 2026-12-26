const mongoose = require('mongoose');

const studentGoalSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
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
    targetPercentage: {
      type: Number,
      required: true,
      min: 50,
      max: 100,
      default: 85
    },
    reminderEnabled: {
      type: Boolean,
      default: true
    },
    lastRemindedAt: {
      type: Date,
      default: null
    }
  },
  { timestamps: true }
);

studentGoalSchema.index({ studentId: 1, subjectId: 1 }, { unique: true });

module.exports = mongoose.model('StudentGoal', studentGoalSchema);
