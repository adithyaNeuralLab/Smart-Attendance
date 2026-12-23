const mongoose = require('mongoose');

const idempotencyRecordSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true
    },
    scope: {
      type: String,
      required: true,
      trim: true
    },
    userId: {
      type: String,
      required: true
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null
    },
    requestHash: {
      type: String,
      required: true
    },
    status: {
      type: String,
      enum: ['processing', 'completed'],
      default: 'processing'
    },
    statusCode: {
      type: Number,
      default: 200
    },
    responseBody: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 }
    }
  },
  { timestamps: true }
);

idempotencyRecordSchema.index({ key: 1, scope: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('IdempotencyRecord', idempotencyRecordSchema);
