const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    userRole: { type: String, required: true },
    deviceLabel: { type: String, trim: true, default: 'Web Browser', maxlength: 100 },
    endpoint: { type: String, required: true, trim: true },
    keys: {
      p256dh: { type: String, required: true, trim: true },
      auth: { type: String, required: true, trim: true }
    },
    userAgent: { type: String, trim: true, default: '', maxlength: 240 },
    active: { type: Boolean, default: true },
    lastPushedAt: { type: Date, default: null },
    failureCount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

pushSubscriptionSchema.index({ userId: 1, endpoint: 1 }, { unique: true });
pushSubscriptionSchema.index({ userId: 1, active: 1 });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);
