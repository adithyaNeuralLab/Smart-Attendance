const NotificationLog = require('../models/NotificationLog');
const eventBus = require('../utils/eventBus');
const { logger } = require('../utils/logger');

/**
 * Direct delivery worker executed inside the background job processor.
 * Persists notifications to MongoDB and pushes real-time SSE updates.
 */
async function deliverNotificationNow({
  recipientId = null,
  recipientRole = 'student',
  recipientName = '',
  recipientContact = '',
  channels = ['inApp'],
  category = 'Announcement',
  title,
  message
}) {
  const createdLogs = [];
  const normalizedChannels = Array.isArray(channels) && channels.length ? channels : ['inApp'];

  for (const rawChannel of normalizedChannels) {
    const channel = rawChannel === 'in_app' ? 'inApp' : rawChannel;
    try {
      const log = await NotificationLog.create({
        recipientId,
        recipientRole,
        recipientName,
        recipientContact,
        channel,
        category,
        title: String(title || 'Notification').slice(0, 180),
        message: String(message || '').slice(0, 1000),
        status: 'Sent'
      });
      createdLogs.push(log);

      if (channel === 'inApp') {
        eventBus.broadcast('notification', log, (client) => {
          if (!recipientId) return true;
          return String(client.userId) === String(recipientId);
        });
      }
    } catch (err) {
      logger.warn({ channel, err: err.message }, 'Notification channel delivery warning');
    }
  }

  return {
    deliveredCount: createdLogs.length,
    channels: normalizedChannels
  };
}

/**
 * Enqueues notification delivery onto the background job queue (off the HTTP request path).
 * Pass `{ sync: true }` only when synchronous delivery is explicitly required.
 */
async function sendNotification(payload, options = {}) {
  if (options.sync === true) {
    return deliverNotificationNow(payload);
  }

  const jobQueue = require('./jobQueue');
  return jobQueue.enqueue('notification.dispatch', payload, {
    maxAttempts: options.maxAttempts || 3,
    triggeredBy: options.triggeredBy || null,
    triggeredByName: options.triggeredByName || 'System',
    campusId: options.campusId || null
  });
}

module.exports = {
  deliverNotificationNow,
  sendNotification
};
