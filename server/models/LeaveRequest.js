const mongoose = require('mongoose');

const leaveRequestSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    leaveType: {
      type: String,
      enum: ['Medical', 'Academic / Event', 'Personal', 'Duty Leave'],
      default: 'Medical'
    },
    reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 500 },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', index: true },
    // Multi-level approval tracking
    approvalStage: { type: String, enum: ['Faculty', 'HoD', 'Completed'], default: 'Faculty' },
    facultyReview: {
      status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      remarks: { type: String, default: '' },
      reviewedAt: { type: Date, default: null }
    },
    hodReview: {
      status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'NotRequired'], default: 'NotRequired' },
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      remarks: { type: String, default: '' },
      reviewedAt: { type: Date, default: null }
    },
    attachment: {
      fileName: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      sizeBytes: { type: Number, default: 0 },
      storageKey: { type: String, default: '' }
    },
    reconciledCount: { type: Number, default: 0 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewRemarks: { type: String, trim: true, maxlength: 300, default: '' },
    reviewedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

leaveRequestSchema.index({ studentId: 1, createdAt: -1 });
leaveRequestSchema.index({ status: 1, startDate: 1 });

module.exports = mongoose.model('LeaveRequest', leaveRequestSchema);
