/**
 * Shared Attendance Calculation Utilities
 * Formula: (Present / (Present + Absent)) * 100
 * Approved Leave is excluded from the eligible denominator.
 */

function calculatePercentage(present = 0, absent = 0) {
  const eligible = Number(present) + Number(absent);
  if (eligible <= 0) return 0;
  return Number(((Number(present) / eligible) * 100).toFixed(2));
}

function getAttendanceStatus(percentage, thresholdPct = 75) {
  if (percentage >= 90) return 'Excellent';
  if (percentage >= thresholdPct) return 'Good';
  return 'Low Attendance';
}

/**
 * Compute how many consecutive classes a student needs to reach 75%
 * or how many classes they can safely miss while staying >= 75%.
 */
function calculateEligibilityAdvice(present = 0, absent = 0, thresholdPct = 75) {
  const p = Number(present);
  const a = Number(absent);
  const eligible = p + a;
  const target = thresholdPct / 100;

  if (eligible === 0) {
    return {
      isEligible: true,
      classesNeededForTarget: 0,
      safeBunkMargin: 0,
      adviceText: 'No classes conducted yet.'
    };
  }

  const currentPct = calculatePercentage(p, a);
  if (currentPct < thresholdPct) {
    // Solve: (p + x) / (eligible + x) >= target => x >= (target * eligible - p) / (1 - target)
    const needed = Math.ceil((target * eligible - p) / (1 - target));
    const classesNeeded = Math.max(0, needed);
    return {
      isEligible: false,
      classesNeededForTarget: classesNeeded,
      safeBunkMargin: 0,
      adviceText: `Attend the next ${classesNeeded} consecutive class${classesNeeded === 1 ? '' : 'es'} to reach ${thresholdPct}%.`
    };
  }

  // Solve: p / (eligible + y) >= target => y <= (p / target) - eligible
  const margin = Math.floor(p / target - eligible);
  const safeMargin = Math.max(0, margin);
  return {
    isEligible: true,
    classesNeededForTarget: 0,
    safeBunkMargin: safeMargin,
    adviceText:
      safeMargin > 0
        ? `You can miss up to ${safeMargin} class${safeMargin === 1 ? '' : 'es'} and stay above ${thresholdPct}%.`
        : `On the border of ${thresholdPct}% — avoid missing the next class.`
  };
}

/**
 * Count consecutive 'Absent' records starting from the most recent record
 * @param {Array<{status: string}>} recordsDesc - sorted newest first
 */
function calculateConsecutiveAbsences(recordsDesc = []) {
  let count = 0;
  for (const rec of recordsDesc) {
    if (rec.status === 'Absent') {
      count++;
    } else {
      break;
    }
  }
  return count;
}

module.exports = {
  calculatePercentage,
  getAttendanceStatus,
  calculateEligibilityAdvice,
  calculateConsecutiveAbsences
};
