const mongoose = require('mongoose');

const faceEmbeddingSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true,
      unique: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    // Encrypted 128-D embedding (AES-256-GCM with per-student random salt); NO raw image ever stored
    ciphertext: {
      type: String,
      required: true
    },
    iv: {
      type: String,
      required: true
    },
    authTag: {
      type: String,
      required: true
    },
    salt: {
      type: String,
      required: true
    },
    dimensions: {
      type: Number,
      default: 128
    },
    frameCount: {
      type: Number,
      required: true,
      min: 3,
      max: 5
    },
    modelVersion: {
      type: String,
      default: 'face-api-128d-v1'
    },
    qualityMetrics: {
      avgBrightness: { type: Number, default: null },
      avgSharpness: { type: Number, default: null },
      frameConsistency: { type: Number, default: null }
    },
    enrolledAt: {
      type: Date,
      default: Date.now
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('FaceEmbedding', faceEmbeddingSchema);
