const {
  calculatePercentage,
  getAttendanceStatus,
  calculateEligibilityAdvice
} = require('./attendanceMath');

const DEFAULT_BADGE_DEFINITIONS = [
  {
    code: 'perfect_week',
    name: 'Perfect Week',
    description: 'Attended 5 or more consecutive classes without a single absence.',
    icon: 'fa-fire',
    color: '#f59e0b',
    category: 'consistency',
    points: 100
  },
  {
    code: 'comeback_kid',
    name: 'Comeback Kid',
    description:
      'Bounced back from below 75% to reach eligibility or gained +10% in recent classes.',
    icon: 'fa-arrow-trend-up',
    color: '#10b981',
    category: 'recovery',
    points: 120
  },
  {
    code: 'ninety_club',
    name: '90% Club',
    description: 'Maintained 90% or higher cumulative attendance across at least 5 classes.',
    icon: 'fa-trophy',
    color: '#6366f1',
    category: 'excellence',
    points: 150
  },
  {
    code: 'early_bird',
    name: 'Early Bird',
    description: 'Attended at least 3 early-morning / first-hour sessions (<= 09:30).',
    icon: 'fa-sun',
    color: '#0ea5e9',
    category: 'punctuality',
    points: 80
  },
  {
    code: 'zero_proxy_flags',
    name: 'Zero Proxy Flags',
    description: 'Attended at least 5 sessions with a spotless anti-proxy integrity record.',
    icon: 'fa-shield-check',
    color: '#22c55e',
    category: 'integrity',
    points: 100
  }
];

/**
 * Computes consecutive-present class & day streaks, best streaks,
 * and approved-leave streak freezes (Leave preserves the streak without resetting it).
 * @param {Array<{dateString: string, status: string}>} recordsAsc Chronological oldest -> newest
 */
function computeAttendanceStreaks(recordsAsc = []) {
  let currentClassStreak = 0;
  let bestClassStreak = 0;
  let classFreezesUsed = 0;

  const byDay = new Map();

  for (const rec of recordsAsc) {
    const status = rec.status;
    if (status === 'Present') {
      currentClassStreak++;
      if (currentClassStreak > bestClassStreak) bestClassStreak = currentClassStreak;
    } else if (status === 'Leave') {
      // Streak freeze: approved leave protects an active streak
      if (currentClassStreak > 0) {
        classFreezesUsed++;
      }
    } else if (status === 'Absent') {
      currentClassStreak = 0;
    }

    const ds = rec.dateString || (rec.date ? new Date(rec.date).toISOString().slice(0, 10) : '');
    if (ds) {
      if (!byDay.has(ds)) byDay.set(ds, { present: 0, absent: 0, leave: 0 });
      const day = byDay.get(ds);
      if (status === 'Present') day.present++;
      else if (status === 'Absent') day.absent++;
      else if (status === 'Leave') day.leave++;
    }
  }

  const sortedDays = Array.from(byDay.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  let currentDayStreak = 0;
  let bestDayStreak = 0;
  let dayFreezesUsed = 0;
  let isFrozenLatestDay = false;

  for (const [_dayKey, counts] of sortedDays) {
    if (counts.absent > 0) {
      currentDayStreak = 0;
      isFrozenLatestDay = false;
    } else if (counts.present > 0) {
      currentDayStreak++;
      if (currentDayStreak > bestDayStreak) bestDayStreak = currentDayStreak;
      isFrozenLatestDay = false;
    } else if (counts.leave > 0) {
      if (currentDayStreak > 0) {
        dayFreezesUsed++;
        isFrozenLatestDay = true;
      }
    }
  }

  return {
    currentClassStreak,
    bestClassStreak,
    currentDayStreak,
    bestDayStreak,
    streakFreezesUsed: Math.max(classFreezesUsed, dayFreezesUsed),
    isFrozenLatestDay
  };
}

/**
 * Rule-based badge evaluation for a student.
 * Returns array of earned `{ code, reason }`.
 */
function evaluateStudentBadges({
  recordsAsc = [],
  streaks = null,
  fraudAlertsCount = 0,
  earlySubjectIds = new Set()
} = {}) {
  const computedStreaks = streaks || computeAttendanceStreaks(recordsAsc);
  const earned = [];

  let totalPresent = 0;
  let totalAbsent = 0;
  let earlyPresentCount = 0;
  let dippedBelow75 = false;

  for (let i = 0; i < recordsAsc.length; i++) {
    const r = recordsAsc[i];
    if (r.status === 'Present') {
      totalPresent++;
      const subjIdStr = r.subjectId ? String(r.subjectId._id || r.subjectId) : '';
      const markedDate = r.markedAt ? new Date(r.markedAt) : null;
      const isEarlyTime =
        markedDate &&
        !Number.isNaN(markedDate.getTime()) &&
        (markedDate.getHours() < 9 ||
          (markedDate.getHours() === 9 && markedDate.getMinutes() <= 30));

      if (earlySubjectIds.has(subjIdStr) || isEarlyTime) {
        earlyPresentCount++;
      }
    } else if (r.status === 'Absent') {
      totalAbsent++;
    }

    const eligibleSoFar = totalPresent + totalAbsent;
    if (eligibleSoFar >= 4 && calculatePercentage(totalPresent, totalAbsent) < 75) {
      dippedBelow75 = true;
    }
  }

  const eligibleTotal = totalPresent + totalAbsent;
  const overallPct = calculatePercentage(totalPresent, totalAbsent);

  // 1. Perfect Week: >= 5 consecutive present classes (with approved leave freeze)
  if (computedStreaks.bestClassStreak >= 5) {
    earned.push({
      code: 'perfect_week',
      reason: `Achieved a ${computedStreaks.bestClassStreak}-class consecutive attendance streak.`
    });
  }

  // 2. Comeback Kid: recovered from <75% to >=75%, OR >= +10% recent surge
  let recentRecoverySurge = false;
  if (recordsAsc.length >= 8) {
    const split = Math.floor(recordsAsc.length / 2);
    const firstHalf = recordsAsc.slice(0, split);
    const secondHalf = recordsAsc.slice(split);
    const p1 = firstHalf.filter((r) => r.status === 'Present').length;
    const a1 = firstHalf.filter((r) => r.status === 'Absent').length;
    const p2 = secondHalf.filter((r) => r.status === 'Present').length;
    const a2 = secondHalf.filter((r) => r.status === 'Absent').length;
    if (p1 + a1 >= 3 && p2 + a2 >= 3) {
      const pct1 = calculatePercentage(p1, a1);
      const pct2 = calculatePercentage(p2, a2);
      if (pct1 < 75 && pct2 - pct1 >= 10) {
        recentRecoverySurge = true;
      }
    }
  }
  if ((dippedBelow75 && overallPct >= 75) || recentRecoverySurge) {
    earned.push({
      code: 'comeback_kid',
      reason: `Recovered attendance momentum to ${overallPct}%.`
    });
  }

  // 3. 90% Club
  if (eligibleTotal >= 5 && overallPct >= 90) {
    earned.push({
      code: 'ninety_club',
      reason: `Maintained ${overallPct}% cumulative attendance across ${eligibleTotal} classes.`
    });
  }

  // 4. Early Bird
  if (earlyPresentCount >= 3) {
    earned.push({
      code: 'early_bird',
      reason: `Attended ${earlyPresentCount} early-morning classes (<= 09:30).`
    });
  }

  // 5. Zero Proxy Flags
  if (totalPresent >= 5 && Number(fraudAlertsCount) === 0) {
    earned.push({
      code: 'zero_proxy_flags',
      reason: `${totalPresent} verified classes attended with zero proxy flags.`
    });
  }

  return earned;
}

/**
 * Reuses attendanceMath to simulate planned absences, planned approved leaves,
 * future attended classes, and compute "attend next X of Y remaining classes".
 */
function simulateWhatIfSubject({
  present = 0,
  absent = 0,
  leave = 0,
  plannedAbsences = 0,
  plannedLeaves = 0,
  futureAttend = 0,
  remainingClasses = 0,
  targetPct = 75
} = {}) {
  const curP = Math.max(0, Number(present) || 0);
  const curA = Math.max(0, Number(absent) || 0);
  const curL = Math.max(0, Number(leave) || 0);
  const addA = Math.max(0, Math.floor(Number(plannedAbsences) || 0));
  const addL = Math.max(0, Math.floor(Number(plannedLeaves) || 0));
  const addP = Math.max(0, Math.floor(Number(futureAttend) || 0));
  const rem = Math.max(0, Math.floor(Number(remainingClasses) || 0));
  const target = Math.min(100, Math.max(50, Number(targetPct) || 75));

  const currentPercentage = calculatePercentage(curP, curA);

  // Approved leaves do NOT enter eligible denominator (consistent with attendanceMath)
  const projP = curP + addP;
  const projA = curA + addA;
  const projL = curL + addL;
  const projectedPercentage = calculatePercentage(projP, projA);
  const projectedStatus = getAttendanceStatus(projectedPercentage, target);
  const advice = calculateEligibilityAdvice(projP, projA, target);

  // Compute "attend next X of Y remaining classes" after planned absences/leaves
  const effectiveRemaining = Math.max(0, rem - addA - addL - addP);
  const totalEligibleEnd = projP + projA + effectiveRemaining;
  const requiredTotalPresent = Math.ceil((target / 100) * totalEligibleEnd);
  const requiredFromRemaining = Math.max(0, requiredTotalPresent - projP);
  const achievable = requiredFromRemaining <= effectiveRemaining;
  const canSkipOfRemaining = achievable
    ? Math.max(0, effectiveRemaining - requiredFromRemaining)
    : 0;

  let recoverySummary = advice.adviceText;
  if (effectiveRemaining > 0) {
    if (!achievable) {
      recoverySummary = `Need ${requiredFromRemaining} of ${effectiveRemaining} remaining classes (short by ${requiredFromRemaining - effectiveRemaining}) — attend all remaining classes & seek condonation.`;
    } else if (requiredFromRemaining === 0) {
      recoverySummary = `Already safe at ${target}% even if you miss remaining ${effectiveRemaining} class${effectiveRemaining === 1 ? '' : 'es'}.`;
    } else {
      recoverySummary = `Attend next ${requiredFromRemaining} of ${effectiveRemaining} remaining classes to hit ${target}% (${canSkipOfRemaining} safe skip${canSkipOfRemaining === 1 ? '' : 's'}).`;
    }
  }

  return {
    current: { present: curP, absent: curA, leave: curL, percentage: currentPercentage },
    projected: {
      present: projP,
      absent: projA,
      leave: projL,
      percentage: projectedPercentage,
      status: projectedStatus
    },
    targetPercentage: target,
    isEligible: advice.isEligible,
    classesNeededForTarget: advice.classesNeededForTarget,
    safeBunkMargin: advice.safeBunkMargin,
    remainingClasses: effectiveRemaining,
    requiredFromRemaining,
    canSkipOfRemaining,
    achievable,
    recoverySummary
  };
}

function toIsoDateUTC(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Merges weekly timetable slots + remaining working days + holiday calendar
 * to compute exact upcoming class occurrences and per-subject recovery plans.
 */
function buildRecoveryPlan({
  subjects = [],
  timetableSlots = [],
  holidays = [],
  startDate = new Date(),
  horizonDays = 28
} = {}) {
  const daysCount = Math.min(120, Math.max(1, Number(horizonDays) || 28));
  const holidayDateSet = new Set();
  const holidayList = [];

  for (const h of holidays) {
    if (!h.startDate) continue;
    const s = new Date(`${h.startDate}T00:00:00Z`);
    const e = new Date(`${h.endDate || h.startDate}T00:00:00Z`);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
    holidayList.push({ title: h.title, startDate: h.startDate, endDate: h.endDate || h.startDate });
    for (let cur = new Date(s); cur <= e; cur.setUTCDate(cur.getUTCDate() + 1)) {
      holidayDateSet.add(toIsoDateUTC(cur));
    }
  }

  const slotsByDow = new Map();
  for (const slot of timetableSlots) {
    const dow = Number(slot.dayOfWeek);
    if (!slotsByDow.has(dow)) slotsByDow.set(dow, []);
    slotsByDow.get(dow).push(slot);
  }

  const start = new Date(startDate);
  const cursor = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())
  );

  let workingDaysRemaining = 0;
  let skippedHolidays = 0;
  const remainingBySubject = new Map();
  const upcomingSchedule = [];

  for (let offset = 0; offset < daysCount; offset++) {
    const cur = new Date(cursor.getTime() + offset * 86400000);
    const iso = toIsoDateUTC(cur);
    const dow = cur.getUTCDay();

    if (dow === 0) continue; // Skip Sundays
    if (holidayDateSet.has(iso)) {
      skippedHolidays++;
      continue;
    }

    workingDaysRemaining++;
    const daySlots = slotsByDow.get(dow) || [];
    for (const slot of daySlots) {
      const sid = String(slot.subjectId?._id || slot.subjectId);
      remainingBySubject.set(sid, (remainingBySubject.get(sid) || 0) + 1);

      if (upcomingSchedule.length < 30) {
        upcomingSchedule.push({
          dateString: iso,
          dayOfWeek: dow,
          startTime: slot.startTime,
          endTime: slot.endTime,
          room: slot.room || 'Classroom',
          subjectId: sid,
          subjectCode: slot.subjectId?.subjectCode || '',
          subjectName: slot.subjectId?.subjectName || ''
        });
      }
    }
  }

  const subjectPlans = subjects.map((subj) => {
    const sid = String(subj.subjectId || subj._id);
    const scheduledRemaining =
      remainingBySubject.get(sid) || Math.max(4, Math.floor(workingDaysRemaining / 3));
    const sim = simulateWhatIfSubject({
      present: subj.present,
      absent: subj.absent,
      leave: subj.leave,
      remainingClasses: scheduledRemaining,
      targetPct: subj.targetPercentage || subj.requiredPercentage || 75
    });

    return {
      subjectId: sid,
      subjectCode: subj.subjectCode,
      subjectName: subj.subjectName,
      currentPercentage: sim.current.percentage,
      targetPercentage: sim.targetPercentage,
      scheduledRemaining,
      requiredFromRemaining: sim.requiredFromRemaining,
      canSkipOfRemaining: sim.canSkipOfRemaining,
      classesNeededConsecutive: sim.classesNeededForTarget,
      safeBunkMargin: sim.safeBunkMargin,
      achievable: sim.achievable,
      recoverySummary: sim.recoverySummary
    };
  });

  return {
    horizonDays: daysCount,
    workingDaysRemaining,
    skippedHolidays,
    holidays: holidayList,
    subjectPlans,
    upcomingSchedule
  };
}

module.exports = {
  DEFAULT_BADGE_DEFINITIONS,
  computeAttendanceStreaks,
  evaluateStudentBadges,
  simulateWhatIfSubject,
  buildRecoveryPlan
};
