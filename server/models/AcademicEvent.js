const mongoose = require('mongoose');

const academicEventSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    eventType: {
      type: String,
      enum: ['Holiday', 'Exam', 'Deadline', 'Event'],
      required: true,
      default: 'Event'
    },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    department: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, maxlength: 400, default: '' }
  },
  { timestamps: true }
);

academicEventSchema.index({ startDate: 1, endDate: 1 });

module.exports = mongoose.model('AcademicEvent', academicEventSchema);
