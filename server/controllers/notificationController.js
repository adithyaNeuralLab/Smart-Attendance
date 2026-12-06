const crypto = require('crypto');
const NotificationLog = require('../models/NotificationLog');
const Student = require('../models/Student');
const eventBus = require('../utils/eventBus');
const { sendNotification } = require('../services/notificationService');
const { asCleanString } = require('../middleware/validate');

// Short-lived single-use SSE tickets (avoids putting long-lived JWTs in URL query strings)
const sseTickets = new Map();

exports.issueRealtimeTicket = async (req, res) => {
  const ticket = crypto.randomBytes(24).toString('hex');
  sseTickets.set(ticket, {
    userId: String(req.user.id || req.user._id),
    role: req.user.role,
    department: req.user.department || '',
    expiresAt: Date.now() + 30000
  });
  res.status(200).json({ success: true, ticket });
};

exports.streamRealtimeEvents = (req, res) => {
  const ticket = String(req.query.ticket || '');
  const info = sseTickets.get(ticket);
  if (!info || info.expiresAt < Date.now()) {
    return res.status(401).json({ success: false, message: 'Invalid or expired realtime ticket.' });
  }
  sseTickets.delete(ticket);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const clientId = crypto.randomBytes(12).toString('hex');
  eventBus.registerClient(clientId, {
    res,
    userId: info.userId,
    role: info.role,
    department: info.department
  });

  res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected', role: info.role })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (e) {}
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    eventBus.unregisterClient(clientId);
  });
};

exports.getMyNotifications = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const logs = await NotificationLog.find({
      $or: [{ recipientId: userId }, { recipientId: null }]
    })
      .sort({ createdAt: -1 })
      .limit(50);

    res.status(200).json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
};

exports.markNotificationRead = async (req, res, next) => {
  try {
    const n = await NotificationLog.findByIdAndUpdate(
      req.params.id,
      { status: 'Read', readAt: new Date() },
      { new: true }
    );
    res.status(200).json({ success: true, data: n });
  } catch (err) {
    next(err);
  }
};

exports.broadcastAnnouncement = async (req, res, next) => {
  try {
    const {
      title,
      message,
      channels = ['inApp', 'email'],
      targetDepartment = '',
      category = 'Announcement'
    } = req.body;

    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required.' });
    }

    const filter = targetDepartment ? { department: asCleanString(targetDepartment, 100) } : {};
    const students = await Student.find(filter).select('name email phone').limit(100).lean();

    const validChannels = Array.isArray(channels)
      ? channels.filter((c) => ['inApp', 'email', 'sms', 'whatsapp'].includes(c))
      : ['inApp'];

    let dispatched = 0;
    // Also create a global broadcast in-app entry
    await sendNotification({
      recipientId: null,
      recipientRole: 'all',
      recipientName: targetDepartment || 'All Users',
      channels: validChannels,
      category,
      title: asCleanString(title, 180),
      message: asCleanString(message, 1000)
    });
    dispatched++;

    for (const st of students.slice(0, 20)) {
      await sendNotification({
        recipientId: st._id,
        recipientRole: 'student',
        recipientName: st.name,
        recipientContact: st.email || st.phone,
        channels: validChannels,
        category,
        title: asCleanString(title, 180),
        message: asCleanString(message, 1000)
      });
      dispatched++;
    }

    res.status(201).json({
      success: true,
      message: `Dispatched ${dispatched} notification(s) across ${validChannels.join(', ')}.`,
      dispatched
    });
  } catch (err) {
    next(err);
  }
};
