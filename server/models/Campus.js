const mongoose = require('mongoose');

const campusSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    code: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 20 },
    address: { type: String, trim: true, default: '' },
    academicYear: { type: String, trim: true, default: '2026-2027' },
    defaultEligibilityThreshold: { type: Number, default: 75, min: 0, max: 100 },
    departments: {
      type: [String],
      default: ['Computer Science & Engineering', 'Information Science & Engineering']
    },
    geofence: {
      lat: { type: Number, default: 13.0306 },
      lng: { type: Number, default: 77.5649 },
      radiusMeters: { type: Number, default: 500, min: 20, max: 10000 }
    },
    faceMatchConfig: {
      matchThreshold: { type: Number, default: 80, min: 50, max: 98 },
      reviewThreshold: { type: Number, default: 60, min: 30, max: 95 },
      maxRetryAttempts: { type: Number, default: 3, min: 1, max: 10 },
      minLightingScore: { type: Number, default: 30, min: 0, max: 100 },
      requireLiveness: { type: Boolean, default: true }
    },
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Campus', campusSchema);
