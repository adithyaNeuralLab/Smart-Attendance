const mongoose = require('mongoose');

const jobRunSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    driver: {
      type: String,
      enum: ['in-process', 'bullmq'],
      default: 'in-process'
    },
    status: {
      type: String,
      enum: ['queued', 'running', 'retrying', 'completed', 'failed'],
      default: 'queued',
      index: true
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    error: {
      type: String,
      default: ''
    },
    startedAt: {
      type: Date,
      default: null
    },
    completedAt: {
      type: Date,
      default: null
    },
    durationMs: {
      type: Number,
      default: null
    },
    triggeredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    triggeredByName: {
      type: String,
      default: 'System'
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    parentRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JobRun',
      default: null
    }
  },
  { timestamps: true }
);

jobRunSchema.index({ createdAt: -1, status: 1 });

module.exports = mongoose.model('JobRun', jobRunSchema);
