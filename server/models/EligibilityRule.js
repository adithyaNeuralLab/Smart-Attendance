const mongoose = require('mongoose');

const eligibilityRuleSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    scope: {
      type: String,
      enum: ['institution', 'department', 'semester', 'subject'],
      required: true
    },
    department: { type: String, trim: true, default: '' },
    semester: { type: Number, min: 1, max: 8, default: null },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },
    minPercentage: { type: Number, required: true, min: 0, max: 100, default: 75 },
    condonationMinPercentage: { type: Number, min: 0, max: 100, default: 65 },
    academicYear: { type: String, trim: true, default: '2026-2027' },
    description: { type: String, trim: true, default: '' },
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

eligibilityRuleSchema.index({ scope: 1, department: 1, semester: 1, subjectId: 1 });

module.exports = mongoose.model('EligibilityRule', eligibilityRuleSchema);
