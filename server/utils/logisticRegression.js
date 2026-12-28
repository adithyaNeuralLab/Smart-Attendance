/**
 * Lightweight Pure-JS Logistic Regression Trainer & Evaluator
 * Trains binary defaulter classifiers on archived semester snapshots and compares
 * Precision / Recall / F1 / AUC-ROC against the rule-based risk engine.
 */

const FEATURE_NAMES = [
  'currentPercentage',
  'recentWindowPercentage',
  'consecutiveAbsences',
  'internalScore',
  'assessmentDeltaPct',
  'gapBelowThreshold'
];

function sigmoid(z) {
  const clamped = Math.max(-35, Math.min(35, z));
  return 1 / (1 + Math.exp(-clamped));
}

function extractFeatureVector(sample) {
  const threshold = Number.isFinite(Number(sample.thresholdPercentage))
    ? Number(sample.thresholdPercentage)
    : 75;
  const currentPct = Number.isFinite(Number(sample.currentPercentage))
    ? Number(sample.currentPercentage)
    : Number(sample.percentage) || 0;
  const recentWindowPct = Number.isFinite(Number(sample.recentWindowPercentage))
    ? Number(sample.recentWindowPercentage)
    : currentPct;
  const consecutiveAbsences = Number.isFinite(Number(sample.consecutiveAbsences))
    ? Number(sample.consecutiveAbsences)
    : currentPct < 60
      ? 4
      : currentPct < 75
        ? 2
        : 0;
  const internalScore = Number.isFinite(Number(sample.internalScore))
    ? Number(sample.internalScore)
    : Math.max(30, Math.min(98, currentPct * 0.9 + 6));
  const assessmentDeltaPct = Number.isFinite(Number(sample.assessmentDeltaPct))
    ? Number(sample.assessmentDeltaPct)
    : 0;
  const gapBelowThreshold = Math.max(0, threshold - currentPct);

  return [
    currentPct,
    recentWindowPct,
    consecutiveAbsences,
    internalScore,
    assessmentDeltaPct,
    gapBelowThreshold
  ];
}

function fitScaler(matrix) {
  const d = matrix[0]?.length || FEATURE_NAMES.length;
  const n = Math.max(1, matrix.length);
  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);

  for (const row of matrix) {
    for (let j = 0; j < d; j++) means[j] += row[j];
  }
  for (let j = 0; j < d; j++) means[j] /= n;

  for (let j = 0; j < d; j++) {
    let varSum = 0;
    for (const row of matrix) {
      const diff = row[j] - means[j];
      varSum += diff * diff;
    }
    const std = Math.sqrt(varSum / n);
    stds[j] = std > 1e-6 ? std : 1;
  }

  return {
    means: means.map((v) => Number(v.toFixed(6))),
    stds: stds.map((v) => Number(v.toFixed(6)))
  };
}

function transformRow(row, scaler) {
  return row.map((v, j) => (v - scaler.means[j]) / (scaler.stds[j] || 1));
}

function predictDefaulterProbability(sampleOrFeatures, model) {
  const raw = Array.isArray(sampleOrFeatures)
    ? sampleOrFeatures
    : extractFeatureVector(sampleOrFeatures);
  const scaled = model.scaler ? transformRow(raw, model.scaler) : raw;
  let z = Number(model.bias) || 0;
  for (let j = 0; j < scaled.length; j++) {
    z += scaled[j] * (Number(model.weights[j]) || 0);
  }
  return Number(sigmoid(z).toFixed(4));
}

/**
 * Exact classification metrics including trapezoidal ROC-AUC & Brier Score.
 */
function computeClassificationMetrics(yTrue = [], yProb = [], threshold = 0.5) {
  const n = Math.min(yTrue.length, yProb.length);
  if (n === 0) {
    return {
      accuracy: 0,
      precision: 0,
      recall: 0,
      f1: 0,
      auc: 0.5,
      brierScore: 0,
      confusionMatrix: { tp: 0, fp: 0, tn: 0, fn: 0 }
    };
  }

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let brierSum = 0;

  for (let i = 0; i < n; i++) {
    const actual = yTrue[i] ? 1 : 0;
    const prob = Math.max(0, Math.min(1, Number(yProb[i]) || 0));
    const pred = prob >= threshold ? 1 : 0;
    if (actual === 1 && pred === 1) tp++;
    else if (actual === 0 && pred === 1) fp++;
    else if (actual === 0 && pred === 0) tn++;
    else fn++;
    brierSum += (prob - actual) * (prob - actual);
  }

  const accuracy = (tp + tn) / n;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const brierScore = brierSum / n;

  // ROC-AUC via Mann-Whitney U / tie-aware rank equivalence
  const positives = [];
  const negatives = [];
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, Math.min(1, Number(yProb[i]) || 0));
    if (yTrue[i]) positives.push(p);
    else negatives.push(p);
  }

  let auc = 0.5;
  if (positives.length > 0 && negatives.length > 0) {
    let concordant = 0;
    for (const pos of positives) {
      for (const neg of negatives) {
        if (pos > neg) concordant += 1;
        else if (pos === neg) concordant += 0.5;
      }
    }
    auc = concordant / (positives.length * negatives.length);
  }

  return {
    accuracy: Number(accuracy.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    auc: Number(auc.toFixed(4)),
    brierScore: Number(brierScore.toFixed(4)),
    confusionMatrix: { tp, fp, tn, fn }
  };
}

/**
 * Rule-based probability proxy (riskScore / 100) for apples-to-apples validation comparison.
 */
function computeRuleBasedBaselineProb(sample) {
  const threshold = Number.isFinite(Number(sample.thresholdPercentage))
    ? Number(sample.thresholdPercentage)
    : 75;
  const currentPct = Number.isFinite(Number(sample.currentPercentage))
    ? Number(sample.currentPercentage)
    : Number(sample.percentage) || 0;
  const consecutiveAbsences = Number(sample.consecutiveAbsences) || 0;
  const internalScore = Number.isFinite(Number(sample.internalScore))
    ? Number(sample.internalScore)
    : 75;
  const assessmentDeltaPct = Number(sample.assessmentDeltaPct) || 0;

  let risk = 0;
  if (currentPct < threshold) risk += Math.min(55, (threshold - currentPct) * 2.1);
  else if (currentPct < threshold + 7) risk += 18;
  risk += Math.min(18, consecutiveAbsences * 5);
  if (internalScore < 60) risk += 15;
  else if (internalScore < 72) risk += 7;
  if (assessmentDeltaPct <= -12) risk += 12;
  else if (assessmentDeltaPct <= -5) risk += 8;
  else if (assessmentDeltaPct >= 5 && risk > 0) risk = Math.max(0, risk - 5);

  return Math.min(1, Math.max(0, risk / 100));
}

/**
 * Deterministic stratified train/validation split (75% train / 25% val).
 */
function stratifiedSplit(samples) {
  const pos = samples.filter((s) => s.label === 1);
  const neg = samples.filter((s) => s.label === 0);

  const train = [];
  const val = [];

  const splitClass = (arr) => {
    arr.forEach((item, idx) => {
      if (idx % 4 === 3 && arr.length >= 4) val.push(item);
      else train.push(item);
    });
  };

  splitClass(pos);
  splitClass(neg);

  if (val.length === 0) {
    return { train: samples, val: samples };
  }
  return { train, val };
}

/**
 * Train L2-regularized Logistic Regression using batch gradient descent.
 * Each sample: { ...features, label: 0 | 1 }
 */
function trainLogisticRegression(samples = [], options = {}) {
  const learningRate = Number(options.learningRate) || 0.15;
  const epochs = Math.min(2000, Math.max(50, Number(options.epochs) || 400));
  const l2Lambda = Number(options.l2Lambda) || 0.05;
  const decisionThreshold = Number(options.decisionThreshold) || 0.5;

  if (!Array.isArray(samples) || samples.length < 4) {
    throw new Error(
      'At least 4 archived student samples are required to train Logistic Regression.'
    );
  }

  const normalized = samples.map((s) => ({
    raw: s,
    features: extractFeatureVector(s),
    label: s.label ? 1 : 0
  }));

  const { train, val } = stratifiedSplit(normalized);
  const scaler = fitScaler(train.map((t) => t.features));
  const XTrain = train.map((t) => transformRow(t.features, scaler));
  const yTrain = train.map((t) => t.label);

  const d = FEATURE_NAMES.length;
  const weights = new Array(d).fill(0);
  let bias = 0;
  const m = XTrain.length;

  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < m; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += XTrain[i][j] * weights[j];
      const err = sigmoid(z) - yTrain[i];
      gradB += err;
      for (let j = 0; j < d; j++) {
        gradW[j] += err * XTrain[i][j];
      }
    }

    bias -= (learningRate * gradB) / m;
    for (let j = 0; j < d; j++) {
      weights[j] -= learningRate * (gradW[j] / m + (l2Lambda * weights[j]) / m);
    }
  }

  const roundedWeights = weights.map((w) => Number(w.toFixed(6)));
  const roundedBias = Number(bias.toFixed(6));

  const modelArtifact = {
    featureNames: FEATURE_NAMES,
    weights: roundedWeights,
    bias: roundedBias,
    scaler
  };

  const yVal = val.map((v) => v.label);
  const mlProbs = val.map((v) => predictDefaulterProbability(v.features, modelArtifact));
  const ruleProbs = val.map((v) => computeRuleBasedBaselineProb(v.raw));

  const metrics = computeClassificationMetrics(yVal, mlProbs, decisionThreshold);
  const ruleBasedComparison = computeClassificationMetrics(yVal, ruleProbs, 0.38);

  const featureImportance = FEATURE_NAMES.map((name, idx) => ({
    feature: name,
    weight: roundedWeights[idx],
    direction: roundedWeights[idx] >= 0 ? 'increases_risk' : 'reduces_risk'
  })).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));

  return {
    ...modelArtifact,
    hyperparameters: { learningRate, epochs, l2Lambda, decisionThreshold },
    trainingSampleCount: train.length,
    validationSampleCount: val.length,
    metrics,
    ruleBasedComparison,
    featureImportance
  };
}

module.exports = {
  FEATURE_NAMES,
  sigmoid,
  extractFeatureVector,
  predictDefaulterProbability,
  computeClassificationMetrics,
  computeRuleBasedBaselineProb,
  trainLogisticRegression
};
