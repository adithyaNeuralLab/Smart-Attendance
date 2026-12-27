const mongoose = require('mongoose');

const semesterResultSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    academicYear: {
      type: String,
      default: '2026-2027',
      trim: true
    },
    semester: {
      type: Number,
      required: true,
      min: 1,
      max: 8
    },
    subjectResults: [
      {
        subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject' },
        subjectCode: { type: String, default: '' },
        subjectName: { type: String, default: '' },
        credits: { type: Number, default: 4 },
        weightedPercentage: { type: Number, default: 0 },
        grade: { type: String, default: 'F' },
        gradePoint: { type: Number, default: 0 },
        passed: { type: Boolean, default: false }
      }
    ],
    totalCredits: {
      type: Number,
      default: 0
    },
    sgpa: {
      type: Number,
      default: 0,
      min: 0,
      max: 10
    },
    cgpa: {
      type: Number,
      default: 0,
      min: 0,
      max: 10
    },
    locked: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

semesterResultSchema.index({ studentId: 1, semester: 1, academicYear: 1 }, { unique: true });

module.exports = mongoose.model('SemesterResult', semesterResultSchema);
