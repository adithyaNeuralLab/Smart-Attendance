const mongoose = require('mongoose');

const qrAttendanceTokenSchema = new mongoose.Schema(
  {
    tokenId: { type: String, required: true, unique: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    dateString: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    expiresAt: { type: Date, required: true, index: true },
    requireGeofence: { type: Boolean, default: true },
    geofence: {
      lat: { type: Number, default: 13.0306 },
      lng: { type: Number, default: 77.5649 },
      radiusMeters: { type: Number, default: 500 }
    },
    requireBiometric: { type: Boolean, default: false },
    usedByStudents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Student' }],
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('QrAttendanceToken', qrAttendanceTokenSchema);
