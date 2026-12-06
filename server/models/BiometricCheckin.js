const mongoose = require('mongoose');

const biometricCheckinSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    dateString: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    mode: { type: String, enum: ['Face', 'WebAuthn'], default: 'Face' },
    confidenceScore: { type: Number, min: 0, max: 100, default: 95 },
    consentVerified: { type: Boolean, required: true, default: false },
    snapshotDigest: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['Pending', 'Verified', 'Rejected'], default: 'Pending', index: true },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    remarks: { type: String, trim: true, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('BiometricCheckin', biometricCheckinSchema);
