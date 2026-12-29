const NotificationLog = require('../models/NotificationLog');
const NotificationPreference = require('../models/NotificationPreference');
const eventBus = require('../utils/eventBus');
const { logger } = require('../utils/logger');
const { isWithinQuietHours } = require('../utils/commUtils');
const { tServer, resolveLocale } = require('../utils/serverI18n');
const { sendWebPushToUser } = require('./webPushService');

/**
 * Direct delivery worker executed inside the background job processor.
 * Honors NotificationPreference (per-channel, per-event, quiet hours, language),
 * attempts real Web Push (VAPID) when enabled & subscribed, and falls back to SSE/in-app.
 */
async function deliverNotificationNow({
  recipientId = null,
  recipientRole = 'student',
  recipientName = '',
  recipientContact = '',
  channels = ['inApp'],
  category = 'Announcement',
  title,
  message,
  titleKey = null,
  messageKey = null,
  i18nVars = {},
  dltTemplateId = '',
  url = '/communications.html',
  nowOverride = null,
  quietHoursHhMmOverride = null
}) {
  const createdLogs = [];
  let pref = null;
  if (recipientId) {
    pref = await NotificationPreference.findOne({ userId: recipientId }).lean();
  }

  const locale = resolveLocale(pref?.language || 'en');
  const finalTitle = titleKey
    ? tServer(locale, titleKey, i18nVars)
    : String(title || 'Notification');
  const finalMessage = messageKey ? tServer(locale, messageKey, i18nVars) : String(message || '');

  // Honor per-event preference toggle (Security notifications are never suppressed)
  if (pref && category !== 'Security' && pref.events && pref.events[category] === false) {
    return {
      deliveredCount: 0,
      suppressedByPreference: true,
      channels: []
    };
  }

  // Honor Quiet Hours (Security notifications bypass quiet hours)
  const deferredByQuietHours =
    Boolean(pref) &&
    category !== 'Security' &&
    isWithinQuietHours(pref.quietHours, nowOverride || new Date(), quietHoursHhMmOverride);

  const requestedChannels = Array.isArray(channels) && channels.length ? channels : ['inApp'];
  const normalizedChannels = [];
  for (const rawChannel of requestedChannels) {
    const ch = rawChannel === 'in_app' ? 'inApp' : rawChannel;
    if (pref && pref.channels && category !== 'Security' && pref.channels[ch] === false) {
      continue;
    }
    normalizedChannels.push(ch);
  }
  if (normalizedChannels.length === 0) normalizedChannels.push('inApp');

  let pushResult = { attempted: 0, delivered: 0, fallbackToSse: true };
  if (
    !deferredByQuietHours &&
    recipientId &&
    (normalizedChannels.includes('webPush') || !pref || pref.channels?.webPush !== false)
  ) {
    pushResult = await sendWebPushToUser({
      userId: recipientId,
      title: finalTitle,
      body: finalMessage,
      url,
      tag: category.toLowerCase()
    });
  }

  for (const channel of normalizedChannels) {
    try {
      const log = await NotificationLog.create({
        recipientId,
        recipientRole,
        recipientName,
        recipientContact,
        channel,
        category,
        locale,
        dltTemplateId,
        deferredByQuietHours,
        title: finalTitle.slice(0, 180),
        message: finalMessage.slice(0, 1000),
        status: deferredByQuietHours ? 'Deferred' : 'Sent'
      });
      createdLogs.push(log);

      if (channel === 'inApp' && !deferredByQuietHours) {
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
    deferredByQuietHours,
    locale,
    webPush: pushResult,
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
