const {
  calculatePercentage,
  calculateEligibilityAdvice,
  calculateConsecutiveAbsences
} = require('./attendanceMath');

/**
 * AI-Powered Attendance Prediction, Engagement Risk & Anomaly Pattern Engine
 */

function predictStudentTrajectory(
  recordsAsc = [],
  internalScore = 78,
  thresholdPct = 75,
  remainingClassesEstimate = 15,
  assessmentTrend = null
) {
  let present = 0;
  let absent = 0;
  let leave = 0;

  for (const r of recordsAsc) {
    if (r.status === 'Present') present++;
    else if (r.status === 'Absent') absent++;
    else if (r.status === 'Leave') leave++;
  }

  const eligible = present + absent;
  const currentPct = calculatePercentage(present, absent);

  // Recent momentum (last 6 eligible classes)
  const eligibleRecs = recordsAsc.filter((r) => r.status === 'Present' || r.status === 'Absent');
  const recentWindow = eligibleRecs.slice(-6);
  const recentPresent = recentWindow.filter((r) => r.status === 'Present').length;
  const recentRate =
    recentWindow.length > 0 ? recentPresent / recentWindow.length : currentPct / 100;

  // Weighted rate: 60% recent momentum + 40% historical baseline
  const baselineRate = eligible > 0 ? present / eligible : 0.85;
  const projectedRate = eligible > 0 ? 0.6 * recentRate + 0.4 * baselineRate : 0.85;

  const expectedFuturePresent = Math.round(remainingClassesEstimate * projectedRate);
  const projectedFinalEligible = eligible + remainingClassesEstimate;
  const projectedFinalPercentage =
    projectedFinalEligible > 0
      ? Number((((present + expectedFuturePresent) / projectedFinalEligible) * 100).toFixed(2))
      : 0;

  const descRecords = [...recordsAsc].reverse();
  const consecutiveAbsences = calculateConsecutiveAbsences(descRecords);

  // Risk score (0 = safe, 100 = critical)
  let riskScore = 0;
  if (currentPct < thresholdPct) {
    riskScore += Math.min(55, (thresholdPct - currentPct) * 2.1);
  } else if (currentPct < thresholdPct + 7) {
    riskScore += 18;
  }
  if (projectedFinalPercentage < thresholdPct) {
    riskScore += 20;
  }
  riskScore += Math.min(18, consecutiveAbsences * 5);
  if (internalScore < 60) riskScore += 15;
  else if (internalScore < 72) riskScore += 7;

  // Factor latest assessment score trend (Improving / Declining) into risk score
  const normalizedTrend =
    assessmentTrend && assessmentTrend.direction
      ? assessmentTrend
      : { direction: 'Stable', deltaPct: 0, latestScorePct: null };
  if (normalizedTrend.direction === 'Declining') {
    riskScore += Math.abs(Number(normalizedTrend.deltaPct) || 0) >= 12 ? 12 : 8;
  } else if (normalizedTrend.direction === 'Improving' && riskScore > 0) {
    riskScore = Math.max(0, riskScore - 5);
  }

  riskScore = Math.min(100, Math.max(0, Math.round(riskScore)));

  let riskCategory = 'Low Risk';
  if (riskScore >= 65) riskCategory = 'Critical Risk';
  else if (riskScore >= 38) riskCategory = 'High Risk';
  else if (riskScore >= 18) riskCategory = 'Watchlist';

  const advice = calculateEligibilityAdvice(present, absent, thresholdPct);
  const recommendations = [];
  if (currentPct < thresholdPct) {
    recommendations.push(advice.adviceText);
  } else if (projectedFinalPercentage < thresholdPct) {
    recommendations.push(
      'Recent attendance velocity is dropping; maintain regular attendance to avoid slipping below threshold.'
    );
  } else {
    recommendations.push(advice.adviceText);
  }

  if (consecutiveAbsences >= 2) {
    recommendations.push(
      `Detected ${consecutiveAbsences} consecutive absences; schedule faculty/proctor check-in.`
    );
  }
  if (internalScore < 65) {
    recommendations.push(
      `Internal assessment score (${internalScore}%) indicates academic risk; combine attendance recovery with mentoring.`
    );
  }
  if (normalizedTrend.direction === 'Declining') {
    recommendations.push(
      `Assessment marks are declining (${normalizedTrend.deltaPct}% vs prior average); prioritize tutoring & attendance.`
    );
  } else if (normalizedTrend.direction === 'Improving') {
    recommendations.push(
      `Assessment marks are improving (+${normalizedTrend.deltaPct}% vs prior average); keep up the positive momentum.`
    );
  }

  return {
    currentPercentage: currentPct,
    recentWindowPercentage: Number((recentRate * 100).toFixed(1)),
    projectedEndPercentage: projectedFinalPercentage,
    trendDirection:
      recentRate + 0.03 < baselineRate
        ? 'Declining'
        : recentRate - 0.03 > baselineRate
          ? 'Improving'
          : 'Stable',
    assessmentTrend: normalizedTrend,
    consecutiveAbsences,
    internalScore,
    riskScore,
    riskCategory,
    willMeetThreshold: projectedFinalPercentage >= thresholdPct,
    recommendations,
    eligibilityAdvice: advice
  };
}

function detectAttendanceAnomalies({ students, records, sessions }) {
  const anomalies = [];
  const recordsByStudent = new Map();

  for (const r of records) {
    const sid = String(r.studentId);
    if (!recordsByStudent.has(sid)) recordsByStudent.set(sid, []);
    recordsByStudent.get(sid).push(r);
  }

  // 1. Day-of-week (e.g. Monday) absence pattern & subject drop detection
  for (const st of students) {
    const stRecords = recordsByStudent.get(String(st._id)) || [];
    if (stRecords.length < 4) continue;

    let mondayTotal = 0;
    let mondayAbsent = 0;
    const subjMap = new Map();

    for (const r of stRecords) {
      const dt = new Date(r.date);
      if (!Number.isNaN(dt.getTime()) && dt.getDay() === 1 && r.status !== 'Leave') {
        mondayTotal++;
        if (r.status === 'Absent') mondayAbsent++;
      }
      const subjId = String(r.subjectId);
      if (!subjMap.has(subjId)) subjMap.set(subjId, { present: 0, absent: 0 });
      if (r.status === 'Present') subjMap.get(subjId).present++;
      else if (r.status === 'Absent') subjMap.get(subjId).absent++;
    }

    if (mondayTotal >= 2 && mondayAbsent / mondayTotal >= 0.65) {
      anomalies.push({
        type: 'Repeated Monday Absences',
        severity: 'warning',
        entity: `${st.usn} (${st.name})`,
        detail: `Absent on ${mondayAbsent}/${mondayTotal} Mondays (${Math.round((mondayAbsent / mondayTotal) * 100)}%).`
      });
    }

    // Subject spike detection
    let overallP = 0;
    let overallA = 0;
    subjMap.forEach((v) => {
      overallP += v.present;
      overallA += v.absent;
    });
    const overallPct = calculatePercentage(overallP, overallA);
    for (const [subjId, counts] of subjMap.entries()) {
      const sPct = calculatePercentage(counts.present, counts.absent);
      if (counts.present + counts.absent >= 3 && overallPct - sPct >= 22) {
        anomalies.push({
          type: 'Subject-Specific Absence Spike',
          severity: 'danger',
          entity: `${st.usn} (${st.name})`,
          detail: `Subject attendance (${sPct}%) is ${Math.round(overallPct - sPct)}% below student's overall average (${overallPct}%).`,
          subjectId: subjId
        });
      }
    }
  }

  // 2. Irregular session marking (> 48 hours after session date) & bulk edit spikes
  for (const sess of sessions) {
    if (sess.date && sess.createdAt) {
      const diffHours =
        (new Date(sess.createdAt).getTime() - new Date(sess.date).getTime()) / 3600000;
      if (diffHours > 48) {
        anomalies.push({
          type: 'Late / Irregular Session Marking',
          severity: 'info',
          entity: sess.subjectId?.subjectCode || String(sess.subjectId),
          detail: `Session for ${sess.dateString} was logged ${Math.round(diffHours)}h after scheduled date.`
        });
      }
    }
  }

  // 3. Suspicious modification count
  const modifiedRecords = records.filter(
    (r) => Array.isArray(r.changeHistory) && r.changeHistory.length >= 2
  );
  if (modifiedRecords.length > 0) {
    anomalies.push({
      type: 'Multiple Status Revisions',
      severity: 'warning',
      entity: `${modifiedRecords.length} record(s)`,
      detail: `${modifiedRecords.length} attendance records have been modified 2+ times; review change history.`
    });
  }

  return anomalies.slice(0, 40);
}

module.exports = {
  predictStudentTrajectory,
  detectAttendanceAnomalies
};
