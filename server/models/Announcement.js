const mongoose = require('mongoose');

const receiptSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    userRole: { type: String, default: 'student' },
    userName: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const announcementSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 3000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, trim: true, default: '' },
    createdByRole: { type: String, default: 'teacher' },

    // Targeting rules (empty/null means all in campus)
    targetRoles: {
      type: [String],
      default: ['all']
    },
    targetDepartment: { type: String, trim: true, default: '' },
    targetSemester: { type: Number, default: null },
    targetSection: { type: String, trim: true, uppercase: true, default: '' },
    targetSubjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null },

    // Safe attachment metadata (reuses PDF/PNG/JPG upload guard)
    attachment: {
      fileName: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      sizeBytes: { type: Number, default: 0 },
      storageKey: { type: String, default: '' }
    },

    pinned: { type: Boolean, default: false },
    expiresAt: { type: Date, default: null },
    acknowledgementRequired: { type: Boolean, default: false },
    readReceipts: { type: [receiptSchema], default: [] },
    acknowledgements: { type: [receiptSchema], default: [] }
  },
  { timestamps: true }
);

announcementSchema.index({ campusId: 1, pinned: -1, createdAt: -1 });
announcementSchema.index({ expiresAt: 1 });

module.exports = mongoose.model('Announcement', announcementSchema);
