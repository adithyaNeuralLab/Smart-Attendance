const mongoose = require('mongoose');

const ptmSlotSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    facultyName: { type: String, required: true, trim: true },
    department: { type: String, trim: true, default: '' },
    dateString: { type: String, required: true, trim: true }, // YYYY-MM-DD
    startTime: { type: String, required: true, trim: true }, // HH:MM
    endTime: { type: String, required: true, trim: true }, // HH:MM
    mode: { type: String, enum: ['In-Person', 'Online'], default: 'In-Person' },
    locationOrLink: { type: String, trim: true, default: 'Faculty Cabin' },
    status: { type: String, enum: ['available', 'booked', 'cancelled'], default: 'available' },
    bookedByParentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    bookedByParentName: { type: String, trim: true, default: '' },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', default: null },
    studentName: { type: String, trim: true, default: '' },
    studentUsn: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    bookedAt: { type: Date, default: null },
    reminderSentAt: { type: Date, default: null }
  },
  { timestamps: true }
);

ptmSlotSchema.index({ campusId: 1, dateString: 1, startTime: 1 });
ptmSlotSchema.index({ facultyId: 1, dateString: 1 });

module.exports = mongoose.model('PtmSlot', ptmSlotSchema);
