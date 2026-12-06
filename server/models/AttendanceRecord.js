const mongoose = require('mongoose');

const attendanceRecordSchema = new mongoose.Schema(
  {
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AttendanceSession',
      required: [true, 'Session reference is required'],
      index: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: [true, 'Student reference is required'],
      index: true
    },
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: [true, 'Subject reference is required'],
      index: true
    },
    date: {
      type: Date,
      required: [true, 'Date is required']
    },
    dateString: {
      type: String,
      required: true
    },
    status: {
      type: String,
      enum: {
        values: ['Present', 'Absent', 'Leave'],
        message: '{VALUE} is not a valid attendance status. Must be Present, Absent, or Leave.'
      },
      required: [true, 'Attendance status is required']
    },
    markedAt: {
      type: Date,
      default: Date.now
    },
    remarks: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

// Guarantee a student cannot have duplicate records in the same session
attendanceRecordSchema.index({ sessionId: 1, studentId: 1 }, { unique: true });
attendanceRecordSchema.index({ studentId: 1, subjectId: 1 });
attendanceRecordSchema.index({ studentId: 1, date: -1 });

const AttendanceRecord = mongoose.model('AttendanceRecord', attendanceRecordSchema);
module.exports = AttendanceRecord;
