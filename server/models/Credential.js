const mongoose = require('mongoose');

const credentialSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    userModel: { type: String, enum: ['User', 'Student'], required: true },
    userRole: { type: String, required: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    credentialID: { type: String, required: true, unique: true, trim: true }, // base64url
    publicKey: { type: Buffer, required: true },
    counter: { type: Number, default: 0 },
    transports: { type: [String], default: [] },
    deviceType: {
      type: String,
      enum: ['singleDevice', 'multiDevice'],
      default: 'singleDevice'
    },
    backedUp: { type: Boolean, default: false },
    deviceName: { type: String, trim: true, default: 'Passkey Device', maxlength: 100 },
    lastUsedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

credentialSchema.index({ userId: 1, userModel: 1 });

module.exports = mongoose.model('Credential', credentialSchema);
