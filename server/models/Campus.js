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
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Campus', campusSchema);
