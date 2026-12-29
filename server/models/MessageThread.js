const mongoose = require('mongoose');

const messageItemSchema = new mongoose.Schema(
  {
    senderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    senderRole: { type: String, required: true },
    senderName: { type: String, trim: true, default: '' },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    filtered: { type: Boolean, default: false },
    flaggedTerms: { type: [String], default: [] },
    moderated: { type: Boolean, default: false },
    moderatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    moderationNote: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const messageThreadSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    subject: { type: String, required: true, trim: true, maxlength: 180 },
    participantId: { type: mongoose.Schema.Types.ObjectId, required: true },
    participantRole: { type: String, enum: ['student', 'parent'], required: true },
    participantName: { type: String, trim: true, default: '' },
    facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    facultyName: { type: String, trim: true, default: '' },
    department: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['open', 'closed', 'moderated'], default: 'open' },
    officeHours: {
      days: { type: [Number], default: [1, 2, 3, 4, 5] }, // Mon-Fri
      startHour: { type: Number, default: 9 },
      endHour: { type: Number, default: 17 }
    },
    messages: { type: [messageItemSchema], default: [] },
    lastMessageAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

messageThreadSchema.index({ campusId: 1, lastMessageAt: -1 });
messageThreadSchema.index({ participantId: 1, lastMessageAt: -1 });
messageThreadSchema.index({ facultyId: 1, lastMessageAt: -1 });

module.exports = mongoose.model('MessageThread', messageThreadSchema);
