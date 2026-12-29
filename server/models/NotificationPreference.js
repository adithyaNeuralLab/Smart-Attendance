const mongoose = require('mongoose');

const notificationPreferenceSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    userRole: { type: String, required: true },
    language: { type: String, enum: ['en', 'hi', 'kn'], default: 'en' },
    digestFrequency: {
      type: String,
      enum: ['immediate', 'daily', 'weekly', 'off'],
      default: 'daily'
    },
    quietHours: {
      enabled: { type: Boolean, default: false },
      startTime: { type: String, default: '22:00' },
      endTime: { type: String, default: '07:00' },
      timezone: { type: String, default: 'Asia/Kolkata' }
    },
    channels: {
      inApp: { type: Boolean, default: true },
      webPush: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
      whatsapp: { type: Boolean, default: false }
    },
    events: {
      Announcement: { type: Boolean, default: true },
      Message: { type: Boolean, default: true },
      PTM: { type: Boolean, default: true },
      Absence: { type: Boolean, default: true },
      LowAttendance: { type: Boolean, default: true },
      Leave: { type: Boolean, default: true },
      Marks: { type: Boolean, default: true },
      Security: { type: Boolean, default: true }
    }
  },
  { timestamps: true }
);

notificationPreferenceSchema.index({ userId: 1, userRole: 1 }, { unique: true });

module.exports = mongoose.model('NotificationPreference', notificationPreferenceSchema);
