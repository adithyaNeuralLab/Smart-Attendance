const mongoose = require('mongoose');

const localeContentSchema = new mongoose.Schema(
  {
    subject: { type: String, trim: true, default: '', maxlength: 200 },
    body: { type: String, trim: true, default: '', maxlength: 2000 }
  },
  { _id: false }
);

const notificationTemplateSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    key: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    channel: { type: String, enum: ['email', 'sms', 'whatsapp'], required: true },
    dltTemplateId: { type: String, trim: true, default: '', maxlength: 40 }, // India TRAI DLT Template ID
    dltEntityId: { type: String, trim: true, default: '', maxlength: 40 },
    senderId: { type: String, trim: true, default: 'SMATTN', maxlength: 20 },
    variables: { type: [String], default: [] },
    translations: {
      en: { type: localeContentSchema, default: () => ({}) },
      hi: { type: localeContentSchema, default: () => ({}) },
      kn: { type: localeContentSchema, default: () => ({}) }
    },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

notificationTemplateSchema.index({ campusId: 1, key: 1, channel: 1 }, { unique: true });

module.exports = mongoose.model('NotificationTemplate', notificationTemplateSchema);
