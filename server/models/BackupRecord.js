const mongoose = require('mongoose');

const backupRecordSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true, trim: true },
    encrypted: { type: Boolean, default: true },
    sizeBytes: { type: Number, default: 0 },
    checksumSha256: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: 'System' },
    retentionDays: { type: Number, default: 30 },
    expiresAt: { type: Date, default: null },
    collectionsSummary: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

module.exports = mongoose.model('BackupRecord', backupRecordSchema);
