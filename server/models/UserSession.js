const mongoose = require('mongoose');

const userSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    userModel: { type: String, enum: ['User', 'Student'], required: true },
    role: { type: String, required: true },
    refreshTokenHash: { type: String, required: true, index: true },
    deviceLabel: { type: String, trim: true, default: 'Web Browser' },
    ipAddress: { type: String, trim: true, default: '' },
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revoked: { type: Boolean, default: false }
  },
  { timestamps: true }
);

userSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('UserSession', userSessionSchema);
