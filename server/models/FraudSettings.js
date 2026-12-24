const mongoose = require('mongoose');

const fraudSettingsSchema = new mongoose.Schema(
  {
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    alertThreshold: {
      type: Number,
      default: 40,
      min: 10,
      max: 95
    },
    highSeverityThreshold: {
      type: Number,
      default: 70,
      min: 30,
      max: 100
    },
    maxFacultyDistanceMeters: {
      type: Number,
      default: 100,
      min: 15,
      max: 2000
    },
    ipClusterWindowSeconds: {
      type: Number,
      default: 5,
      min: 1,
      max: 60
    },
    maxTravelSpeedKmh: {
      type: Number,
      default: 120,
      min: 20,
      max: 500
    },
    defaultRotationIntervalSeconds: {
      type: Number,
      default: 20,
      min: 15,
      max: 30
    },
    requireProximityChallengeByDefault: {
      type: Boolean,
      default: false
    },
    enforceDeviceBinding: {
      type: Boolean,
      default: true
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  { timestamps: true }
);

fraudSettingsSchema.index({ campusId: 1 }, { unique: true });

module.exports = mongoose.model('FraudSettings', fraudSettingsSchema);
