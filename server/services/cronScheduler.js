const cron = require('node-cron');
const env = require('../config/env');
const { logger } = require('../utils/logger');
const CronSchedule = require('../models/CronSchedule');
const jobQueue = require('./jobQueue');
const { JOB_NAMES } = require('./jobProcessors');

const DEFAULT_SCHEDULES = [
  {
    key: 'nightly_risk_recalculation',
    name: 'Nightly AI Risk-Score Recomputation',
    description:
      'Recomputes end-of-term attendance trajectories and defaulter risk tiers every night.',
    jobName: JOB_NAMES.AI_RISK_RECALCULATE,
    cronExpression: '0 2 * * *',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: {}
  },
  {
    key: 'daily_parent_absence_digest',
    name: '7:00 AM Daily Parent Absence Digest',
    description: 'Sends daily morning absence summary alerts to guardians of absent wards.',
    jobName: JOB_NAMES.DIGEST_GENERATE,
    cronExpression: '0 7 * * *',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: { period: 'daily', audience: 'parents' }
  },
  {
    key: 'weekly_hod_digest',
    name: 'Friday Weekly HoD Summary Digest',
    description:
      'Dispatches weekly attendance compliance and pending leave rollups to HoDs every Friday.',
    jobName: JOB_NAMES.DIGEST_GENERATE,
    cronExpression: '0 16 * * 5',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: { period: 'weekly', audience: 'hods' }
  },
  {
    key: 'nightly_backup_and_cleanup',
    name: 'Nightly Encrypted Backup & Retention Cleanup',
    description: 'Creates an AES-256-GCM database snapshot and purges expired backup artifacts.',
    jobName: JOB_NAMES.BACKUP_CREATE,
    cronExpression: '30 2 * * *',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: { retentionDays: 30, runRetentionCleanup: true }
  },
  {
    key: 'weekly_badges_and_goals',
    name: 'Weekly Student Badges & Goal Reminders',
    description:
      'Evaluates attendance badges (Perfect Week, Comeback Kid, 90% Club, Early Bird, Zero Proxy) and sends off-track goal reminders.',
    jobName: JOB_NAMES.BADGES_AWARD,
    cronExpression: '0 18 * * 5',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: { sendReminders: true }
  },
  {
    key: 'daily_scheduled_reports',
    name: 'Daily Scheduled PDF/XLSX Report Subscriptions',
    description:
      'Generates branded PDF/XLSX attachments for active saved ReportTemplate subscriptions and emails recipients.',
    jobName: JOB_NAMES.SCHEDULED_REPORT_DISPATCH,
    cronExpression: '0 8 * * *',
    timezone: env.CRON_TIMEZONE,
    enabled: true,
    payload: {}
  }
];

const activeTasks = new Map();

function isValidCronExpression(expr) {
  return typeof expr === 'string' && cron.validate(expr.trim());
}

async function ensureDefaultSchedules() {
  for (const def of DEFAULT_SCHEDULES) {
    await CronSchedule.findOneAndUpdate({ key: def.key }, { $setOnInsert: def }, { upsert: true });
  }
}

function stopTask(key) {
  const existing = activeTasks.get(key);
  if (existing) {
    try {
      existing.stop();
    } catch (_e) {}
    activeTasks.delete(key);
  }
}

async function executeScheduledJob(scheduleDoc, actor = null) {
  const now = new Date();
  try {
    const enqueued = await jobQueue.enqueue(scheduleDoc.jobName, scheduleDoc.payload || {}, {
      triggeredBy: actor ? actor._id || actor.id : null,
      triggeredByName: actor ? actor.name || 'Admin' : `Cron (${scheduleDoc.key})`,
      campusId: scheduleDoc.campusId || (actor ? actor.campusId || null : null)
    });

    await CronSchedule.findByIdAndUpdate(scheduleDoc._id, {
      $set: { lastRunAt: now, lastStatus: 'queued' }
    });

    return enqueued;
  } catch (err) {
    await CronSchedule.findByIdAndUpdate(scheduleDoc._id, {
      $set: { lastRunAt: now, lastStatus: `error: ${err.message}` }
    }).catch(() => {});
    throw err;
  }
}

function scheduleTaskInMemory(scheduleDoc) {
  stopTask(scheduleDoc.key);

  if (!scheduleDoc.enabled || !env.ENABLE_CRON_SCHEDULER) {
    return false;
  }
  if (!isValidCronExpression(scheduleDoc.cronExpression)) {
    logger.warn(
      { key: scheduleDoc.key, expr: scheduleDoc.cronExpression },
      'Skipping invalid cron expression'
    );
    return false;
  }

  const task = cron.schedule(
    scheduleDoc.cronExpression,
    () => {
      executeScheduledJob(scheduleDoc).catch((err) => {
        logger.error(
          { key: scheduleDoc.key, err: err.message },
          'Scheduled cron job failed to enqueue'
        );
      });
    },
    {
      timezone: scheduleDoc.timezone || env.CRON_TIMEZONE
    }
  );

  activeTasks.set(scheduleDoc.key, task);
  return true;
}

async function startScheduler() {
  await ensureDefaultSchedules();

  if (!env.ENABLE_CRON_SCHEDULER) {
    logger.info('Cron scheduler disabled by configuration (ENABLE_CRON_SCHEDULER=false)');
    return { activeCount: 0, enabled: false };
  }

  const schedules = await CronSchedule.find({ enabled: true });
  let count = 0;
  for (const s of schedules) {
    if (scheduleTaskInMemory(s)) count++;
  }

  logger.info({ activeCount: count }, 'Cron scheduler started');
  return { activeCount: count, enabled: true };
}

function reloadSchedule(scheduleDoc) {
  return scheduleTaskInMemory(scheduleDoc);
}

async function triggerScheduleNow(key, actor = null) {
  const scheduleDoc = await CronSchedule.findOne({ key });
  if (!scheduleDoc) return null;
  return executeScheduledJob(scheduleDoc, actor);
}

function stopScheduler() {
  for (const key of Array.from(activeTasks.keys())) {
    stopTask(key);
  }
}

function getSchedulerStatus() {
  return {
    enabled: env.ENABLE_CRON_SCHEDULER,
    activeKeys: Array.from(activeTasks.keys()),
    activeCount: activeTasks.size
  };
}

module.exports = {
  DEFAULT_SCHEDULES,
  isValidCronExpression,
  ensureDefaultSchedules,
  startScheduler,
  reloadSchedule,
  triggerScheduleNow,
  stopScheduler,
  getSchedulerStatus
};
