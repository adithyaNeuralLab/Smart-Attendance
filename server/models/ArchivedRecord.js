const mongoose = require('mongoose');

const archivedRecordSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    academicYear: { type: String, required: true, trim: true },
    department: { type: String, required: true, trim: true },
    semester: { type: Number, required: true, min: 1, max: 8 },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    archivedByName: { type: String, trim: true, default: '' },
    summaryStats: {
      totalStudents: { type: Number, default: 0 },
      averagePercentage: { type: Number, default: 0 },
      eligibleCount: { type: Number, default: 0 },
      defaultersCount: { type: Number, default: 0 }
    },
    studentTranscripts: [
      {
        usn: String,
        name: String,
        section: String,
        totalEligible: Number,
        present: Number,
        absent: Number,
        leave: Number,
        percentage: Number,
        status: String,
        internalScore: Number,
        recentWindowPercentage: Number,
        consecutiveAbsences: Number,
        assessmentDeltaPct: Number,
        thresholdPercentage: Number,
        finalDefaulter: Boolean
      }
    ]
  },
  { timestamps: true }
);

module.exports = mongoose.model('ArchivedRecord', archivedRecordSchema);
