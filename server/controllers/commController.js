const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Announcement = require('../models/Announcement');
const MessageThread = require('../models/MessageThread');
const PtmSlot = require('../models/PtmSlot');
const PushSubscription = require('../models/PushSubscription');
const NotificationPreference = require('../models/NotificationPreference');
const NotificationTemplate = require('../models/NotificationTemplate');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const User = require('../models/User');
const { AppError } = require('../utils/AppError');
const { isValidObjectId, isValidDateString, asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const { sendNotification } = require('../services/notificationService');
const { getVapidPublicKey, sendWebPushToUser } = require('../services/webPushService');
const {
  matchesAnnouncementTarget,
  filterMessageContent,
  evaluateOfficeHours,
  generatePtmIcs,
  renderNotificationTemplate
} = require('../utils/commUtils');
const { resolveLocale } = require('../utils/serverI18n');

const ANNOUNCEMENT_UPLOAD_DIR = path.resolve(__dirname, '../../uploads/announcements');
const ALLOWED_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg']);

function saveSafeAnnouncementAttachment(attachmentData) {
  if (!attachmentData || typeof attachmentData !== 'object') return null;
  const { fileName, mimeType, base64Data } = attachmentData;
  if (!fileName || !mimeType || !base64Data) return null;
  if (!ALLOWED_MIME.has(mimeType)) {
    throw AppError.badRequest('Only PDF, PNG, and JPEG attachments are allowed.');
  }
  const cleanB64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0 || buffer.length > 1024 * 1024) {
    throw AppError.badRequest('Attachment size must be between 1 byte and 1 MB.');
  }
  fs.mkdirSync(ANNOUNCEMENT_UPLOAD_DIR, { recursive: true });
  const ext = mimeType === 'application/pdf' ? '.pdf' : mimeType === 'image/png' ? '.png' : '.jpg';
  const storageKey = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(ANNOUNCEMENT_UPLOAD_DIR, storageKey), buffer);

  return {
    fileName: asCleanString(fileName, 120),
    mimeType,
    sizeBytes: buffer.length,
    storageKey
  };
}

function buildCampusScope(campusId) {
  if (!campusId) return {};
  return { $or: [{ campusId }, { campusId: null }] };
}

async function resolveUserTargetingContext(user) {
  const userId = user.id || user._id;
  const ctx = {
    userId,
    role: user.role,
    campusId: user.campusId || null,
    department: user.department || '',
    semester: user.semester || null,
    section: user.section || '',
    subjectIds: [],
    wardProfiles: []
  };

  if (user.role === 'student') {
    const subjects = await Subject.find({
      department: user.department,
      semester: user.semester,
      section: user.section
    })
      .select('_id')
      .lean();
    ctx.subjectIds = subjects.map((s) => s._id);
  } else if (user.role === 'parent') {
    const linked = Array.isArray(user.linkedStudents) ? user.linkedStudents : [];
    const wards = await Student.find({ _id: { $in: linked } })
      .select('department semester section campusId')
      .lean();
    for (const w of wards) {
      const subjs = await Subject.find({
        department: w.department,
        semester: w.semester,
        section: w.section
      })
        .select('_id')
        .lean();
      ctx.wardProfiles.push({
        department: w.department,
        semester: w.semester,
        section: w.section,
        subjectIds: subjs.map((s) => s._id)
      });
    }
  }
  return ctx;
}

// ==================== 1. TARGETED ANNOUNCEMENTS ====================

exports.listAnnouncements = async (req, res, next) => {
  try {
    const userId = String(req.user.id || req.user._id);
    const includeExpired =
      req.query.includeExpired === 'true' && ['admin', 'hod', 'teacher'].includes(req.user.role);

    const [allDocs, userCtx] = await Promise.all([
      Announcement.find(buildCampusScope(req.user.campusId || null))
        .populate('targetSubjectId', 'subjectCode subjectName')
        .sort({ pinned: -1, createdAt: -1 })
        .limit(100)
        .lean(),
      resolveUserTargetingContext(req.user)
    ]);

    userCtx.includeExpired = includeExpired;
    const now = new Date();
    const visible = allDocs
      .filter((a) =>
        matchesAnnouncementTarget(
          {
            ...a,
            targetSubjectId: a.targetSubjectId?._id || a.targetSubjectId || null
          },
          userCtx,
          now
        )
      )
      .map((a) => ({
        ...a,
        readCount: (a.readReceipts || []).length,
        acknowledgedCount: (a.acknowledgements || []).length,
        hasRead: (a.readReceipts || []).some((r) => String(r.userId) === userId),
        hasAcknowledged: (a.acknowledgements || []).some((r) => String(r.userId) === userId)
      }));

    res.status(200).json({ success: true, count: visible.length, data: visible });
  } catch (err) {
    next(err);
  }
};

exports.createAnnouncement = async (req, res, next) => {
  try {
    const title = asCleanString(req.body.title, 200);
    const body = asCleanString(req.body.body, 3000);
    if (!title || !body) {
      return next(AppError.badRequest('Announcement title and body are required.'));
    }

    const validRoles = ['all', 'student', 'parent', 'teacher', 'coordinator', 'staff', 'hod'];
    const rawRoles = Array.isArray(req.body.targetRoles) ? req.body.targetRoles : ['all'];
    const targetRoles = rawRoles.filter((r) => validRoles.includes(r));
    if (!targetRoles.length) targetRoles.push('all');

    const targetDepartment =
      req.user.role === 'hod' && req.user.department
        ? req.user.department
        : asCleanString(req.body.targetDepartment || '', 120);
    const targetSemester =
      req.body.targetSemester !== undefined &&
      req.body.targetSemester !== '' &&
      req.body.targetSemester !== null
        ? Number(req.body.targetSemester)
        : null;
    const targetSection = asCleanString(req.body.targetSection || '', 8).toUpperCase();
    const targetSubjectId = req.body.targetSubjectId || null;

    if (targetSubjectId && !isValidObjectId(String(targetSubjectId))) {
      return next(AppError.badRequest('Invalid targetSubjectId.'));
    }

    let expiresAt = null;
    if (req.body.expiresAt) {
      const dt = new Date(req.body.expiresAt);
      if (Number.isNaN(dt.getTime())) {
        return next(AppError.badRequest('Invalid expiresAt date.'));
      }
      expiresAt = dt;
    }

    let attachment = { fileName: '', mimeType: '', sizeBytes: 0, storageKey: '' };
    if (req.body.attachment) {
      const saved = saveSafeAnnouncementAttachment(req.body.attachment);
      if (saved) attachment = saved;
    }

    const doc = await Announcement.create({
      campusId: req.user.campusId || null,
      title,
      body,
      createdBy: req.user._id,
      createdByName: req.user.name,
      createdByRole: req.user.role,
      targetRoles,
      targetDepartment,
      targetSemester: Number.isFinite(targetSemester) && targetSemester > 0 ? targetSemester : null,
      targetSection,
      targetSubjectId,
      attachment,
      pinned: Boolean(req.body.pinned),
      expiresAt,
      acknowledgementRequired: Boolean(req.body.acknowledgementRequired)
    });

    // Notify targeted students (up to 30 immediately off request path)
    const studentFilter = { ...buildCampusScope(req.user.campusId || null) };
    if (targetDepartment) studentFilter.department = targetDepartment;
    if (doc.targetSemester) studentFilter.semester = doc.targetSemester;
    if (targetSection) studentFilter.section = targetSection;

    if (targetRoles.includes('all') || targetRoles.includes('student')) {
      const students = await Student.find(studentFilter).select('_id name email').limit(25).lean();
      for (const st of students) {
        await sendNotification({
          recipientId: st._id,
          recipientRole: 'student',
          recipientName: st.name,
          recipientContact: st.email,
          channels: ['inApp', 'webPush'],
          category: 'Announcement',
          titleKey: 'notif.announcement.title',
          messageKey: 'notif.announcement.body',
          i18nVars: { title, author: req.user.name, snippet: body.slice(0, 120) },
          url: '/communications.html'
        });
      }
    }

    await recordAudit({
      req,
      action: 'ANNOUNCEMENT_POSTED',
      targetType: 'System',
      targetId: doc._id,
      details: `Posted announcement '${title}' (dept=${targetDepartment || 'All'}, sem=${doc.targetSemester || 'All'}, sec=${targetSection || 'All'}, ackReq=${doc.acknowledgementRequired})`
    });

    res.status(201).json({ success: true, message: 'Announcement posted.', data: doc });
  } catch (err) {
    next(err);
  }
};

exports.downloadAnnouncementAttachment = async (req, res, next) => {
  try {
    const doc = await Announcement.findById(req.params.id).lean();
    if (!doc || !doc.attachment?.storageKey) {
      return next(AppError.notFound('Attachment not found.'));
    }
    const safeName = path.basename(doc.attachment.storageKey);
    const fullPath = path.join(ANNOUNCEMENT_UPLOAD_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      return next(AppError.notFound('Attachment file missing on server.'));
    }
    res.setHeader('Content-Type', doc.attachment.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${doc.attachment.fileName.replace(/"/g, '')}"`
    );
    return res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
};

exports.markAnnouncementRead = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const doc = await Announcement.findById(req.params.id);
    if (!doc) return next(AppError.notFound('Announcement not found.'));

    if (!doc.readReceipts.some((r) => String(r.userId) === String(userId))) {
      doc.readReceipts.push({
        userId,
        userRole: req.user.role,
        userName: req.user.name,
        timestamp: new Date()
      });
      await doc.save();
    }

    res.status(200).json({
      success: true,
      data: { readCount: doc.readReceipts.length, hasRead: true }
    });
  } catch (err) {
    next(err);
  }
};

exports.acknowledgeAnnouncement = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const doc = await Announcement.findById(req.params.id);
    if (!doc) return next(AppError.notFound('Announcement not found.'));

    if (!doc.readReceipts.some((r) => String(r.userId) === String(userId))) {
      doc.readReceipts.push({
        userId,
        userRole: req.user.role,
        userName: req.user.name,
        timestamp: new Date()
      });
    }
    if (!doc.acknowledgements.some((r) => String(r.userId) === String(userId))) {
      doc.acknowledgements.push({
        userId,
        userRole: req.user.role,
        userName: req.user.name,
        timestamp: new Date()
      });
    }
    await doc.save();

    res.status(200).json({
      success: true,
      message: 'Announcement acknowledged.',
      data: {
        readCount: doc.readReceipts.length,
        acknowledgedCount: doc.acknowledgements.length,
        hasAcknowledged: true
      }
    });
  } catch (err) {
    next(err);
  }
};

// ==================== 2. TWO-WAY MESSAGING + MODERATION ====================

exports.listMessageDirectory = async (req, res, next) => {
  try {
    const campusScope = buildCampusScope(req.user.campusId || null);
    const faculty = await User.find({
      role: { $in: ['teacher', 'hod', 'coordinator'] },
      ...campusScope
    })
      .select('_id name email role department')
      .sort({ name: 1 })
      .lean();
    res.status(200).json({ success: true, data: faculty });
  } catch (err) {
    next(err);
  }
};

exports.listThreads = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const filter = { ...buildCampusScope(req.user.campusId || null) };

    if (req.user.role === 'student' || req.user.role === 'parent') {
      filter.participantId = userId;
    } else if (req.user.role === 'hod' && req.user.department) {
      filter.$or = [{ facultyId: userId }, { department: req.user.department }];
    } else if (req.user.role !== 'admin') {
      filter.facultyId = userId;
    }

    const threads = await MessageThread.find(filter).sort({ lastMessageAt: -1 }).limit(60).lean();
    const enriched = threads.map((t) => ({
      ...t,
      officeHoursStatus: evaluateOfficeHours(t.officeHours)
    }));

    res.status(200).json({ success: true, count: enriched.length, data: enriched });
  } catch (err) {
    next(err);
  }
};

exports.createThread = async (req, res, next) => {
  try {
    const subject = asCleanString(req.body.subject, 180);
    const rawBody = asCleanString(req.body.body, 2000);
    if (!subject || !rawBody) {
      return next(AppError.badRequest('Subject and initial message are required.'));
    }

    const filterResult = filterMessageContent(rawBody);
    const userId = req.user.id || req.user._id;
    let participantId = userId;
    let participantRole = req.user.role;
    let participantName = req.user.name;
    let facultyDoc = null;

    if (req.user.role === 'student' || req.user.role === 'parent') {
      if (!req.body.facultyId || !isValidObjectId(String(req.body.facultyId))) {
        return next(AppError.badRequest('Valid facultyId is required.'));
      }
      facultyDoc = await User.findOne({
        _id: req.body.facultyId,
        role: { $in: ['teacher', 'hod', 'coordinator', 'admin'] }
      }).lean();
      if (!facultyDoc) return next(AppError.notFound('Target faculty member not found.'));
    } else {
      // Faculty/HoD initiating a thread with a student or parent
      facultyDoc = req.user;
      if (!req.body.participantId || !isValidObjectId(String(req.body.participantId))) {
        return next(AppError.badRequest('Valid participantId is required.'));
      }
      participantRole = req.body.participantRole === 'parent' ? 'parent' : 'student';
      participantId = req.body.participantId;
      if (participantRole === 'student') {
        const st = await Student.findById(participantId).select('name').lean();
        if (!st) return next(AppError.notFound('Student not found.'));
        participantName = st.name;
      } else {
        const par = await User.findById(participantId).select('name').lean();
        if (!par) return next(AppError.notFound('Parent not found.'));
        participantName = par.name;
      }
    }

    const thread = await MessageThread.create({
      campusId: req.user.campusId || facultyDoc.campusId || null,
      subject,
      participantId,
      participantRole,
      participantName,
      facultyId: facultyDoc._id,
      facultyName: facultyDoc.name,
      department: facultyDoc.department || req.user.department || '',
      messages: [
        {
          senderId: userId,
          senderRole: req.user.role,
          senderName: req.user.name,
          body: filterResult.cleaned,
          filtered: filterResult.filtered,
          flaggedTerms: filterResult.matchedTerms
        }
      ],
      lastMessageAt: new Date()
    });

    const recipientId =
      req.user.role === 'student' || req.user.role === 'parent' ? facultyDoc._id : participantId;
    const recipientRole =
      req.user.role === 'student' || req.user.role === 'parent' ? facultyDoc.role : participantRole;

    await sendNotification({
      recipientId,
      recipientRole,
      channels: ['inApp', 'webPush'],
      category: 'Message',
      titleKey: 'notif.message.title',
      messageKey: 'notif.message.body',
      i18nVars: {
        sender: req.user.name,
        subject,
        snippet: filterResult.cleaned.slice(0, 120)
      },
      url: '/communications.html'
    });

    const officeHoursStatus = evaluateOfficeHours(thread.officeHours);
    res.status(201).json({
      success: true,
      message: filterResult.filtered
        ? 'Thread created (profanity/abuse filter masked restricted words).'
        : 'Message thread started.',
      officeHoursStatus,
      data: thread
    });
  } catch (err) {
    next(err);
  }
};

exports.replyToThread = async (req, res, next) => {
  try {
    const rawBody = asCleanString(req.body.body, 2000);
    if (!rawBody) return next(AppError.badRequest('Reply message body is required.'));

    const thread = await MessageThread.findById(req.params.id);
    if (!thread) return next(AppError.notFound('Message thread not found.'));
    if (thread.status === 'closed') {
      return next(AppError.badRequest('This thread has been closed by moderation.'));
    }

    const userId = String(req.user.id || req.user._id);
    const isMember =
      String(thread.participantId) === userId ||
      String(thread.facultyId) === userId ||
      req.user.role === 'admin' ||
      (req.user.role === 'hod' && req.user.department === thread.department);
    if (!isMember) {
      return next(AppError.forbidden('You do not have access to this message thread.'));
    }

    const filterResult = filterMessageContent(rawBody);
    thread.messages.push({
      senderId: req.user.id || req.user._id,
      senderRole: req.user.role,
      senderName: req.user.name,
      body: filterResult.cleaned,
      filtered: filterResult.filtered,
      flaggedTerms: filterResult.matchedTerms
    });
    thread.lastMessageAt = new Date();
    await thread.save();

    const recipientId =
      String(thread.participantId) === userId ? thread.facultyId : thread.participantId;
    const recipientRole =
      String(thread.participantId) === userId ? 'teacher' : thread.participantRole;

    await sendNotification({
      recipientId,
      recipientRole,
      channels: ['inApp', 'webPush'],
      category: 'Message',
      titleKey: 'notif.message.title',
      messageKey: 'notif.message.body',
      i18nVars: {
        sender: req.user.name,
        subject: thread.subject,
        snippet: filterResult.cleaned.slice(0, 120)
      },
      url: '/communications.html'
    });

    res.status(200).json({
      success: true,
      filtered: filterResult.filtered,
      officeHoursStatus: evaluateOfficeHours(thread.officeHours),
      data: thread
    });
  } catch (err) {
    next(err);
  }
};

exports.moderateThread = async (req, res, next) => {
  try {
    const thread = await MessageThread.findById(req.params.id);
    if (!thread) return next(AppError.notFound('Message thread not found.'));

    const action = req.body.action || 'redact_message'; // redact_message | close | reopen
    const note = asCleanString(req.body.moderationNote || 'Moderated by HoD/Admin', 250);

    if (action === 'close') {
      thread.status = 'closed';
    } else if (action === 'reopen') {
      thread.status = 'open';
    } else if (req.body.messageId) {
      const msg = thread.messages.id(req.body.messageId);
      if (msg) {
        msg.body = '[Message removed by HoD moderation]';
        msg.moderated = true;
        msg.moderatedBy = req.user._id;
        msg.moderationNote = note;
        thread.status = 'moderated';
      }
    }
    await thread.save();

    await recordAudit({
      req,
      action: 'MESSAGE_THREAD_MODERATED',
      targetType: 'System',
      targetId: thread._id,
      details: `HoD/Admin ${req.user.name} applied '${action}' on thread '${thread.subject}' (${note})`
    });

    res.status(200).json({ success: true, message: 'Moderation action applied.', data: thread });
  } catch (err) {
    next(err);
  }
};

// ==================== 3. PARENT-TEACHER MEETING (PTM) SCHEDULER ====================

exports.listPtmSlots = async (req, res, next) => {
  try {
    const filter = { ...buildCampusScope(req.user.campusId || null) };
    if (req.user.role === 'teacher') {
      filter.facultyId = req.user._id;
    } else if (req.user.role === 'parent') {
      filter.$or = [{ status: 'available' }, { bookedByParentId: req.user._id }];
    }

    const slots = await PtmSlot.find(filter)
      .sort({ dateString: 1, startTime: 1 })
      .limit(100)
      .lean();
    res.status(200).json({ success: true, count: slots.length, data: slots });
  } catch (err) {
    next(err);
  }
};

exports.createPtmSlot = async (req, res, next) => {
  try {
    const dateString = asCleanString(req.body.dateString, 20);
    const startTime = asCleanString(req.body.startTime, 10);
    const endTime = asCleanString(req.body.endTime, 10);
    const mode = req.body.mode === 'Online' ? 'Online' : 'In-Person';
    const locationOrLink = asCleanString(req.body.locationOrLink || 'Faculty Cabin', 200);

    if (!isValidDateString(dateString)) {
      return next(AppError.badRequest('Provide valid dateString (YYYY-MM-DD).'));
    }
    if (
      !/^\d{2}:\d{2}$/.test(startTime) ||
      !/^\d{2}:\d{2}$/.test(endTime) ||
      endTime <= startTime
    ) {
      return next(
        AppError.badRequest('Provide valid HH:MM startTime and endTime (endTime > startTime).')
      );
    }

    const slot = await PtmSlot.create({
      campusId: req.user.campusId || null,
      facultyId: req.user._id,
      facultyName: req.user.name,
      department: req.user.department || '',
      dateString,
      startTime,
      endTime,
      mode,
      locationOrLink
    });

    res.status(201).json({ success: true, message: 'PTM slot published.', data: slot });
  } catch (err) {
    next(err);
  }
};

exports.bookPtmSlot = async (req, res, next) => {
  try {
    const slot = await PtmSlot.findById(req.params.id);
    if (!slot) return next(AppError.notFound('PTM slot not found.'));
    if (slot.status !== 'available') {
      return next(AppError.badRequest('This PTM slot is no longer available.'));
    }

    let student = null;
    if (req.user.role === 'parent') {
      const linked = Array.isArray(req.user.linkedStudents) ? req.user.linkedStudents : [];
      const targetStudentId = req.body.studentId || linked[0];
      if (!targetStudentId || !linked.some((id) => String(id) === String(targetStudentId))) {
        return next(AppError.forbidden('Parents may only book PTM slots for their linked wards.'));
      }
      student = await Student.findById(targetStudentId).select('name usn').lean();
    } else if (req.body.studentId && isValidObjectId(String(req.body.studentId))) {
      student = await Student.findById(req.body.studentId).select('name usn').lean();
    }

    slot.status = 'booked';
    slot.bookedByParentId = req.user._id;
    slot.bookedByParentName = req.user.name;
    slot.studentId = student ? student._id : null;
    slot.studentName = student ? student.name : '';
    slot.studentUsn = student ? student.usn : '';
    slot.notes = asCleanString(req.body.notes || '', 500);
    slot.bookedAt = new Date();
    await slot.save();

    const vars = {
      faculty: slot.facultyName,
      date: slot.dateString,
      time: `${slot.startTime}-${slot.endTime}`,
      mode: slot.mode,
      student: slot.studentName || 'Ward',
      location: slot.locationOrLink
    };

    await Promise.all([
      sendNotification({
        recipientId: req.user._id,
        recipientRole: req.user.role,
        recipientName: req.user.name,
        channels: ['inApp', 'webPush', 'email'],
        category: 'PTM',
        titleKey: 'notif.ptm.booked.title',
        messageKey: 'notif.ptm.booked.body',
        i18nVars: vars,
        url: '/communications.html'
      }),
      sendNotification({
        recipientId: slot.facultyId,
        recipientRole: 'teacher',
        recipientName: slot.facultyName,
        channels: ['inApp', 'webPush'],
        category: 'PTM',
        titleKey: 'notif.ptm.booked.title',
        messageKey: 'notif.ptm.booked.body',
        i18nVars: vars,
        url: '/communications.html'
      })
    ]);

    res.status(200).json({ success: true, message: 'PTM slot booked.', data: slot });
  } catch (err) {
    next(err);
  }
};

exports.downloadPtmIcs = async (req, res, next) => {
  try {
    const slot = await PtmSlot.findById(req.params.id).lean();
    if (!slot) return next(AppError.notFound('PTM slot not found.'));

    const ics = generatePtmIcs(slot);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ptm-${slot.dateString}.ics"`);
    return res.status(200).send(ics);
  } catch (err) {
    next(err);
  }
};

exports.sendPtmReminder = async (req, res, next) => {
  try {
    const slot = await PtmSlot.findById(req.params.id);
    if (!slot || slot.status !== 'booked') {
      return next(AppError.badRequest('Reminders can only be sent for booked PTM slots.'));
    }

    const vars = {
      faculty: slot.facultyName,
      student: slot.studentName || 'Student',
      date: slot.dateString,
      time: `${slot.startTime}-${slot.endTime}`,
      location: slot.locationOrLink
    };

    await sendNotification(
      {
        recipientId: slot.bookedByParentId,
        recipientRole: 'parent',
        recipientName: slot.bookedByParentName,
        channels: ['inApp', 'webPush', 'email'],
        category: 'PTM',
        titleKey: 'notif.ptm.reminder.title',
        messageKey: 'notif.ptm.reminder.body',
        i18nVars: vars,
        url: '/communications.html'
      },
      { sync: true }
    );

    slot.reminderSentAt = new Date();
    await slot.save();

    res.status(200).json({ success: true, message: 'PTM reminder dispatched.', data: slot });
  } catch (err) {
    next(err);
  }
};

// ==================== 4. REAL WEB PUSH (VAPID) SUBSCRIPTIONS ====================

exports.getVapidKey = (req, res) => {
  res.status(200).json({
    success: true,
    data: { publicKey: getVapidPublicKey() }
  });
};

exports.listMyPushSubscriptions = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const subs = await PushSubscription.find({ userId, active: true })
      .sort({ createdAt: -1 })
      .lean();
    res.status(200).json({ success: true, count: subs.length, data: subs });
  } catch (err) {
    next(err);
  }
};

exports.subscribePush = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const endpoint = typeof req.body.endpoint === 'string' ? req.body.endpoint.trim() : '';
    const keys = req.body.keys || {};
    const deviceLabel = asCleanString(req.body.deviceLabel || 'Web Browser', 100);

    if (
      !endpoint ||
      (!endpoint.startsWith('https://') && !endpoint.startsWith('http://127.0.0.1'))
    ) {
      return next(AppError.badRequest('Valid HTTPS Web Push endpoint is required.'));
    }
    if (!keys.p256dh || !keys.auth) {
      return next(AppError.badRequest('Web Push keys (p256dh and auth) are required.'));
    }

    const sub = await PushSubscription.findOneAndUpdate(
      { userId, endpoint },
      {
        $set: {
          campusId: req.user.campusId || null,
          userRole: req.user.role,
          deviceLabel,
          keys: { p256dh: String(keys.p256dh).trim(), auth: String(keys.auth).trim() },
          userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
          active: true,
          failureCount: 0
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    res.status(201).json({ success: true, message: 'Web Push device subscribed.', data: sub });
  } catch (err) {
    next(err);
  }
};

exports.unsubscribePush = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const deleted = await PushSubscription.findOneAndDelete({ _id: req.params.id, userId });
    if (!deleted) return next(AppError.notFound('Push subscription not found.'));
    res.status(200).json({ success: true, message: 'Push subscription removed.' });
  } catch (err) {
    next(err);
  }
};

exports.sendTestPush = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const pushRes = await sendWebPushToUser({
      userId,
      title: 'Smart Attendance Push Test',
      body: 'Real VAPID Web Push is active on this device.',
      url: '/communications.html'
    });
    res.status(200).json({ success: true, data: pushRes });
  } catch (err) {
    next(err);
  }
};

// ==================== 5. NOTIFICATION PREFERENCE CENTER ====================

exports.getMyPreferences = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    let pref = await NotificationPreference.findOne({ userId, userRole: req.user.role }).lean();
    if (!pref) {
      pref = {
        userId,
        userRole: req.user.role,
        language: 'en',
        digestFrequency: 'daily',
        quietHours: {
          enabled: false,
          startTime: '22:00',
          endTime: '07:00',
          timezone: 'Asia/Kolkata'
        },
        channels: { inApp: true, webPush: true, email: true, sms: false, whatsapp: false },
        events: {
          Announcement: true,
          Message: true,
          PTM: true,
          Absence: true,
          LowAttendance: true,
          Leave: true,
          Marks: true,
          Security: true
        }
      };
    }
    res.status(200).json({ success: true, data: pref });
  } catch (err) {
    next(err);
  }
};

exports.updateMyPreferences = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const language = resolveLocale(req.body.language || 'en');
    const digestFrequency = ['immediate', 'daily', 'weekly', 'off'].includes(
      req.body.digestFrequency
    )
      ? req.body.digestFrequency
      : 'daily';

    const qh = req.body.quietHours || {};
    const quietHours = {
      enabled: Boolean(qh.enabled),
      startTime: /^\d{2}:\d{2}$/.test(String(qh.startTime || '')) ? qh.startTime : '22:00',
      endTime: /^\d{2}:\d{2}$/.test(String(qh.endTime || '')) ? qh.endTime : '07:00',
      timezone: asCleanString(qh.timezone || 'Asia/Kolkata', 60)
    };

    const ch = req.body.channels || {};
    const channels = {
      inApp: ch.inApp !== false,
      webPush: ch.webPush !== false,
      email: ch.email !== false,
      sms: Boolean(ch.sms),
      whatsapp: Boolean(ch.whatsapp)
    };

    const ev = req.body.events || {};
    const events = {
      Announcement: ev.Announcement !== false,
      Message: ev.Message !== false,
      PTM: ev.PTM !== false,
      Absence: ev.Absence !== false,
      LowAttendance: ev.LowAttendance !== false,
      Leave: ev.Leave !== false,
      Marks: ev.Marks !== false,
      Security: true // Security alerts always enabled
    };

    const updated = await NotificationPreference.findOneAndUpdate(
      { userId, userRole: req.user.role },
      {
        $set: {
          campusId: req.user.campusId || null,
          language,
          digestFrequency,
          quietHours,
          channels,
          events
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    res
      .status(200)
      .json({ success: true, message: 'Notification preferences saved.', data: updated });
  } catch (err) {
    next(err);
  }
};

// ==================== 6. ADMIN TEMPLATE MANAGER (EMAIL / SMS / WHATSAPP + INDIA DLT) ====================

exports.listTemplates = async (req, res, next) => {
  try {
    const docs = await NotificationTemplate.find(buildCampusScope(req.user.campusId || null))
      .sort({ key: 1, channel: 1 })
      .lean();
    res.status(200).json({ success: true, count: docs.length, data: docs });
  } catch (err) {
    next(err);
  }
};

exports.createOrUpdateTemplate = async (req, res, next) => {
  try {
    const key = asCleanString(req.body.key || '', 80)
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_');
    const name = asCleanString(req.body.name || key, 140);
    const channel = ['email', 'sms', 'whatsapp'].includes(req.body.channel)
      ? req.body.channel
      : null;

    if (!key || !channel) {
      return next(
        AppError.badRequest('Template key and valid channel (email|sms|whatsapp) are required.')
      );
    }

    const dltTemplateId = asCleanString(req.body.dltTemplateId || '', 40);
    const dltEntityId = asCleanString(req.body.dltEntityId || '', 40);
    const senderId = asCleanString(req.body.senderId || 'SMATTN', 20).toUpperCase();

    if (channel === 'sms' && dltTemplateId && !/^\d{12,20}$/.test(dltTemplateId)) {
      return next(
        AppError.badRequest('India TRAI DLT Template ID must be a 12-20 digit numeric identifier.')
      );
    }

    const variables = Array.isArray(req.body.variables)
      ? req.body.variables.map((v) => asCleanString(String(v), 40)).filter(Boolean)
      : typeof req.body.variables === 'string'
        ? req.body.variables
            .split(',')
            .map((v) => asCleanString(v, 40))
            .filter(Boolean)
        : [];

    const rawTrans = req.body.translations || {};
    const sanitizeLoc = (loc) => ({
      subject: asCleanString(loc?.subject || '', 200),
      body: asCleanString(loc?.body || '', 2000)
    });

    const translations = {
      en: sanitizeLoc(rawTrans.en),
      hi: sanitizeLoc(rawTrans.hi),
      kn: sanitizeLoc(rawTrans.kn)
    };
    if (!translations.en.body) {
      return next(AppError.badRequest('English (en) template body is required as fallback.'));
    }

    const filter = req.params.id
      ? { _id: req.params.id }
      : { campusId: req.user.campusId || null, key, channel };

    const doc = await NotificationTemplate.findOneAndUpdate(
      filter,
      {
        $set: {
          campusId: req.user.campusId || null,
          key,
          name,
          channel,
          dltTemplateId,
          dltEntityId,
          senderId,
          variables,
          translations,
          isActive: req.body.isActive !== false,
          updatedBy: req.user._id
        }
      },
      { upsert: !req.params.id, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    if (!doc) return next(AppError.notFound('Template not found.'));

    await recordAudit({
      req,
      action: 'NOTIFICATION_TEMPLATE_SAVED',
      targetType: 'System',
      targetId: doc._id,
      details: `Saved ${channel.toUpperCase()} template '${key}' (DLT=${dltTemplateId || 'N/A'})`
    });

    res.status(req.params.id ? 200 : 201).json({
      success: true,
      message: 'Notification template saved.',
      data: doc
    });
  } catch (err) {
    next(err);
  }
};

exports.previewTemplate = async (req, res, next) => {
  try {
    let template = req.body.template || null;
    if (!template && req.body.templateId) {
      if (!isValidObjectId(String(req.body.templateId))) {
        return next(AppError.badRequest('Invalid templateId.'));
      }
      template = await NotificationTemplate.findById(req.body.templateId).lean();
    }
    if (!template) return next(AppError.notFound('Template not found for preview.'));

    const locale = req.body.locale || 'en';
    const variables =
      req.body.variables && typeof req.body.variables === 'object' ? req.body.variables : {};
    const rendered = renderNotificationTemplate(template, locale, variables);

    res.status(200).json({ success: true, data: rendered });
  } catch (err) {
    next(err);
  }
};
