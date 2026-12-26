const Student = require('../models/Student');
const Subject = require('../models/Subject');
const AttendanceRecord = require('../models/AttendanceRecord');
const TimetableSlot = require('../models/TimetableSlot');
const AcademicEvent = require('../models/AcademicEvent');
const StudentGoal = require('../models/StudentGoal');
const { isValidObjectId, asCleanString } = require('../middleware/validate');
const { calculatePercentage, getAttendanceStatus } = require('../utils/attendanceMath');
const {
  computeAttendanceStreaks,
  simulateWhatIfSubject,
  buildRecoveryPlan
} = require('../utils/engagementMath');
const { evaluateAndAwardForStudent } = require('../services/badgeService');
const { resolveEligibilityThreshold } = require('../services/eligibilityService');
const { sendNotification } = require('../services/notificationService');
const { sha256Hex } = require('../utils/cryptoSecurity');
const { AppError } = require('../utils/AppError');

async function loadStudentSubjectStats(student) {
  const [subjects, records, goals] = await Promise.all([
    Subject.find({
      department: student.department,
      semester: student.semester,
      section: student.section
    })
      .sort({ subjectCode: 1 })
      .lean(),
    AttendanceRecord.find({ studentId: student._id }).sort({ dateString: 1, markedAt: 1 }).lean(),
    StudentGoal.find({ studentId: student._id }).lean()
  ]);

  const countsMap = new Map();
  for (const r of records) {
    const sid = String(r.subjectId);
    if (!countsMap.has(sid)) countsMap.set(sid, { present: 0, absent: 0, leave: 0 });
    const c = countsMap.get(sid);
    if (r.status === 'Present') c.present++;
    else if (r.status === 'Absent') c.absent++;
    else c.leave++;
  }

  const goalMap = new Map(goals.map((g) => [String(g.subjectId), g]));
  const items = [];

  for (const subj of subjects) {
    const sid = String(subj._id);
    const c = countsMap.get(sid) || { present: 0, absent: 0, leave: 0 };
    const pct = calculatePercentage(c.present, c.absent);
    const requiredThreshold = await resolveEligibilityThreshold({
      campusId: student.campusId,
      department: student.department,
      semester: student.semester,
      subjectId: subj._id
    });
    const goalDoc = goalMap.get(sid);
    const targetPercentage = goalDoc ? goalDoc.targetPercentage : Math.max(requiredThreshold, 85);

    items.push({
      subjectId: sid,
      subjectCode: subj.subjectCode,
      subjectName: subj.subjectName,
      present: c.present,
      absent: c.absent,
      leave: c.leave,
      eligibleClasses: c.present + c.absent,
      percentage: pct,
      requiredPercentage: requiredThreshold,
      targetPercentage,
      hasCustomGoal: Boolean(goalDoc),
      reminderEnabled: goalDoc ? goalDoc.reminderEnabled : true,
      onTrack: pct >= targetPercentage || c.present + c.absent === 0,
      progressToGoal:
        c.present + c.absent === 0 ? 100 : Math.min(100, Math.round((pct / targetPercentage) * 100))
    });
  }

  return { subjects: items, records };
}

function buildWeeklyRecapSummary({ recordsAsc, streaks, badges, totalPoints }) {
  const weekAgoMs = Date.now() - 7 * 86400000;
  const weekRecords = recordsAsc.filter((r) => {
    const t = new Date(r.date || `${r.dateString}T09:00:00Z`).getTime();
    return !Number.isNaN(t) && t >= weekAgoMs;
  });

  let weekPresent = 0;
  let weekAbsent = 0;
  let weekLeave = 0;
  for (const r of weekRecords) {
    if (r.status === 'Present') weekPresent++;
    else if (r.status === 'Absent') weekAbsent++;
    else weekLeave++;
  }

  let totalPresent = 0;
  let totalAbsent = 0;
  for (const r of recordsAsc) {
    if (r.status === 'Present') totalPresent++;
    else if (r.status === 'Absent') totalAbsent++;
  }

  const overallPercentage = calculatePercentage(totalPresent, totalAbsent);
  const weeklyPercentage =
    weekPresent + weekAbsent > 0 ? calculatePercentage(weekPresent, weekAbsent) : overallPercentage;
  const earnedBadges = badges.filter((b) => b.earned);

  // Strictly NO PII (no name, USN, email, phone) so the canvas recap image is safe to share!
  return {
    periodLabel: 'Last 7 Days',
    generatedAt: new Date().toISOString(),
    overallPercentage,
    weeklyPercentage,
    standing: getAttendanceStatus(overallPercentage),
    weekPresent,
    weekAbsent,
    weekLeave,
    currentClassStreak: streaks.currentClassStreak,
    bestClassStreak: streaks.bestClassStreak,
    currentDayStreak: streaks.currentDayStreak,
    streakFreezesUsed: streaks.streakFreezesUsed,
    earnedBadgesCount: earnedBadges.length,
    earnedBadgeNames: earnedBadges.map((b) => b.name),
    totalPoints,
    containsPII: false
  };
}

// 1. GET /api/v1/engagement/me — Streaks, Badges, Personal Goals, Prefs & Weekly Recap
exports.getMyEngagement = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) return next(AppError.notFound('Student not found.'));

    const [badgeEval, subjectStats] = await Promise.all([
      evaluateAndAwardForStudent(student, { notifyNew: false }),
      loadStudentSubjectStats(student)
    ]);

    const weeklyRecap = buildWeeklyRecapSummary({
      recordsAsc: subjectStats.records,
      streaks: badgeEval.streaks,
      badges: badgeEval.badges,
      totalPoints: badgeEval.totalPoints
    });

    res.status(200).json({
      success: true,
      data: {
        streaks: badgeEval.streaks,
        badges: badgeEval.badges,
        totalPoints: badgeEval.totalPoints,
        goals: subjectStats.subjects,
        preferences: {
          leaderboardOptIn: Boolean(student.engagementPrefs?.leaderboardOptIn),
          anonymizedAlias: student.engagementPrefs?.anonymizedAlias !== false,
          displayAlias: student.engagementPrefs?.displayAlias || '',
          weeklyRecapNotifications: student.engagementPrefs?.weeklyRecapNotifications !== false
        },
        weeklyRecap
      }
    });
  } catch (err) {
    next(err);
  }
};

// 2. PUT /api/v1/engagement/preferences — Opt-In Leaderboard & Alias Privacy Settings
exports.updateEngagementPreferences = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id);
    if (!student) return next(AppError.notFound('Student not found.'));

    if (!student.engagementPrefs) student.engagementPrefs = {};

    if (req.body.leaderboardOptIn !== undefined) {
      student.engagementPrefs.leaderboardOptIn = Boolean(req.body.leaderboardOptIn);
    }
    if (req.body.anonymizedAlias !== undefined) {
      student.engagementPrefs.anonymizedAlias = Boolean(req.body.anonymizedAlias);
    }
    if (req.body.displayAlias !== undefined) {
      student.engagementPrefs.displayAlias = asCleanString(req.body.displayAlias, 40);
    }
    if (req.body.weeklyRecapNotifications !== undefined) {
      student.engagementPrefs.weeklyRecapNotifications = Boolean(req.body.weeklyRecapNotifications);
    }

    await student.save();

    res.status(200).json({
      success: true,
      message: 'Engagement & leaderboard privacy preferences updated.',
      data: student.engagementPrefs
    });
  } catch (err) {
    next(err);
  }
};

// 3. GET /api/v1/engagement/leaderboard — Opt-In Only, Anonymized Alias Option, Zero Shaming
exports.getSectionLeaderboard = async (req, res, next) => {
  try {
    let department = asCleanString(req.query.department || '', 100);
    let semester = req.query.semester ? Number(req.query.semester) : null;
    let section = asCleanString(req.query.section || '', 10).toUpperCase();
    let campusId = req.user.campusId || null;

    if (req.user.role === 'student') {
      department = req.user.department;
      semester = Number(req.user.semester);
      section = req.user.section;
      campusId = req.user.campusId || null;
    }

    const filter = {
      'engagementPrefs.leaderboardOptIn': true
    };
    if (campusId) filter.campusId = campusId;
    if (department) filter.department = department;
    if (semester) filter.semester = semester;
    if (section) filter.section = section;

    const optedInStudents = await Student.find(filter)
      .select('_id name department semester section engagementPrefs')
      .lean();

    if (optedInStudents.length === 0) {
      return res.status(200).json({
        success: true,
        cohort: { department, semester, section },
        optedInCount: 0,
        policy:
          'Opt-in only; only positive-standing peers (>=75%) are highlighted (no low-performer shaming).',
        data: []
      });
    }

    const ids = optedInStudents.map((s) => s._id);
    const records = await AttendanceRecord.find({ studentId: { $in: ids } })
      .sort({ dateString: 1, markedAt: 1 })
      .lean();

    const byStudent = new Map();
    for (const r of records) {
      const k = String(r.studentId);
      if (!byStudent.has(k)) byStudent.set(k, []);
      byStudent.get(k).push(r);
    }

    const entries = [];
    for (const st of optedInStudents) {
      const stRecs = byStudent.get(String(st._id)) || [];
      let p = 0;
      let a = 0;
      for (const r of stRecs) {
        if (r.status === 'Present') p++;
        else if (r.status === 'Absent') a++;
      }
      const pct = calculatePercentage(p, a);

      // Positive-only leaderboard: never display or shame students below 75%
      if (p + a > 0 && pct < 75) continue;

      const streaks = computeAttendanceStreaks(stRecs);
      const useAlias = st.engagementPrefs?.anonymizedAlias !== false;
      const customAlias = (st.engagementPrefs?.displayAlias || '').trim();
      const deterministicNum = (parseInt(sha256Hex(String(st._id)).slice(0, 4), 16) % 900) + 100;
      const displayName = useAlias ? customAlias || `Scholar #${deterministicNum}` : st.name;

      entries.push({
        isSelf: req.user.role === 'student' && String(st._id) === String(req.user.id),
        displayName,
        isAnonymized: useAlias,
        attendancePercentage: pct,
        currentClassStreak: streaks.currentClassStreak,
        bestClassStreak: streaks.bestClassStreak
      });
    }

    entries.sort(
      (a, b) =>
        b.attendancePercentage - a.attendancePercentage ||
        b.currentClassStreak - a.currentClassStreak
    );

    const ranked = entries.slice(0, 10).map((e, idx) => ({
      rank: idx + 1,
      ...e
    }));

    res.status(200).json({
      success: true,
      cohort: { department, semester, section },
      optedInCount: optedInStudents.length,
      policy:
        'Opt-in only; only positive-standing peers (>=75%) are highlighted (no low-performer shaming).',
      data: ranked
    });
  } catch (err) {
    next(err);
  }
};

// 4. POST /api/v1/engagement/what-if — What-If Attendance Projection Planner
exports.simulateWhatIf = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) return next(AppError.notFound('Student not found.'));

    const horizonDays = Math.min(120, Math.max(7, Number(req.body.horizonDays) || 28));
    const scenariosInput = Array.isArray(req.body.scenarios) ? req.body.scenarios : [];
    const scenarioMap = new Map(scenariosInput.map((s) => [String(s.subjectId), s]));

    const [{ subjects }, timetableSlots, holidays] = await Promise.all([
      loadStudentSubjectStats(student),
      TimetableSlot.find({
        department: student.department,
        semester: student.semester,
        section: student.section
      })
        .populate('subjectId', 'subjectCode subjectName')
        .lean(),
      AcademicEvent.find({
        eventType: 'Holiday',
        $or: [{ department: '' }, { department: student.department }]
      }).lean()
    ]);

    const recovery = buildRecoveryPlan({
      subjects,
      timetableSlots,
      holidays,
      horizonDays
    });
    const remMap = new Map(recovery.subjectPlans.map((p) => [p.subjectId, p.scheduledRemaining]));

    const projections = subjects.map((subj) => {
      const sc = scenarioMap.get(subj.subjectId) || {};
      const remClasses =
        sc.remainingClasses !== undefined
          ? Math.max(0, Number(sc.remainingClasses))
          : remMap.get(subj.subjectId) || 8;

      const sim = simulateWhatIfSubject({
        present: subj.present,
        absent: subj.absent,
        leave: subj.leave,
        plannedAbsences: sc.plannedAbsences || 0,
        plannedLeaves: sc.plannedLeaves || 0,
        futureAttend: sc.futureAttend || 0,
        remainingClasses: remClasses,
        targetPct: sc.targetPercentage || subj.requiredPercentage || 75
      });

      return {
        subjectId: subj.subjectId,
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        ...sim
      };
    });

    res.status(200).json({
      success: true,
      horizonDays,
      workingDaysRemaining: recovery.workingDaysRemaining,
      skippedHolidays: recovery.skippedHolidays,
      data: projections
    });
  } catch (err) {
    next(err);
  }
};

// 5. GET /api/v1/engagement/goals & PUT /api/v1/engagement/goals/:subjectId
exports.getMyGoals = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) return next(AppError.notFound('Student not found.'));
    const { subjects } = await loadStudentSubjectStats(student);
    res.status(200).json({ success: true, data: subjects });
  } catch (err) {
    next(err);
  }
};

exports.upsertSubjectGoal = async (req, res, next) => {
  try {
    const subjectId = req.params.subjectId;
    if (!isValidObjectId(String(subjectId))) {
      return next(AppError.badRequest('Invalid subjectId.'));
    }

    const targetPercentage = Number(req.body.targetPercentage);
    if (Number.isNaN(targetPercentage) || targetPercentage < 50 || targetPercentage > 100) {
      return next(AppError.badRequest('targetPercentage must be between 50 and 100.'));
    }

    const reminderEnabled = req.body.reminderEnabled !== false;
    const subject = await Subject.findById(subjectId).lean();
    if (!subject) return next(AppError.notFound('Subject not found.'));

    const goal = await StudentGoal.findOneAndUpdate(
      { studentId: req.user.id, subjectId: subject._id },
      {
        $set: {
          campusId: req.user.campusId || null,
          targetPercentage,
          reminderEnabled
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    // Check immediately whether student is off-track and send encouraging reminder if enabled
    let reminderDispatched = false;
    if (reminderEnabled) {
      const records = await AttendanceRecord.find({
        studentId: req.user.id,
        subjectId: subject._id
      }).lean();
      const p = records.filter((r) => r.status === 'Present').length;
      const a = records.filter((r) => r.status === 'Absent').length;
      const curPct = calculatePercentage(p, a);
      if (p + a > 0 && curPct < targetPercentage) {
        await sendNotification({
          recipientId: req.user.id,
          recipientRole: 'student',
          recipientName: req.user.name,
          recipientContact: req.user.email,
          channels: ['inApp'],
          category: 'GoalReminder',
          title: `Personal Goal Set: ${subject.subjectCode} (${targetPercentage}%)`,
          message: `Currently at ${curPct}%. Use your Recovery Plan to close the ${(targetPercentage - curPct).toFixed(1)}% gap!`
        });
        reminderDispatched = true;
      }
    }

    res.status(200).json({
      success: true,
      message: `Personal target for ${subject.subjectCode} set to ${targetPercentage}%.`,
      reminderDispatched,
      data: goal
    });
  } catch (err) {
    next(err);
  }
};

// 6. GET /api/v1/engagement/recovery-plan — Timetable + Working Days + Holiday Calendar
exports.getRecoveryPlan = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) return next(AppError.notFound('Student not found.'));

    const horizonDays = Math.min(120, Math.max(7, Number(req.query.days) || 28));
    const [{ subjects }, timetableSlots, holidays] = await Promise.all([
      loadStudentSubjectStats(student),
      TimetableSlot.find({
        department: student.department,
        semester: student.semester,
        section: student.section
      })
        .populate('subjectId', 'subjectCode subjectName')
        .lean(),
      AcademicEvent.find({
        eventType: 'Holiday',
        $or: [{ department: '' }, { department: student.department }]
      }).lean()
    ]);

    const plan = buildRecoveryPlan({
      subjects,
      timetableSlots,
      holidays,
      horizonDays
    });

    res.status(200).json({
      success: true,
      data: plan
    });
  } catch (err) {
    next(err);
  }
};

// 7. GET /api/v1/engagement/weekly-recap — Zero-PII Shareable Recap + Optional In-App Notification
exports.getWeeklyRecap = async (req, res, next) => {
  try {
    const student = await Student.findById(req.user.id).select('-passwordHash');
    if (!student) return next(AppError.notFound('Student not found.'));

    const [badgeEval, { records }] = await Promise.all([
      evaluateAndAwardForStudent(student, { notifyNew: false }),
      loadStudentSubjectStats(student)
    ]);

    const recap = buildWeeklyRecapSummary({
      recordsAsc: records,
      streaks: badgeEval.streaks,
      badges: badgeEval.badges,
      totalPoints: badgeEval.totalPoints
    });

    if (req.query.notify === 'true') {
      await sendNotification({
        recipientId: student._id,
        recipientRole: 'student',
        recipientName: student.name,
        recipientContact: student.email,
        channels: ['inApp'],
        category: 'WeeklyRecap',
        title: `Weekly Recap: ${recap.overallPercentage}% Attendance | ${recap.currentClassStreak}-Class Streak`,
        message: `Last 7 days: ${recap.weekPresent} present, ${recap.weekLeave} leave, ${recap.earnedBadgesCount} badges unlocked (${recap.totalPoints} pts).`
      });
    }

    res.status(200).json({
      success: true,
      data: recap
    });
  } catch (err) {
    next(err);
  }
};
