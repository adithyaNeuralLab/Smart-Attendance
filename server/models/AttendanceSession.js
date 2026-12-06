const mongoose = require('mongoose');

const attendanceSessionSchema = new mongoose.Schema(
  {
    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Subject',
      required: [true, 'Subject reference is required']
    },
    date: {
      type: Date,
      required: [true, 'Attendance date is required']
    },
    dateString: {
      type: String,
      required: [true, 'Date string (YYYY-MM-DD) is required'],
      index: true
    },
    department: {
      type: String,
      required: [true, 'Department is required']
    },
    semester: {
      type: Number,
      required: [true, 'Semester is required']
    },
    section: {
      type: String,
      required: [true, 'Section is required']
    },
    markedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User who marked attendance is required']
    },
    totalStudents: {
      type: Number,
      default: 0
    },
    presentCount: {
      type: Number,
      default: 0
    },
    absentCount: {
      type: Number,
      default: 0
    },
    leaveCount: {
      type: Number,
      default: 0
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

// Compound index to guarantee uniqueness: only 1 attendance session per subject per calendar day
attendanceSessionSchema.index({ subjectId: 1, dateString: 1 }, { unique: true });
attendanceSessionSchema.index({ date: -1 });

const AttendanceSession = mongoose.model('AttendanceSession', attendanceSessionSchema);
module.exports = AttendanceSession;
