const mongoose = require('mongoose');

const attendanceRecordSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'AttendanceSession', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    date: { type: Date, required: true },
    dateString: { type: String, required: true },
    status: {
      type: String,
      enum: ['Present', 'Absent', 'Leave'],
      required: true
    },
    markingMethod: {
      type: String,
      enum: ['Manual', 'QR', 'GPS', 'Biometric', 'RFID', 'LeaveReconciliation', 'OfflineSync'],
      default: 'Manual'
    },
    geoLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      distanceMeters: { type: Number, default: null }
    },
    markedAt: { type: Date, default: Date.now },
    remarks: { type: String, default: '' },
    changeHistory: [
      {
        previousStatus: String,
        newStatus: String,
        changedBy: mongoose.Schema.Types.ObjectId,
        changedByName: String,
        reason: String,
        changedAt: { type: Date, default: Date.now }
      }
    ]
  },
  { timestamps: true }
);

attendanceRecordSchema.index({ sessionId: 1, studentId: 1 }, { unique: true });
attendanceRecordSchema.index({ studentId: 1, subjectId: 1 });
attendanceRecordSchema.index({ studentId: 1, date: -1 });

module.exports = mongoose.model('AttendanceRecord', attendanceRecordSchema);
