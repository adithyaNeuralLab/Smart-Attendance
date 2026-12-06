const mongoose = require('mongoose');

const facultySubstitutionSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    timetableSlotId: { type: mongoose.Schema.Types.ObjectId, ref: 'TimetableSlot', default: null },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    originalTeacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', required: true },
    substituteTeacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', required: true },
    dateString: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, index: true },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    status: { type: String, enum: ['Active', 'Completed', 'Cancelled'], default: 'Active' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

facultySubstitutionSchema.index({ subjectId: 1, dateString: 1, substituteTeacherId: 1 });

module.exports = mongoose.model('FacultySubstitution', facultySubstitutionSchema);
