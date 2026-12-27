const GradeScale = require('../models/GradeScale');

/**
 * Resolves letter grade, grade point, and pass status from a campus GradeScale.
 * Handles unsorted bands, out-of-range inputs, boundary values, and NaN cleanly.
 */
function resolveGradeFromScale(percentage, scale = null) {
  const bands =
    scale && Array.isArray(scale.bands) && scale.bands.length > 0
      ? [...scale.bands]
      : [...GradeScale.DEFAULT_GRADE_BANDS];
  const passPct =
    scale && typeof scale.passPercentage === 'number' && !Number.isNaN(scale.passPercentage)
      ? scale.passPercentage
      : 40;

  const raw = Number(percentage);
  if (!Number.isFinite(raw)) {
    return { grade: 'F', gradePoint: 0, passed: false, description: 'Invalid Score' };
  }
  const pct = Math.max(0, Math.min(100, raw));

  bands.sort((a, b) => Number(b.minPercentage) - Number(a.minPercentage));

  for (const band of bands) {
    if (pct >= Number(band.minPercentage)) {
      const gp = Number(band.gradePoint) || 0;
      const passed = pct >= passPct && gp > 0;
      return {
        grade: band.grade,
        gradePoint: gp,
        passed,
        description: band.description || ''
      };
    }
  }

  return { grade: 'F', gradePoint: 0, passed: false, description: 'Fail' };
}

/**
 * Computes weighted percentage for a student across a subject's assessments.
 * Each item: { marks, absentFlag, maxMarks, weight }.
 */
function computeSubjectWeightedPercentage(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { weightedPercentage: 0, totalWeight: 0, evaluatedCount: 0 };
  }

  let weightedSum = 0;
  let totalWeight = 0;
  let rawMarksSum = 0;
  let rawMaxSum = 0;

  for (const it of items) {
    const maxMarks = Math.max(1, Number(it.maxMarks) || 1);
    const effectiveMarks = it.absentFlag
      ? 0
      : Math.max(0, Math.min(maxMarks, Number(it.marks) || 0));
    const pct = (effectiveMarks / maxMarks) * 100;
    const weight = Math.max(0, Number(it.weight) || 0);

    weightedSum += pct * weight;
    totalWeight += weight;
    rawMarksSum += effectiveMarks;
    rawMaxSum += maxMarks;
  }

  const finalPct =
    totalWeight > 0
      ? weightedSum / totalWeight
      : rawMaxSum > 0
        ? (rawMarksSum / rawMaxSum) * 100
        : 0;

  return {
    weightedPercentage: Number(Math.max(0, Math.min(100, finalPct)).toFixed(2)),
    totalWeight: Number(totalWeight.toFixed(2)),
    evaluatedCount: items.length
  };
}

/**
 * Credit-weighted SGPA = sum(credits * gradePoint) / sum(credits).
 */
function computeSgpa(subjectGrades = []) {
  if (!Array.isArray(subjectGrades) || subjectGrades.length === 0) {
    return { sgpa: 0, totalCredits: 0 };
  }
  let weightedPts = 0;
  let totalCredits = 0;

  for (const s of subjectGrades) {
    const credits = Math.max(0, Number(s.credits) || 0);
    const gp = Math.max(0, Number(s.gradePoint) || 0);
    if (credits <= 0) continue;
    weightedPts += credits * gp;
    totalCredits += credits;
  }

  if (totalCredits <= 0) return { sgpa: 0, totalCredits: 0 };
  return {
    sgpa: Number((weightedPts / totalCredits).toFixed(2)),
    totalCredits
  };
}

/**
 * Credit-weighted CGPA across multiple semesters.
 */
function computeCgpa(semesterRecords = []) {
  if (!Array.isArray(semesterRecords) || semesterRecords.length === 0) {
    return { cgpa: 0, cumulativeCredits: 0 };
  }
  let weighted = 0;
  let totalCredits = 0;

  for (const sem of semesterRecords) {
    const credits = Math.max(0, Number(sem.totalCredits) || 0);
    const sgpa = Math.max(0, Number(sem.sgpa) || 0);
    if (credits <= 0) continue;
    weighted += credits * sgpa;
    totalCredits += credits;
  }

  if (totalCredits <= 0) return { cgpa: 0, cumulativeCredits: 0 };
  return {
    cgpa: Number((weighted / totalCredits).toFixed(2)),
    cumulativeCredits: totalCredits
  };
}

/**
 * Privacy-preserving class average & rank band (never exposes other students' identities).
 */
function computeRankBand(studentPercentage, cohortPercentages = []) {
  const valid = cohortPercentages.map(Number).filter((v) => Number.isFinite(v));
  const cohortSize = valid.length;
  if (cohortSize === 0) {
    return {
      classAverage: 0,
      percentile: 0,
      band: 'Unranked',
      cohortSize: 0
    };
  }

  const classAverage = Number((valid.reduce((s, v) => s + v, 0) / cohortSize).toFixed(2));
  const val = Number(studentPercentage) || 0;
  const atOrBelow = valid.filter((v) => v <= val).length;
  const percentile = Number(((atOrBelow / cohortSize) * 100).toFixed(1));

  let band = 'Needs Focus';
  if (percentile >= 90) band = 'Top 10%';
  else if (percentile >= 75) band = 'Top 25%';
  else if (percentile >= 50) band = 'Upper Half';
  else if (percentile >= 25) band = 'Lower Half';

  return {
    classAverage,
    percentile,
    band,
    cohortSize
  };
}

/**
 * Pearson correlation coefficient r in [-1, 1]. Returns 0 when variance is 0 or < 2 samples.
 */
function computePearsonCorrelation(xs = [], ys = []) {
  if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length !== ys.length || xs.length < 2) {
    return 0;
  }
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const denom = Math.sqrt(denX * denY);
  if (denom < 1e-10) return 0;
  return Number(Math.max(-1, Math.min(1, num / denom)).toFixed(3));
}

/**
 * Computes latest assessment score trend (Improving / Declining / Stable) from chronological entries.
 * Each item: { percentage, dateString }
 */
function computeAssessmentTrend(chronologicalScores = []) {
  const valid = chronologicalScores
    .map((s) => Number(s.percentage))
    .filter((v) => Number.isFinite(v));

  if (valid.length === 0) {
    return {
      direction: 'Stable',
      latestScorePct: null,
      previousScorePct: null,
      deltaPct: 0,
      sampleCount: 0
    };
  }
  if (valid.length === 1) {
    return {
      direction: 'Stable',
      latestScorePct: Number(valid[0].toFixed(1)),
      previousScorePct: null,
      deltaPct: 0,
      sampleCount: 1
    };
  }

  const latest = valid[valid.length - 1];
  const prior = valid.slice(0, -1);
  const priorAvg = prior.reduce((s, v) => s + v, 0) / prior.length;
  const delta = Number((latest - priorAvg).toFixed(1));

  let direction = 'Stable';
  if (delta >= 5) direction = 'Improving';
  else if (delta <= -5) direction = 'Declining';

  return {
    direction,
    latestScorePct: Number(latest.toFixed(1)),
    previousScorePct: Number(priorAvg.toFixed(1)),
    deltaPct: delta,
    sampleCount: valid.length
  };
}

/**
 * Maps NBA/NAAC CO attainment percentage to standard 0-3 attainment level.
 */
function computeCoAttainmentLevel(attainedStudentsPct) {
  if (attainedStudentsPct >= 70) return 3;
  if (attainedStudentsPct >= 60) return 2;
  if (attainedStudentsPct >= 50) return 1;
  return 0;
}

module.exports = {
  resolveGradeFromScale,
  computeSubjectWeightedPercentage,
  computeSgpa,
  computeCgpa,
  computeRankBand,
  computePearsonCorrelation,
  computeAssessmentTrend,
  computeCoAttainmentLevel
};
