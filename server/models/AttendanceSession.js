const mongoose = require('mongoose');

const attendanceSessionSchema = new mongoose.Schema(
  {
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    date: { type: Date, required: true },
    dateString: { type: String, required: true, index: true },
    department: { type: String, required: true },
    semester: { type: Number, required: true },
    section: { type: String, required: true },
    markedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    markingMode: {
      type: String,
      enum: ['Manual', 'QR', 'GPS', 'Biometric', 'RFID', 'OfflineSync'],
      default: 'Manual'
    },
    clientSyncId: { type: String, default: '' },
    totalStudents: { type: Number, default: 0 },
    presentCount: { type: Number, default: 0 },
    absentCount: { type: Number, default: 0 },
    leaveCount: { type: Number, default: 0 },
    scheduledStartTime: { type: String, default: '' }, // HH:MM
    periodNumber: { type: Number, default: null }, // 1..8
    room: { type: String, trim: true, default: '' },
    startDelayMinutes: { type: Number, default: 0 },
    remarks: { type: String, default: '' },
    // Digital Register Signing (Faculty & HoD verification)
    signedByFaculty: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      name: { type: String, default: '' },
      signedAt: { type: Date, default: null },
      signatureHash: { type: String, default: '' }
    },
    signedByHod: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      name: { type: String, default: '' },
      signedAt: { type: Date, default: null },
      signatureHash: { type: String, default: '' }
    }
  },
  { timestamps: true }
);

attendanceSessionSchema.index({ subjectId: 1, dateString: 1 }, { unique: true });
attendanceSessionSchema.index({ date: -1 });

module.exports = mongoose.model('AttendanceSession', attendanceSessionSchema);
