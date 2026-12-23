const mongoose = require('mongoose');

const cronScheduleSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      default: ''
    },
    jobName: {
      type: String,
      required: true,
      trim: true
    },
    cronExpression: {
      type: String,
      required: true,
      trim: true
    },
    timezone: {
      type: String,
      default: 'UTC'
    },
    enabled: {
      type: Boolean,
      default: true
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    campusId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campus',
      default: null,
      index: true
    },
    lastRunAt: {
      type: Date,
      default: null
    },
    lastStatus: {
      type: String,
      default: 'never'
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('CronSchedule', cronScheduleSchema);
