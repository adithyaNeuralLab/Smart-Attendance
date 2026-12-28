const mongoose = require('mongoose');

const metricsSchema = new mongoose.Schema(
  {
    accuracy: { type: Number, default: 0 },
    precision: { type: Number, default: 0 },
    recall: { type: Number, default: 0 },
    f1: { type: Number, default: 0 },
    auc: { type: Number, default: 0 },
    brierScore: { type: Number, default: 0 },
    confusionMatrix: {
      tp: { type: Number, default: 0 },
      fp: { type: Number, default: 0 },
      tn: { type: Number, default: 0 },
      fn: { type: Number, default: 0 }
    }
  },
  { _id: false }
);

const mlModelVersionSchema = new mongoose.Schema(
  {
    campusId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campus', default: null },
    version: { type: String, required: true, trim: true },
    algorithm: { type: String, default: 'logistic-regression', trim: true },
    targetLabel: { type: String, default: 'end_of_term_defaulter', trim: true },
    featureNames: [{ type: String }],
    weights: [{ type: Number }],
    bias: { type: Number, default: 0 },
    scaler: {
      means: [{ type: Number }],
      stds: [{ type: Number }]
    },
    hyperparameters: {
      learningRate: { type: Number, default: 0.15 },
      epochs: { type: Number, default: 400 },
      l2Lambda: { type: Number, default: 0.05 },
      decisionThreshold: { type: Number, default: 0.5 }
    },
    trainingSampleCount: { type: Number, default: 0 },
    validationSampleCount: { type: Number, default: 0 },
    archiveSourceCount: { type: Number, default: 0 },
    metrics: { type: metricsSchema, default: () => ({}) },
    ruleBasedComparison: { type: metricsSchema, default: () => ({}) },
    featureImportance: [
      {
        feature: String,
        weight: Number,
        direction: String
      }
    ],
    isActive: { type: Boolean, default: false },
    trainedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    trainedByName: { type: String, default: 'System' },
    notes: { type: String, default: '', maxlength: 500 }
  },
  { timestamps: true }
);

mlModelVersionSchema.index({ campusId: 1, createdAt: -1 });
mlModelVersionSchema.index({ campusId: 1, isActive: 1 });

module.exports = mongoose.model('MlModelVersion', mlModelVersionSchema);
