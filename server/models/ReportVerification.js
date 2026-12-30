const mongoose = require('mongoose');

const reportVerificationSchema = new mongoose.Schema(
  {
    reportId: { type: String, required: true, unique: true, trim: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    campusName: { type: String, trim: true, default: 'Main Engineering Campus' },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    format: { type: String, enum: ['pdf', 'xlsx'], required: true },
    sha256Hash: { type: String, required: true, trim: true },
    payloadHash: { type: String, required: true, trim: true },
    rowCount: { type: Number, default: 0 },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    generatedByName: { type: String, trim: true, default: 'System' },
    generatedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

reportVerificationSchema.index({ campusId: 1, generatedAt: -1 });

module.exports = mongoose.model('ReportVerification', reportVerificationSchema);
