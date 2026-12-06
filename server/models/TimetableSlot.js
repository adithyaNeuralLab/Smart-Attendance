const mongoose = require('mongoose');

const timetableSlotSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },
    dayOfWeek: { type: Number, required: true, min: 0, max: 6 }, // 0=Sun ... 6=Sat
    startTime: { type: String, required: true, trim: true }, // HH:MM (24h)
    endTime: { type: String, required: true, trim: true },
    room: { type: String, trim: true, default: 'Room 101' },
    department: { type: String, required: true, trim: true },
    semester: { type: Number, required: true, min: 1, max: 8 },
    section: { type: String, required: true, trim: true, uppercase: true }
  },
  { timestamps: true }
);

timetableSlotSchema.index({ dayOfWeek: 1, department: 1, semester: 1, section: 1 });

module.exports = mongoose.model('TimetableSlot', timetableSlotSchema);
