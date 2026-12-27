const mongoose = require('mongoose');

const markEntrySchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      index: true
    },
    assessmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Assessment',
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
    marks: {
      type: Number,
      required: true,
      min: 0,
      default: 0
    },
    absentFlag: {
      type: Boolean,
      default: false
    },
    remarks: {
      type: String,
      trim: true,
      maxlength: 200,
      default: ''
    },
    enteredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  { timestamps: true }
);

markEntrySchema.index({ studentId: 1, assessmentId: 1 }, { unique: true });

module.exports = mongoose.model('MarkEntry', markEntrySchema);
