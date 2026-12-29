const mongoose = require('mongoose');

const notificationLogSchema = new mongoose.Schema(
  {
    recipientId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    recipientRole: { type: String, default: 'student' },
    recipientName: { type: String, trim: true, default: '' },
    recipientContact: { type: String, trim: true, default: '' },
    channel: {
      type: String,
      enum: ['inApp', 'webPush', 'email', 'sms', 'whatsapp'],
      default: 'inApp'
    },
    category: {
      type: String,
      enum: [
        'Absence',
        'LowAttendance',
        'Leave',
        'Correction',
        'Security',
        'Digest',
        'Announcement',
        'Message',
        'PTM',
        'Marks'
      ],
      default: 'Announcement'
    },
    locale: { type: String, default: 'en' },
    dltTemplateId: { type: String, default: '' },
    deferredByQuietHours: { type: Boolean, default: false },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ['Sent', 'Queued', 'Deferred', 'Read', 'Failed'],
      default: 'Sent'
    },
    readAt: { type: Date, default: null }
  },
  { timestamps: true }
);

notificationLogSchema.index({ recipientId: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationLog', notificationLogSchema);
