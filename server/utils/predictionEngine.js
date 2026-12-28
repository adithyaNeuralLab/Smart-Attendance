const {
  calculatePercentage,
  calculateEligibilityAdvice,
  calculateConsecutiveAbsences
} = require('./attendanceMath');

/**
 * AI-Powered Attendance Prediction, Explainable SHAP-Like Risk & Anomaly Pattern Engine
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

  // Explainable SHAP-like additive risk decomposition (0 = safe, 100 = critical)
  const baseRisk = 0;
  const rawFactors = [];

  if (currentPct < thresholdPct) {
    const gap = Number((thresholdPct - currentPct).toFixed(1));
    const pts = Math.round(Math.min(55, gap * 2.1));
    rawFactors.push({
      factor: 'attendance_below_threshold',
      delta: pts,
      value: currentPct,
      label: `+${pts} risk: Attendance ${currentPct}% is ${gap}% below ${thresholdPct}% threshold`
    });
  } else if (currentPct < thresholdPct + 7) {
    rawFactors.push({
      factor: 'thin_attendance_buffer',
      delta: 18,
      value: currentPct,
      label: `+18 risk: Attendance ${currentPct}% is within 7% of ${thresholdPct}% threshold`
    });
  }

  if (projectedFinalPercentage < thresholdPct) {
    rawFactors.push({
      factor: 'projected_defaulter_trajectory',
      delta: 20,
      value: projectedFinalPercentage,
      label: `+20 risk: Projected end-of-term ${projectedFinalPercentage}% falls below ${thresholdPct}%`
    });
  }

  if (consecutiveAbsences > 0) {
    const streakPts = Math.min(18, consecutiveAbsences * 5);
    rawFactors.push({
      factor: 'consecutive_absences',
      delta: streakPts,
      value: consecutiveAbsences,
      label: `+${streakPts} risk: ${consecutiveAbsences} consecutive absence${consecutiveAbsences === 1 ? '' : 's'}`
    });
  }

  if (internalScore < 60) {
    rawFactors.push({
      factor: 'low_internal_marks',
      delta: 15,
      value: internalScore,
      label: `+15 risk: Low internal assessment score (${internalScore}%)`
    });
  } else if (internalScore < 72) {
    rawFactors.push({
      factor: 'moderate_internal_marks',
      delta: 7,
      value: internalScore,
      label: `+7 risk: Below-average internal assessment score (${internalScore}%)`
    });
  }

  // Factor latest assessment score trend (Improving / Declining) into risk score
  const normalizedTrend =
    assessmentTrend && assessmentTrend.direction
      ? assessmentTrend
      : { direction: 'Stable', deltaPct: 0, latestScorePct: null };

  const preTrendSum = rawFactors.reduce((acc, f) => acc + f.delta, baseRisk);
  if (normalizedTrend.direction === 'Declining') {
    const trendPts = Math.abs(Number(normalizedTrend.deltaPct) || 0) >= 12 ? 12 : 8;
    rawFactors.push({
      factor: 'declining_assessment_trend',
      delta: trendPts,
      value: normalizedTrend.deltaPct,
      label: `+${trendPts} risk: Declining assessment trend (${normalizedTrend.deltaPct}% vs prior avg)`
    });
  } else if (normalizedTrend.direction === 'Improving' && preTrendSum > 0) {
    const credit = -Math.min(5, preTrendSum);
    rawFactors.push({
      factor: 'improving_assessment_trend',
      delta: credit,
      value: normalizedTrend.deltaPct,
      label: `${credit} risk: Improving assessment trend (+${normalizedTrend.deltaPct}% vs prior avg)`
    });
  }

  const unclampedRisk = rawFactors.reduce((acc, f) => acc + f.delta, baseRisk);
  const riskScore = Math.min(100, Math.max(0, Math.round(unclampedRisk)));

  // Sort contributing factors by largest absolute contribution first (SHAP waterfall order)
  const contributingFactors = [...rawFactors].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  if (unclampedRisk > 100) {
    contributingFactors.push({
      factor: 'cap_adjustment',
      delta: 100 - unclampedRisk,
      value: 100,
      label: `${100 - unclampedRisk} cap: Score bounded at maximum 100`
    });
  }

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
    baseRisk,
    riskScore,
    riskCategory,
    contributingFactors,
    willMeetThreshold: projectedFinalPercentage >= thresholdPct,
    recommendations,
    eligibilityAdvice: advice,
    leaveCount: leave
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
