const mongoose = require('mongoose');

const reportTemplateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    fields: {
      type: [String],
      default: ['usn', 'name', 'department', 'semester', 'section', 'present', 'absent', 'leave', 'percentage', 'status']
    },
    filters: {
      department: { type: String, default: '' },
      semester: { type: String, default: '' },
      section: { type: String, default: '' },
      status: { type: String, default: '' }
    },
    groupBy: { type: String, enum: ['none', 'department', 'semester', 'status'], default: 'none' },
    scheduleFrequency: { type: String, enum: ['manual', 'daily', 'weekly', 'monthly'], default: 'manual' },
    lastRunAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReportTemplate', reportTemplateSchema);
