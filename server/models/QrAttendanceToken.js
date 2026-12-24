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
    facultyLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      updatedAt: { type: Date, default: null }
    },
    // Anti-proxy: rotating HMAC-signed QR nonces (15-30s TTL)
    rotatingEnabled: { type: Boolean, default: false },
    rotationIntervalSeconds: { type: Number, default: 20, min: 15, max: 30 },
    rotationSecret: { type: String, default: '' },
    currentNonce: { type: String, default: '' },
    nonceIssuedAt: { type: Date, default: null },
    nonceExpiresAt: { type: Date, default: null },
    issuedNonces: [
      {
        nonce: { type: String, required: true },
        sig: { type: String, required: true },
        issuedAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true }
      }
    ],
    // Anti-proxy: optional 3-digit proximity challenge (60s TTL)
    proximityChallengeEnabled: { type: Boolean, default: false },
    proximityCode: { type: String, default: '' },
    proximityCodeExpiresAt: { type: Date, default: null },
    requireBiometric: { type: Boolean, default: false },
    usedByStudents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Student' }],
    scanEvents: [
      {
        studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
        usn: { type: String, default: '' },
        name: { type: String, default: '' },
        deviceFingerprintHash: { type: String, default: '' },
        ipAddress: { type: String, default: '' },
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        gpsAccuracy: { type: Number, default: null },
        gpsMocked: { type: Boolean, default: false },
        distanceFromFacultyMeters: { type: Number, default: null },
        scannedAt: { type: Date, default: Date.now }
      }
    ],
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('QrAttendanceToken', qrAttendanceTokenSchema);
