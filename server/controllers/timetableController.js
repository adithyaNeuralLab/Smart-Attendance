const TimetableSlot = require('../models/TimetableSlot');
const AcademicEvent = require('../models/AcademicEvent');
const FacultySubstitution = require('../models/FacultySubstitution');
const Subject = require('../models/Subject');
const Teacher = require('../models/Teacher');
const { isValidObjectId, isValidDateString, asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');

exports.getTimetable = async (req, res, next) => {
  try {
    const query = {};
    if (req.query.department) query.department = String(req.query.department).trim();
    if (req.query.semester) query.semester = Number(req.query.semester);
    if (req.query.section) query.section = String(req.query.section).trim().toUpperCase();
    if (req.query.dayOfWeek !== undefined && req.query.dayOfWeek !== '') {
      query.dayOfWeek = Number(req.query.dayOfWeek);
    }

    if (req.user.role === 'student') {
      query.department = req.user.department;
      query.semester = req.user.semester;
      query.section = req.user.section;
    }

    const slots = await TimetableSlot.find(query)
      .populate('subjectId', 'subjectCode subjectName department semester section')
      .populate('teacherId', 'name email')
      .sort({ dayOfWeek: 1, startTime: 1 });

    res.status(200).json({ success: true, data: slots });
  } catch (err) {
    next(err);
  }
};

exports.getTodaySchedule = async (req, res, next) => {
  try {
    const dateStr =
      req.query.date && isValidDateString(String(req.query.date))
        ? String(req.query.date)
        : new Date().toISOString().slice(0, 10);
    const dayOfWeek = new Date(`${dateStr}T00:00:00`).getDay();

    const holidays = await AcademicEvent.find({
      eventType: 'Holiday',
      startDate: { $lte: dateStr },
      endDate: { $gte: dateStr }
    });

    const slotQuery = { dayOfWeek };
    if (req.user.role === 'student') {
      slotQuery.department = req.user.department;
      slotQuery.semester = req.user.semester;
      slotQuery.section = req.user.section;
    } else if (req.user.role === 'teacher') {
      const teacher = await Teacher.findOne({ $or: [{ userId: req.user._id }, { email: req.user.email }] });
      if (teacher) slotQuery.teacherId = teacher._id;
    }

    const [slots, substitutions] = await Promise.all([
      TimetableSlot.find(slotQuery)
        .populate('subjectId', 'subjectCode subjectName department semester section')
        .populate('teacherId', 'name email')
        .sort({ startTime: 1 }),
      FacultySubstitution.find({ dateString: dateStr, status: 'Active' })
        .populate('subjectId', 'subjectCode subjectName')
        .populate('originalTeacherId', 'name')
        .populate('substituteTeacherId', 'name email')
    ]);

    res.status(200).json({
      success: true,
      dateString: dateStr,
      dayOfWeek,
      isHoliday: holidays.length > 0,
      holidays,
      slots,
      substitutions
    });
  } catch (err) {
    next(err);
  }
};

exports.createTimetableSlot = async (req, res, next) => {
  try {
    const { subjectId, dayOfWeek, startTime, endTime, room } = req.body;
    if (!subjectId || !isValidObjectId(String(subjectId)) || dayOfWeek === undefined || !startTime || !endTime) {
      return res.status(400).json({ success: false, message: 'subjectId, dayOfWeek, startTime, and endTime are required.' });
    }
    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ success: false, message: 'Subject not found.' });

    const slot = await TimetableSlot.create({
      campusId: subject.campusId || null,
      subjectId: subject._id,
      teacherId: subject.teacherId || null,
      dayOfWeek: Number(dayOfWeek),
      startTime: asCleanString(startTime, 10),
      endTime: asCleanString(endTime, 10),
      room: asCleanString(room || 'Room 101', 40),
      department: subject.department,
      semester: subject.semester,
      section: subject.section
    });

    const populated = await TimetableSlot.findById(slot._id)
      .populate('subjectId', 'subjectCode subjectName')
      .populate('teacherId', 'name email');

    res.status(201).json({ success: true, message: 'Timetable slot created.', data: populated });
  } catch (err) {
    next(err);
  }
};

exports.deleteTimetableSlot = async (req, res, next) => {
  try {
    await TimetableSlot.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Timetable slot deleted.' });
  } catch (err) {
    next(err);
  }
};

exports.getCalendarEvents = async (req, res, next) => {
  try {
    const query = {};
    if (req.user.role === 'student') {
      query.$or = [{ department: '' }, { department: req.user.department }];
    }
    const events = await AcademicEvent.find(query).sort({ startDate: 1 });
    res.status(200).json({ success: true, data: events });
  } catch (err) {
    next(err);
  }
};

exports.createCalendarEvent = async (req, res, next) => {
  try {
    const { title, eventType = 'Event', startDate, endDate, department = '', description = '' } = req.body;
    if (!title || !isValidDateString(startDate) || !isValidDateString(endDate)) {
      return res.status(400).json({ success: false, message: 'Title and valid startDate/endDate are required.' });
    }
    const ev = await AcademicEvent.create({
      title: asCleanString(title, 140),
      eventType,
      startDate,
      endDate,
      department: asCleanString(department, 100),
      description: asCleanString(description, 400)
    });
    res.status(201).json({ success: true, message: 'Calendar event added.', data: ev });
  } catch (err) {
    next(err);
  }
};

exports.deleteCalendarEvent = async (req, res, next) => {
  try {
    await AcademicEvent.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Calendar event removed.' });
  } catch (err) {
    next(err);
  }
};

exports.getSubstitutions = async (req, res, next) => {
  try {
    const subs = await FacultySubstitution.find()
      .populate('subjectId', 'subjectCode subjectName department semester section')
      .populate('originalTeacherId', 'name email')
      .populate('substituteTeacherId', 'name email')
      .sort({ dateString: -1 })
      .limit(100);
    res.status(200).json({ success: true, data: subs });
  } catch (err) {
    next(err);
  }
};

exports.createSubstitution = async (req, res, next) => {
  try {
    const { subjectId, substituteTeacherId, dateString, reason = '' } = req.body;
    if (!isValidObjectId(String(subjectId)) || !isValidObjectId(String(substituteTeacherId)) || !isValidDateString(dateString)) {
      return res.status(400).json({ success: false, message: 'Valid subjectId, substituteTeacherId, and dateString are required.' });
    }
    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ success: false, message: 'Subject not found.' });

    const sub = await FacultySubstitution.create({
      subjectId: subject._id,
      originalTeacherId: subject.teacherId || substituteTeacherId,
      substituteTeacherId,
      dateString,
      reason: asCleanString(reason, 300),
      approvedBy: req.user._id
    });

    await recordAudit({
      req,
      action: 'FACULTY_SUBSTITUTION_ASSIGNED',
      targetType: 'FacultySubstitution',
      targetId: sub._id,
      details: `Assigned substitute for ${subject.subjectCode} on ${dateString}`
    });

    const populated = await FacultySubstitution.findById(sub._id)
      .populate('subjectId', 'subjectCode subjectName')
      .populate('originalTeacherId', 'name')
      .populate('substituteTeacherId', 'name');

    res.status(201).json({ success: true, message: 'Substitute faculty assigned.', data: populated });
  } catch (err) {
    next(err);
  }
};

exports.updateSubstitutionStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['Active', 'Completed', 'Cancelled'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status.' });
    }
    const sub = await FacultySubstitution.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!sub) return res.status(404).json({ success: false, message: 'Substitution not found.' });
    res.status(200).json({ success: true, data: sub });
  } catch (err) {
    next(err);
  }
};
