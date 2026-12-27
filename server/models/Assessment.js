const mongoose = require('mongoose');

const assessmentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140
    },
    type: {
      type: String,
      enum: ['IA1', 'IA2', 'Assignment', 'Lab', 'Quiz'],
      required: true,
      index: true
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: true,
      index: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    department: {
      type: String,
      trim: true,
      default: ''
    },
    semester: {
      type: Number,
      min: 1,
      max: 8,
      default: 1
    },
    section: {
      type: String,
      trim: true,
      uppercase: true,
      default: 'A'
    },
    maxMarks: {
      type: Number,
      required: true,
      min: 1,
      max: 500
    },
    weight: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: 20
    },
    date: {
      type: Date,
      required: true
    },
    dateString: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    // HoD Approval Lock
    locked: {
      type: Boolean,
      default: false,
      index: true
    },
    lockedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    lockedByName: {
      type: String,
      default: ''
    },
    lockedAt: {
      type: Date,
      default: null
    },
    // Optional NBA/NAAC CO/PO Outcome Mapping
    coPoEnabled: {
      type: Boolean,
      default: false
    },
    courseOutcomes: {
      type: [String],
      default: []
    },
    programOutcomes: {
      type: [String],
      default: []
    },
    coAttainmentTargetPct: {
      type: Number,
      default: 60,
      min: 0,
      max: 100
    }
  },
  { timestamps: true }
);

assessmentSchema.index({ subjectId: 1, dateString: -1 });

module.exports = mongoose.model('Assessment', assessmentSchema);
