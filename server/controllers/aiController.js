const env = require('../config/env');
const ArchivedRecord = require('../models/ArchivedRecord');
const MlModelVersion = require('../models/MlModelVersion');
const AiPolicySettings = require('../models/AiPolicySettings');
const { AppError } = require('../utils/AppError');
const { isValidObjectId, asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const { trainLogisticRegression } = require('../utils/logisticRegression');
const {
  getAllowedToolsForRole,
  resolveCampusAiPolicy,
  runAssistantChat,
  generateWeeklyHodBrief,
  generateCounsellingDraft
} = require('../services/aiAssistantService');

function buildCampusFilter(campusId) {
  if (!campusId) return {};
  return { $or: [{ campusId }, { campusId: null }] };
}

function getQuickPromptsForRole(role) {
  if (role === 'student') {
    return [
      'How many classes can I skip in DBMS?',
      'What is my attendance summary and risk breakdown?',
      'Show my marks, SGPA and CGPA'
    ];
  }
  if (role === 'parent') {
    return ['How is my ward doing this semester?'];
  }
  if (role === 'hod' || role === 'admin') {
    return [
      'Which students in 5th sem CSE are below 75%?',
      'Generate weekly HoD brief',
      'What is the attendance vs marks correlation?',
      'Draft counselling note for 1MS21CS020'
    ];
  }
  return [
    'Which students in 5th sem CSE are below 75%?',
    'Explain risk factors for 1MS21CS020',
    'Draft counselling note for 1MS21CS020',
    'What is the attendance vs marks correlation?'
  ];
}

// 1. GET /api/v1/ai/assistant/tools — Allowed tools & metadata for caller's role
exports.getAssistantCapabilities = async (req, res, next) => {
  try {
    const policy = await resolveCampusAiPolicy(req.user.campusId || null);
    res.status(200).json({
      success: true,
      data: {
        provider: env.LLM_PROVIDER || 'mock',
        role: req.user.role,
        assistantEnabled: policy.assistantEnabled,
        externalPiiAllowed: policy.allowExternalPii,
        tools: getAllowedToolsForRole(req.user.role),
        quickPrompts: getQuickPromptsForRole(req.user.role)
      }
    });
  } catch (err) {
    next(err);
  }
};

// 2. POST /api/v1/ai/assistant/chat — Natural-Language Tool-Calling Assistant
exports.assistantChat = async (req, res, next) => {
  try {
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const requestedTool = req.body.toolName ? String(req.body.toolName).trim() : null;
    const requestedArgs =
      req.body.toolArgs && typeof req.body.toolArgs === 'object' ? req.body.toolArgs : {};

    if (!message && !requestedTool) {
      return next(AppError.badRequest('Please enter a message for the AI Assistant.'));
    }

    const result = await runAssistantChat({
      message: message || `Run ${requestedTool}`,
      requestedTool,
      requestedArgs,
      user: req.user,
      req
    });

    if (result.authorizationDenied) {
      return res.status(403).json({
        success: false,
        code: 'AI_TOOL_FORBIDDEN',
        message: result.reply,
        data: result
      });
    }

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (err) {
    if (err.statusCode === 403) {
      return res.status(403).json({
        success: false,
        code: err.code || 'FORBIDDEN',
        message: err.message
      });
    }
    next(err);
  }
};

// 3. GET /api/v1/ai/summaries/hod-weekly — Auto-Generated Weekly HoD Brief
exports.getWeeklyHodBrief = async (req, res, next) => {
  try {
    const department = req.query.department ? asCleanString(String(req.query.department), 120) : '';
    const brief = await generateWeeklyHodBrief({ user: req.user, department });

    await recordAudit({
      req,
      action: 'AI_HOD_BRIEF_GENERATED',
      targetType: 'System',
      details: `Generated weekly HoD narrative brief for ${brief.department}`
    });

    res.status(200).json({ success: true, data: brief });
  } catch (err) {
    next(err);
  }
};

// 4. POST /api/v1/ai/summaries/counselling-draft — Editable Student Counselling Suggestion Draft
exports.createCounsellingDraft = async (req, res, next) => {
  try {
    const { studentId, usn } = req.body || {};
    if (studentId && !isValidObjectId(String(studentId))) {
      return next(AppError.badRequest('Invalid studentId.'));
    }
    if (!studentId && !usn) {
      return next(AppError.badRequest('Provide studentId or usn to generate a counselling draft.'));
    }

    const draft = await generateCounsellingDraft({
      user: req.user,
      studentId: studentId || null,
      usn: usn || null
    });
    if (!draft) {
      return next(AppError.notFound('Student not found within your authorized scope.'));
    }

    await recordAudit({
      req,
      action: 'AI_COUNSELLING_DRAFT_GENERATED',
      targetType: 'Student',
      targetId: draft.student.studentId,
      details: `Generated editable AI counselling draft for ${draft.student.usn}`
    });

    res.status(200).json({ success: true, data: draft });
  } catch (err) {
    next(err);
  }
};

// 5. GET /api/v1/ai/model-lab/models — Admin Model Lab Overview & Versions
exports.listModelLabVersions = async (req, res, next) => {
  try {
    const campusFilter = buildCampusFilter(req.user.campusId || null);
    const [models, archives, policy] = await Promise.all([
      MlModelVersion.find(campusFilter).sort({ createdAt: -1 }).limit(20).lean(),
      ArchivedRecord.find(campusFilter)
        .select('academicYear department semester studentTranscripts')
        .lean(),
      resolveCampusAiPolicy(req.user.campusId || null)
    ]);

    const archivedSampleCount = archives.reduce(
      (sum, a) => sum + (Array.isArray(a.studentTranscripts) ? a.studentTranscripts.length : 0),
      0
    );

    res.status(200).json({
      success: true,
      data: {
        provider: env.LLM_PROVIDER || 'mock',
        policy,
        archiveCount: archives.length,
        archivedSampleCount,
        activeModel: models.find((m) => m.isActive) || models[0] || null,
        models
      }
    });
  } catch (err) {
    next(err);
  }
};

// 6. POST /api/v1/ai/model-lab/train — Train Logistic Regression on Archived Semesters
exports.trainModelLabLogisticRegression = async (req, res, next) => {
  try {
    const campusId = req.user.campusId || null;
    const campusFilter = buildCampusFilter(campusId);
    const archives = await ArchivedRecord.find(campusFilter).lean();

    const samples = [];
    for (const arch of archives) {
      for (const t of arch.studentTranscripts || []) {
        const pct = Number(t.percentage) || 0;
        const threshold = Number(t.thresholdPercentage) || 75;
        const label =
          typeof t.finalDefaulter === 'boolean'
            ? t.finalDefaulter
              ? 1
              : 0
            : pct < threshold
              ? 1
              : 0;
        samples.push({
          currentPercentage: pct,
          recentWindowPercentage: Number.isFinite(Number(t.recentWindowPercentage))
            ? Number(t.recentWindowPercentage)
            : pct,
          consecutiveAbsences: Number.isFinite(Number(t.consecutiveAbsences))
            ? Number(t.consecutiveAbsences)
            : pct < 60
              ? 4
              : pct < 75
                ? 2
                : 0,
          internalScore: Number.isFinite(Number(t.internalScore))
            ? Number(t.internalScore)
            : Math.max(35, Math.min(96, pct * 0.9 + 5)),
          assessmentDeltaPct: Number.isFinite(Number(t.assessmentDeltaPct))
            ? Number(t.assessmentDeltaPct)
            : 0,
          thresholdPercentage: threshold,
          label
        });
      }
    }

    if (samples.length < 8) {
      return next(
        AppError.badRequest(
          `Need at least 8 archived student samples to train Logistic Regression (found ${samples.length}). Archive a semester first.`
        )
      );
    }

    const learningRate = Math.min(1, Math.max(0.01, Number(req.body.learningRate) || 0.15));
    const epochs = Math.min(1500, Math.max(50, Number(req.body.epochs) || 400));
    const l2Lambda = Math.min(5, Math.max(0, Number(req.body.l2Lambda) || 0.05));
    const activate = req.body.activate !== false;
    const notes = asCleanString(String(req.body.notes || ''), 400);

    const trained = trainLogisticRegression(samples, { learningRate, epochs, l2Lambda });
    const existingCount = await MlModelVersion.countDocuments(campusFilter);
    const version = `lr-v1.${existingCount + 1}`;

    if (activate) {
      await MlModelVersion.updateMany(campusFilter, { $set: { isActive: false } });
    }

    const modelDoc = await MlModelVersion.create({
      campusId,
      version,
      algorithm: 'logistic-regression',
      featureNames: trained.featureNames,
      weights: trained.weights,
      bias: trained.bias,
      scaler: trained.scaler,
      hyperparameters: trained.hyperparameters,
      trainingSampleCount: trained.trainingSampleCount,
      validationSampleCount: trained.validationSampleCount,
      archiveSourceCount: archives.length,
      metrics: trained.metrics,
      ruleBasedComparison: trained.ruleBasedComparison,
      featureImportance: trained.featureImportance,
      isActive: activate,
      trainedBy: req.user._id,
      trainedByName: req.user.name,
      notes:
        notes || `Trained on ${archives.length} archived semester(s) (${samples.length} records)`
    });

    await recordAudit({
      req,
      action: 'ML_MODEL_TRAINED',
      targetType: 'System',
      targetId: modelDoc._id,
      details: `Trained ${version} (AUC=${trained.metrics.auc}, F1=${trained.metrics.f1}, Precision=${trained.metrics.precision}, Recall=${trained.metrics.recall}) vs Rule-Based (AUC=${trained.ruleBasedComparison.auc})`
    });

    res.status(201).json({
      success: true,
      message: `Trained Logistic Regression model ${version} (AUC ${trained.metrics.auc}).`,
      data: modelDoc
    });
  } catch (err) {
    next(err);
  }
};

// 7. POST /api/v1/ai/model-lab/models/:id/activate — Switch Active Model Version
exports.activateModelVersion = async (req, res, next) => {
  try {
    const model = await MlModelVersion.findById(req.params.id);
    if (!model) return next(AppError.notFound('ML model version not found.'));

    const campusFilter = buildCampusFilter(req.user.campusId || null);
    await MlModelVersion.updateMany(campusFilter, { $set: { isActive: false } });
    model.isActive = true;
    await model.save();

    await recordAudit({
      req,
      action: 'ML_MODEL_ACTIVATED',
      targetType: 'System',
      targetId: model._id,
      details: `Activated ML model version ${model.version}`
    });

    res.status(200).json({
      success: true,
      message: `Activated model ${model.version}.`,
      data: model
    });
  } catch (err) {
    next(err);
  }
};

// 8. GET & PUT /api/v1/ai/policy — Campus External-LLM PII Policy
exports.getAiPolicy = async (req, res, next) => {
  try {
    const policy = await resolveCampusAiPolicy(req.user.campusId || null);
    res.status(200).json({
      success: true,
      data: {
        provider: env.LLM_PROVIDER || 'mock',
        ...policy
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.updateAiPolicy = async (req, res, next) => {
  try {
    const campusId = req.user.campusId || null;
    const allowExternalPii = Boolean(req.body.allowExternalPii);
    const assistantEnabled = req.body.assistantEnabled !== false;

    const updated = await AiPolicySettings.findOneAndUpdate(
      { campusId },
      {
        $set: {
          allowExternalPii,
          assistantEnabled,
          updatedBy: req.user._id
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    await recordAudit({
      req,
      action: 'AI_POLICY_UPDATED',
      targetType: 'System',
      targetId: updated._id,
      details: `Updated AI policy: allowExternalPii=${allowExternalPii}, assistantEnabled=${assistantEnabled}`
    });

    res.status(200).json({
      success: true,
      message: 'AI governance policy updated.',
      data: updated
    });
  } catch (err) {
    next(err);
  }
};
