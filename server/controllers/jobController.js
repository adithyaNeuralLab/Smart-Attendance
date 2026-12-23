const JobRun = require('../models/JobRun');
const CronSchedule = require('../models/CronSchedule');
const jobQueue = require('../services/jobQueue');
const { JOB_NAMES } = require('../services/jobProcessors');
const cronScheduler = require('../services/cronScheduler');
const cacheService = require('../services/cacheService');
const { asCleanString } = require('../middleware/validate');
const { recordAudit } = require('../utils/auditLogger');
const { AppError } = require('../utils/AppError');

const ALLOWED_TRIGGER_JOBS = new Set(Object.values(JOB_NAMES));

function buildCampusScope(user) {
  if (user && user.campusId) {
    return { $or: [{ campusId: user.campusId }, { campusId: null }] };
  }
  return {};
}

// GET /api/v1/jobs
exports.getJobRuns = async (req, res, next) => {
  try {
    const { status, name, limit = 50 } = req.query;
    const filter = { ...buildCampusScope(req.user) };

    if (
      status &&
      ['queued', 'running', 'retrying', 'completed', 'failed'].includes(String(status))
    ) {
      filter.status = String(status);
    }
    if (name && typeof name === 'string') {
      filter.name = asCleanString(name, 80);
    }

    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));

    const [runs, statusBuckets] = await Promise.all([
      JobRun.find(filter).sort({ createdAt: -1 }).limit(safeLimit).lean(),
      JobRun.aggregate([
        { $match: buildCampusScope(req.user) },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ])
    ]);

    const summary = {
      total: 0,
      queued: 0,
      running: 0,
      retrying: 0,
      completed: 0,
      failed: 0
    };
    for (const b of statusBuckets) {
      if (summary[b._id] !== undefined) summary[b._id] = b.count;
      summary.total += b.count;
    }

    res.status(200).json({
      success: true,
      driver: jobQueue.getDriverInfo(),
      scheduler: cronScheduler.getSchedulerStatus(),
      cache: cacheService.getCacheStats(),
      summary,
      count: runs.length,
      data: runs
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/jobs/:id
exports.getJobRunById = async (req, res, next) => {
  try {
    const run = await JobRun.findById(req.params.id).lean();
    if (!run) {
      return next(AppError.notFound('Job run record not found.'));
    }
    if (req.user.campusId && run.campusId && String(run.campusId) !== String(req.user.campusId)) {
      return next(AppError.forbidden('Access denied for job run outside your campus scope.'));
    }
    res.status(200).json({ success: true, data: run });
  } catch (err) {
    next(err);
  }
};

// POST /api/v1/jobs/trigger
exports.triggerJob = async (req, res, next) => {
  try {
    const name = asCleanString(req.body.name, 80);
    const payload =
      req.body.payload && typeof req.body.payload === 'object' ? { ...req.body.payload } : {};

    if (!ALLOWED_TRIGGER_JOBS.has(name)) {
      return next(
        AppError.badRequest(
          `Unsupported job name '${name}'. Allowed: ${Array.from(ALLOWED_TRIGGER_JOBS).join(', ')}`
        )
      );
    }

    if (req.user.campusId && !payload.campusId) {
      payload.campusId = req.user.campusId;
    }

    const { jobRun, driver } = await jobQueue.enqueue(name, payload, {
      triggeredBy: req.user._id,
      triggeredByName: req.user.name,
      campusId: req.user.campusId || null
    });

    await recordAudit({
      req,
      action: 'BACKGROUND_JOB_TRIGGERED',
      targetType: 'JobRun',
      targetId: jobRun._id,
      details: `Admin manually enqueued job '${name}' via ${driver}`
    });

    res.status(202).json({
      success: true,
      message: `Job '${name}' enqueued (${driver}).`,
      data: jobRun
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/v1/jobs/:id/rerun
exports.rerunJob = async (req, res, next) => {
  try {
    const existing = await JobRun.findById(req.params.id);
    if (!existing) {
      return next(AppError.notFound('Job run record not found.'));
    }
    if (
      req.user.campusId &&
      existing.campusId &&
      String(existing.campusId) !== String(req.user.campusId)
    ) {
      return next(AppError.forbidden('Access denied for job run outside your campus scope.'));
    }

    const enqueued = await jobQueue.rerunJob(existing._id, req.user);

    await recordAudit({
      req,
      action: 'BACKGROUND_JOB_RERUN',
      targetType: 'JobRun',
      targetId: enqueued.jobRun._id,
      details: `Re-ran job '${existing.name}' (original run ${existing._id})`
    });

    res.status(202).json({
      success: true,
      message: `Job '${existing.name}' queued for re-run.`,
      data: enqueued.jobRun
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/jobs/schedules
exports.getSchedules = async (req, res, next) => {
  try {
    await cronScheduler.ensureDefaultSchedules();
    const schedules = await CronSchedule.find(buildCampusScope(req.user)).sort({ key: 1 }).lean();
    res.status(200).json({
      success: true,
      scheduler: cronScheduler.getSchedulerStatus(),
      data: schedules
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/v1/jobs/schedules/:key
exports.updateSchedule = async (req, res, next) => {
  try {
    const key = asCleanString(req.params.key, 80);
    const schedule = await CronSchedule.findOne({ key });
    if (!schedule) {
      return next(AppError.notFound(`Cron schedule '${key}' not found.`));
    }

    if (req.body.cronExpression !== undefined) {
      const expr = asCleanString(req.body.cronExpression, 80);
      if (!cronScheduler.isValidCronExpression(expr)) {
        return next(AppError.badRequest(`Invalid cron expression: '${expr}'.`));
      }
      schedule.cronExpression = expr;
    }

    if (req.body.enabled !== undefined) {
      schedule.enabled = Boolean(req.body.enabled);
    }

    if (req.body.timezone !== undefined) {
      schedule.timezone = asCleanString(req.body.timezone, 60) || 'UTC';
    }

    if (req.body.payload && typeof req.body.payload === 'object') {
      schedule.payload = req.body.payload;
    }

    schedule.updatedBy = req.user._id;
    await schedule.save();

    cronScheduler.reloadSchedule(schedule);

    await recordAudit({
      req,
      action: 'CRON_SCHEDULE_UPDATED',
      targetType: 'CronSchedule',
      targetId: schedule._id,
      details: `Updated schedule ${schedule.key} -> '${schedule.cronExpression}' (enabled=${schedule.enabled})`
    });

    res.status(200).json({
      success: true,
      message: `Cron schedule '${schedule.name}' updated.`,
      data: schedule
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/v1/jobs/schedules/:key/run
exports.runScheduleNow = async (req, res, next) => {
  try {
    const key = asCleanString(req.params.key, 80);
    await cronScheduler.ensureDefaultSchedules();
    const enqueued = await cronScheduler.triggerScheduleNow(key, req.user);
    if (!enqueued) {
      return next(AppError.notFound(`Cron schedule '${key}' not found.`));
    }

    await recordAudit({
      req,
      action: 'CRON_SCHEDULE_MANUAL_RUN',
      targetType: 'JobRun',
      targetId: enqueued.jobRun._id,
      details: `Manually triggered cron schedule '${key}'`
    });

    res.status(202).json({
      success: true,
      message: `Schedule '${key}' triggered immediately.`,
      data: enqueued.jobRun
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/v1/jobs/cache/stats
exports.getCacheStats = async (req, res) => {
  res.status(200).json({
    success: true,
    data: cacheService.getCacheStats()
  });
};

// POST /api/v1/jobs/cache/flush
exports.flushCache = async (req, res, next) => {
  try {
    const removed = await cacheService.flushAll();
    await recordAudit({
      req,
      action: 'ANALYTICS_CACHE_FLUSHED',
      targetType: 'System',
      details: `Flushed ${removed} cached analytics entries`
    });
    res.status(200).json({
      success: true,
      message: `Cleared ${removed} cached entries.`,
      removed
    });
  } catch (err) {
    next(err);
  }
};
