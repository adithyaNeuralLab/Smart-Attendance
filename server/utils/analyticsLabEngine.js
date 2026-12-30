const { calculatePercentage } = require('./attendanceMath');

/**
 * Pure Analytics Lab Aggregation & Forecasting Engine
 * - Calendar Heatmaps (student / class)
 * - Weekday x Period Matrix (department)
 * - Cohort Trends
 * - Operational Dashboards (Punctuality, Room Utilization, Subject Difficulty vs Attendance,
 *   First-Hour/Last-Hour Drop, Dropout-Risk Cohort Funnel)
 * - Explainable Next-Week Class-Size Forecast (weekday seasonality + holiday calendar)
 */

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseWeekday(dateString) {
  const dt = new Date(`${String(dateString || '').slice(0, 10)}T09:00:00Z`);
  if (Number.isNaN(dt.getTime())) return 1;
  return dt.getUTCDay();
}

function inferPeriodNumber(session) {
  if (Number.isFinite(Number(session.periodNumber)) && Number(session.periodNumber) >= 1) {
    return Math.min(6, Math.max(1, Number(session.periodNumber)));
  }
  const timeStr = String(session.scheduledStartTime || '');
  const match = timeStr.match(/^(\d{1,2}):/);
  if (match) {
    const hr = Number(match[1]);
    if (hr <= 9) return 1;
    if (hr === 10) return 2;
    if (hr === 11) return 3;
    if (hr === 12 || hr === 13) return 4;
    if (hr === 14) return 5;
    return 6;
  }
  return 1;
}

/**
 * 1. Calendar Heatmap per student or class (YYYY-MM-DD -> present/absent/leave/pct/intensity 0..4)
 */
function buildCalendarHeatmap(records = []) {
  const byDate = new Map();
  for (const r of records) {
    const d = String(r.dateString || '').slice(0, 10);
    if (!d) continue;
    if (!byDate.has(d)) {
      byDate.set(d, { dateString: d, present: 0, absent: 0, leave: 0, total: 0 });
    }
    const bucket = byDate.get(d);
    bucket.total += 1;
    if (r.status === 'Present') bucket.present += 1;
    else if (r.status === 'Absent') bucket.absent += 1;
    else bucket.leave += 1;
  }

  return [...byDate.values()]
    .sort((a, b) => a.dateString.localeCompare(b.dateString))
    .map((day) => {
      const pct = calculatePercentage(day.present, day.absent);
      let intensity = 0;
      if (day.present + day.absent === 0) intensity = 0;
      else if (pct >= 90) intensity = 4;
      else if (pct >= 75) intensity = 3;
      else if (pct >= 60) intensity = 2;
      else intensity = 1;
      return {
        ...day,
        weekday: WEEKDAY_LABELS[parseWeekday(day.dateString)],
        percentage: pct,
        intensity
      };
    });
}

/**
 * 2. Weekday x Period Attendance Matrix per Department (Mon..Sat x P1..P6)
 */
function buildWeekdayPeriodMatrix(sessions = []) {
  const grid = new Map();
  const weekdays = [1, 2, 3, 4, 5, 6]; // Mon - Sat
  const periods = [1, 2, 3, 4, 5, 6];

  for (const wd of weekdays) {
    for (const p of periods) {
      grid.set(`${wd}:${p}`, {
        weekdayIndex: wd,
        weekday: WEEKDAY_LABELS[wd],
        period: p,
        sessions: 0,
        present: 0,
        absent: 0
      });
    }
  }

  for (const sess of sessions) {
    const wd = parseWeekday(sess.dateString);
    if (!weekdays.includes(wd)) continue;
    const p = inferPeriodNumber(sess);
    const cell = grid.get(`${wd}:${p}`);
    if (!cell) continue;
    cell.sessions += 1;
    cell.present += Number(sess.presentCount) || 0;
    cell.absent += Number(sess.absentCount) || 0;
  }

  return [...grid.values()].map((c) => ({
    ...c,
    percentage: c.sessions > 0 ? calculatePercentage(c.present, c.absent) : null
  }));
}

/**
 * 3. Cohort Trend Charts (Weekly attendance trend across semesters / departments)
 */
function buildCohortTrends(sessions = []) {
  const byWeek = new Map();
  for (const sess of sessions) {
    const dStr = String(sess.dateString || '').slice(0, 10);
    if (!dStr) continue;
    const dt = new Date(`${dStr}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) continue;
    // Monday-aligned week start label
    const day = dt.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diff);
    const weekKey = dt.toISOString().slice(0, 10);

    if (!byWeek.has(weekKey)) {
      byWeek.set(weekKey, { weekStart: weekKey, sessions: 0, present: 0, absent: 0 });
    }
    const bucket = byWeek.get(weekKey);
    bucket.sessions += 1;
    bucket.present += Number(sess.presentCount) || 0;
    bucket.absent += Number(sess.absentCount) || 0;
  }

  return [...byWeek.values()]
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
    .map((w) => ({
      ...w,
      percentage: calculatePercentage(w.present, w.absent)
    }));
}

/**
 * 4. Five Operational Dashboards
 */
function buildOperationalDashboards({
  sessions = [],
  students = [],
  records = [],
  subjects = [],
  marks = [],
  timetableSlots = []
}) {
  // 4A. Faculty Punctuality & Session-Start Delay
  const facultyMap = new Map();
  for (const s of sessions) {
    const fid = String(s.markedBy?._id || s.markedBy || 'unknown');
    const fname = s.markedBy?.name || 'Faculty';
    const delay = Math.max(0, Number(s.startDelayMinutes) || 0);
    if (!facultyMap.has(fid)) {
      facultyMap.set(fid, {
        facultyId: fid,
        facultyName: fname,
        sessions: 0,
        totalDelayMinutes: 0,
        onTimeSessions: 0,
        maxDelayMinutes: 0
      });
    }
    const f = facultyMap.get(fid);
    f.sessions += 1;
    f.totalDelayMinutes += delay;
    if (delay <= 5) f.onTimeSessions += 1;
    if (delay > f.maxDelayMinutes) f.maxDelayMinutes = delay;
  }
  const facultyPunctuality = [...facultyMap.values()]
    .map((f) => ({
      ...f,
      avgDelayMinutes: Number((f.totalDelayMinutes / Math.max(1, f.sessions)).toFixed(1)),
      onTimeRatePct: Number(((f.onTimeSessions / Math.max(1, f.sessions)) * 100).toFixed(1))
    }))
    .sort((a, b) => b.avgDelayMinutes - a.avgDelayMinutes);

  // 4B. Classroom / Lab Utilization
  const roomMap = new Map();
  for (const slot of timetableSlots) {
    const roomName = String(slot.room || 'Unassigned Room').trim();
    if (!roomMap.has(roomName)) {
      roomMap.set(roomName, {
        room: roomName,
        scheduledWeeklySlots: 0,
        conductedSessions: 0,
        presentSum: 0,
        capacitySum: 0
      });
    }
    roomMap.get(roomName).scheduledWeeklySlots += 1;
  }
  for (const s of sessions) {
    const roomName = String(s.room || 'Unassigned Room').trim();
    if (!roomMap.has(roomName)) {
      roomMap.set(roomName, {
        room: roomName,
        scheduledWeeklySlots: 0,
        conductedSessions: 0,
        presentSum: 0,
        capacitySum: 0
      });
    }
    const r = roomMap.get(roomName);
    r.conductedSessions += 1;
    r.presentSum += Number(s.presentCount) || 0;
    r.capacitySum += Math.max(
      1,
      Number(s.totalStudents) || Number(s.presentCount) + Number(s.absentCount)
    );
  }
  const roomUtilization = [...roomMap.values()]
    .map((r) => ({
      room: r.room,
      scheduledWeeklySlots: r.scheduledWeeklySlots,
      conductedSessions: r.conductedSessions,
      occupancyPct:
        r.capacitySum > 0 ? Number(((r.presentSum / r.capacitySum) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => b.conductedSessions - a.conductedSessions);

  // 4C. Subject Difficulty vs Attendance
  const subjAtt = new Map();
  for (const s of sessions) {
    const sid = String(s.subjectId?._id || s.subjectId);
    if (!subjAtt.has(sid)) subjAtt.set(sid, { present: 0, absent: 0 });
    subjAtt.get(sid).present += Number(s.presentCount) || 0;
    subjAtt.get(sid).absent += Number(s.absentCount) || 0;
  }
  const subjMarks = new Map();
  for (const m of marks) {
    if (!m.assessmentId || !m.assessmentId.maxMarks) continue;
    const sid = String(m.subjectId);
    if (!subjMarks.has(sid)) subjMarks.set(sid, []);
    const pct = m.absentFlag ? 0 : (Number(m.marks) / Number(m.assessmentId.maxMarks)) * 100;
    subjMarks.get(sid).push(pct);
  }
  const subjectDifficultyVsAttendance = subjects.map((subj) => {
    const sid = String(subj._id);
    const att = subjAtt.get(sid) || { present: 0, absent: 0 };
    const mArr = subjMarks.get(sid) || [];
    const avgMarksPct =
      mArr.length > 0 ? Number((mArr.reduce((a, b) => a + b, 0) / mArr.length).toFixed(1)) : null;
    const difficultyIndex = avgMarksPct !== null ? Number((100 - avgMarksPct).toFixed(1)) : null;
    return {
      subjectId: sid,
      subjectCode: subj.subjectCode,
      subjectName: subj.subjectName,
      attendancePct: calculatePercentage(att.present, att.absent),
      avgMarksPct,
      difficultyIndex
    };
  });

  // 4D. First-Hour vs Mid-Day vs Last-Hour Drop Analysis
  const hourBuckets = {
    firstHour: { label: 'First Hour (P1)', sessions: 0, present: 0, absent: 0 },
    midDay: { label: 'Mid-Day (P2-P4)', sessions: 0, present: 0, absent: 0 },
    lastHour: { label: 'Last Hour (P5-P6)', sessions: 0, present: 0, absent: 0 }
  };
  for (const s of sessions) {
    const p = inferPeriodNumber(s);
    const key = p === 1 ? 'firstHour' : p >= 5 ? 'lastHour' : 'midDay';
    hourBuckets[key].sessions += 1;
    hourBuckets[key].present += Number(s.presentCount) || 0;
    hourBuckets[key].absent += Number(s.absentCount) || 0;
  }
  const firstPct = calculatePercentage(hourBuckets.firstHour.present, hourBuckets.firstHour.absent);
  const midPct = calculatePercentage(hourBuckets.midDay.present, hourBuckets.midDay.absent);
  const lastPct = calculatePercentage(hourBuckets.lastHour.present, hourBuckets.lastHour.absent);
  const hourDropAnalysis = {
    buckets: [
      { key: 'firstHour', ...hourBuckets.firstHour, percentage: firstPct },
      { key: 'midDay', ...hourBuckets.midDay, percentage: midPct },
      { key: 'lastHour', ...hourBuckets.lastHour, percentage: lastPct }
    ],
    firstVsMidDropPct: Number((midPct - firstPct).toFixed(1)),
    lastVsMidDropPct: Number((midPct - lastPct).toFixed(1)),
    firstToLastDeltaPct: Number((lastPct - firstPct).toFixed(1))
  };

  // 4E. Dropout-Risk Cohort Funnel
  const recByStudent = new Map();
  for (const r of records) {
    const sid = String(r.studentId);
    if (!recByStudent.has(sid)) recByStudent.set(sid, { present: 0, absent: 0 });
    if (r.status === 'Present') recByStudent.get(sid).present += 1;
    else if (r.status === 'Absent') recByStudent.get(sid).absent += 1;
  }

  let watchlistCount = 0;
  let below75Count = 0;
  let below65Count = 0;
  let urgentDropoutRiskCount = 0;

  for (const st of students) {
    const agg = recByStudent.get(String(st._id)) || { present: 0, absent: 0 };
    const pct = agg.present + agg.absent > 0 ? calculatePercentage(agg.present, agg.absent) : 100;
    const score = Number(st.internalScore ?? 75);
    if (pct < 82) watchlistCount += 1;
    if (pct < 75) below75Count += 1;
    if (pct < 65) below65Count += 1;
    if (pct < 65 && score < 60) urgentDropoutRiskCount += 1;
  }

  const totalEnrolled = students.length;
  const dropoutFunnel = [
    { stage: 'enrolled', label: 'Total Enrolled', count: totalEnrolled, pctOfCohort: 100 },
    {
      stage: 'watchlist',
      label: 'Watchlist (<82%)',
      count: watchlistCount,
      pctOfCohort: totalEnrolled ? Number(((watchlistCount / totalEnrolled) * 100).toFixed(1)) : 0
    },
    {
      stage: 'below_75',
      label: 'Defaulters (<75%)',
      count: below75Count,
      pctOfCohort: totalEnrolled ? Number(((below75Count / totalEnrolled) * 100).toFixed(1)) : 0
    },
    {
      stage: 'below_65',
      label: 'Critical (<65%)',
      count: below65Count,
      pctOfCohort: totalEnrolled ? Number(((below65Count / totalEnrolled) * 100).toFixed(1)) : 0
    },
    {
      stage: 'urgent',
      label: 'Urgent Dropout Risk (<65% & Marks <60%)',
      count: urgentDropoutRiskCount,
      pctOfCohort: totalEnrolled
        ? Number(((urgentDropoutRiskCount / totalEnrolled) * 100).toFixed(1))
        : 0
    }
  ];

  return {
    facultyPunctuality,
    roomUtilization,
    subjectDifficultyVsAttendance,
    hourDropAnalysis,
    dropoutFunnel
  };
}

/**
 * 5. Predictive Next-Week Class-Size Forecast (Explainable Weekday Seasonality + Holiday Calendar)
 */
function forecastNextWeekClassSize({
  sessions = [],
  timetableSlots = [],
  holidays = [],
  avgClassRosterSize = 30,
  startDate = new Date()
}) {
  // Compute historical baseline rate & weekday seasonality factors
  let totalP = 0;
  let totalA = 0;
  const wdAgg = new Map();
  for (const s of sessions) {
    const p = Number(s.presentCount) || 0;
    const a = Number(s.absentCount) || 0;
    totalP += p;
    totalA += a;
    const wd = parseWeekday(s.dateString);
    if (!wdAgg.has(wd)) wdAgg.set(wd, { present: 0, absent: 0, sessions: 0, rosterSum: 0 });
    const b = wdAgg.get(wd);
    b.present += p;
    b.absent += a;
    b.sessions += 1;
    b.rosterSum += Number(s.totalStudents) || p + a;
  }

  const baselinePct = totalP + totalA > 0 ? calculatePercentage(totalP, totalA) : 80;
  const slotsByWd = new Map();
  for (const sl of timetableSlots) {
    const wd = Number(sl.dayOfWeek);
    slotsByWd.set(wd, (slotsByWd.get(wd) || 0) + 1);
  }

  const holidayDates = new Map();
  for (const h of holidays) {
    if (h.eventType && h.eventType !== 'Holiday') continue;
    const sDate = new Date(`${String(h.startDate).slice(0, 10)}T00:00:00Z`);
    const eDate = new Date(`${String(h.endDate || h.startDate).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(sDate.getTime())) continue;
    for (
      let cursor = new Date(sDate);
      cursor <= eDate && cursor.getTime() - sDate.getTime() <= 31 * 86400000;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      holidayDates.set(cursor.toISOString().slice(0, 10), h.title || 'Academic Holiday');
    }
  }

  const forecast = [];
  const base = new Date(startDate);
  base.setUTCHours(0, 0, 0, 0);

  for (let offset = 1; offset <= 7; offset++) {
    const dt = new Date(base);
    dt.setUTCDate(base.getUTCDate() + offset);
    const dateString = dt.toISOString().slice(0, 10);
    const wd = dt.getUTCDay();
    const weekday = WEEKDAY_LABELS[wd];
    const holidayName = holidayDates.get(dateString) || null;

    if (wd === 0 || holidayName) {
      forecast.push({
        dateString,
        weekday,
        isHoliday: true,
        holidayName: holidayName || 'Sunday Off',
        scheduledClasses: 0,
        expectedRoster: 0,
        expectedPresent: 0,
        predictedAttendancePct: 0,
        seasonalityFactor: 0,
        explanation: holidayName
          ? `Holiday (${holidayName}): 0 classes scheduled.`
          : 'Sunday weekly off: 0 classes scheduled.'
      });
      continue;
    }

    const wdStats = wdAgg.get(wd);
    const wdPct =
      wdStats && wdStats.present + wdStats.absent > 0
        ? calculatePercentage(wdStats.present, wdStats.absent)
        : baselinePct;
    // Smoothed blend: 70% weekday historical rate + 30% overall baseline
    const predictedPct = Number((0.7 * wdPct + 0.3 * baselinePct).toFixed(1));
    const seasonalityFactor = baselinePct > 0 ? Number((predictedPct / baselinePct).toFixed(3)) : 1;

    const scheduledClasses =
      slotsByWd.get(wd) || Math.max(1, Math.round(timetableSlots.length / 5));
    const avgRoster =
      wdStats && wdStats.sessions > 0
        ? Math.round(wdStats.rosterSum / wdStats.sessions)
        : avgClassRosterSize;
    const expectedRoster = scheduledClasses * avgRoster;
    const expectedPresent = Math.round((predictedPct / 100) * expectedRoster);

    forecast.push({
      dateString,
      weekday,
      isHoliday: false,
      holidayName: null,
      scheduledClasses,
      expectedRoster,
      expectedPresent,
      predictedAttendancePct: predictedPct,
      seasonalityFactor,
      explanation: `${weekday} seasonality (${seasonalityFactor}x vs ${baselinePct}% baseline) across ${scheduledClasses} class(es) -> ~${expectedPresent}/${expectedRoster} expected present.`
    });
  }

  return {
    baselineAttendancePct: baselinePct,
    days: forecast
  };
}

module.exports = {
  buildCalendarHeatmap,
  buildWeekdayPeriodMatrix,
  buildCohortTrends,
  buildOperationalDashboards,
  forecastNextWeekClassSize
};
