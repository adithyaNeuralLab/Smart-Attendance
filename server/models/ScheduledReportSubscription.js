const mongoose = require('mongoose');

const scheduledReportSubscriptionSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'ReportTemplate', required: true },
    templateName: { type: String, trim: true, default: '' },
    subscriberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    subscriberName: { type: String, trim: true, default: '' },
    recipientEmail: { type: String, required: true, trim: true, lowercase: true },
    frequency: { type: String, enum: ['daily', 'weekly', 'monthly'], default: 'weekly' },
    format: { type: String, enum: ['pdf', 'xlsx'], default: 'pdf' },
    enabled: { type: Boolean, default: true },
    lastDispatchedAt: { type: Date, default: null },
    lastReportId: { type: String, default: '' },
    lastAttachmentPath: { type: String, default: '' },
    lastStatus: { type: String, default: 'pending' }
  },
  { timestamps: true }
);

scheduledReportSubscriptionSchema.index({ campusId: 1, enabled: 1, frequency: 1 });
scheduledReportSubscriptionSchema.index({ subscriberId: 1, createdAt: -1 });

module.exports = mongoose.model('ScheduledReportSubscription', scheduledReportSubscriptionSchema);
