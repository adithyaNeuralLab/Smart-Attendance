const Badge = require('../models/Badge');
const StudentBadge = require('../models/StudentBadge');
const Student = require('../models/Student');
const StudentGoal = require('../models/StudentGoal');
const AttendanceRecord = require('../models/AttendanceRecord');
const TimetableSlot = require('../models/TimetableSlot');
const FraudAlert = require('../models/FraudAlert');
const {
  DEFAULT_BADGE_DEFINITIONS,
  computeAttendanceStreaks,
  evaluateStudentBadges
} = require('../utils/engagementMath');
const { calculatePercentage } = require('../utils/attendanceMath');
const { sendNotification } = require('./notificationService');

async function ensureDefaultBadges() {
  for (const def of DEFAULT_BADGE_DEFINITIONS) {
    await Badge.findOneAndUpdate({ code: def.code }, { $setOnInsert: def }, { upsert: true });
  }
  return Badge.find({ active: true }).sort({ points: -1, code: 1 }).lean();
}

/**
 * Evaluates all 5 badge rules for one student and persists newly earned StudentBadge records.
 */
async function evaluateAndAwardForStudent(studentDoc, { notifyNew = false } = {}) {
  const catalog = await ensureDefaultBadges();
  const badgeByCode = new Map(catalog.map((b) => [b.code, b]));

  const [recordsAsc, earlySlots, fraudAlertsCount, existingBadges] = await Promise.all([
    AttendanceRecord.find({ studentId: studentDoc._id })
      .sort({ dateString: 1, markedAt: 1 })
      .lean(),
    TimetableSlot.find({
      department: studentDoc.department,
      semester: studentDoc.semester,
      section: studentDoc.section,
      startTime: { $lte: '09:30' }
    })
      .select('subjectId')
      .lean(),
    FraudAlert.countDocuments({
      'students.studentId': studentDoc._id,
      status: { $in: ['open', 'confirmed'] }
    }),
    StudentBadge.find({ studentId: studentDoc._id }).lean()
  ]);

  const streaks = computeAttendanceStreaks(recordsAsc);
  const earlySubjectIds = new Set(earlySlots.map((s) => String(s.subjectId)));
  const evaluated = evaluateStudentBadges({
    recordsAsc,
    streaks,
    fraudAlertsCount,
    earlySubjectIds
  });

  const existingCodes = new Set(existingBadges.map((b) => b.badgeCode));
  const newlyAwarded = [];

  for (const item of evaluated) {
    if (existingCodes.has(item.code)) continue;
    const badgeDef = badgeByCode.get(item.code);
    if (!badgeDef) continue;

    try {
      const created = await StudentBadge.create({
        studentId: studentDoc._id,
        badgeId: badgeDef._id,
        badgeCode: badgeDef.code,
        campusId: studentDoc.campusId || null,
        reason: item.reason,
        awardedAt: new Date()
      });
      newlyAwarded.push({ badge: badgeDef, record: created });
      existingCodes.add(item.code);

      if (notifyNew) {
        await sendNotification({
          recipientId: studentDoc._id,
          recipientRole: 'student',
          recipientName: studentDoc.name,
          recipientContact: studentDoc.email,
          channels: ['inApp'],
          category: 'Achievement',
          title: `Badge Unlocked: ${badgeDef.name}!`,
          message: `${item.reason} (+${badgeDef.points} pts)`
        });
      }
    } catch (_dupErr) {}
  }

  const allEarned = await StudentBadge.find({ studentId: studentDoc._id }).lean();
  const earnedMap = new Map(allEarned.map((e) => [e.badgeCode, e]));

  const badges = catalog.map((b) => {
    const e = earnedMap.get(b.code);
    return {
      code: b.code,
      name: b.name,
      description: b.description,
      icon: b.icon,
      color: b.color,
      category: b.category,
      points: b.points,
      earned: Boolean(e),
      awardedAt: e ? e.awardedAt : null,
      reason: e ? e.reason : ''
    };
  });

  const totalPoints = badges.filter((b) => b.earned).reduce((acc, b) => acc + (b.points || 0), 0);

  return {
    streaks,
    badges,
    totalPoints,
    newlyAwardedCount: newlyAwarded.length
  };
}

/**
 * Batch rule-based badge awarding & off-track personal goal reminder job.
 */
async function evaluateAllStudentsBadges({ campusId = null, sendReminders = true } = {}) {
  await ensureDefaultBadges();
  const studentFilter = campusId ? { campusId } : {};
  const students = await Student.find(studentFilter).select('-passwordHash').lean();

  let evaluatedCount = 0;
  let totalNewlyAwarded = 0;
  let goalRemindersSent = 0;

  for (const st of students) {
    const outcome = await evaluateAndAwardForStudent(st, { notifyNew: sendReminders });
    evaluatedCount++;
    totalNewlyAwarded += outcome.newlyAwardedCount;

    if (sendReminders) {
      const goals = await StudentGoal.find({ studentId: st._id, reminderEnabled: true })
        .populate('subjectId', 'subjectCode subjectName')
        .lean();
      if (goals.length > 0) {
        const agg = await AttendanceRecord.aggregate([
          { $match: { studentId: st._id } },
          {
            $group: {
              _id: '$subjectId',
              present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
              absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } }
            }
          }
        ]);
        const pctMap = new Map(
          agg.map((a) => [String(a._id), calculatePercentage(a.present, a.absent)])
        );

        for (const g of goals) {
          const curPct = pctMap.get(String(g.subjectId?._id || g.subjectId));
          if (curPct !== undefined && curPct < g.targetPercentage) {
            await sendNotification({
              recipientId: st._id,
              recipientRole: 'student',
              recipientName: st.name,
              recipientContact: st.email,
              channels: ['inApp'],
              category: 'GoalReminder',
              title: `Goal Reminder: ${g.subjectId?.subjectCode || 'Subject'}`,
              message: `You are at ${curPct}% vs your personal goal of ${g.targetPercentage}%. Check your What-If Planner to get back on track!`
            });
            await StudentGoal.findByIdAndUpdate(g._id, { $set: { lastRemindedAt: new Date() } });
            goalRemindersSent++;
          }
        }
      }
    }
  }

  return {
    evaluatedCount,
    totalNewlyAwarded,
    goalRemindersSent,
    completedAt: new Date().toISOString()
  };
}

module.exports = {
  ensureDefaultBadges,
  evaluateAndAwardForStudent,
  evaluateAllStudentsBadges
};
