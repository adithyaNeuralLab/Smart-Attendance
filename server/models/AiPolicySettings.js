const mongoose = require('mongoose');

const aiPolicySettingsSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    allowExternalPii: { type: Boolean, default: false },
    assistantEnabled: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

aiPolicySettingsSchema.index({ campusId: 1 }, { unique: true });

module.exports = mongoose.model('AiPolicySettings', aiPolicySettingsSchema);
