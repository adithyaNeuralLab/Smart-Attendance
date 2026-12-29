const crypto = require('crypto');
const env = require('../config/env');
const { logger } = require('../utils/logger');
const JobRun = require('../models/JobRun');

const QUEUE_NAME = 'smart-attendance-jobs';

const processors = new Map();
const pendingTimers = new Set();
const completionWaiters = new Map();

let activeDriver = 'in-process';
let initialized = false;
let redisClient = null;
let bullQueue = null;
let bullWorker = null;

/**
 * Strip sensitive keys before persisting job payload into MongoDB.
 */
function sanitizeJobPayload(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => sanitizeJobPayload(v));
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(password|token|refreshToken|otp|secret|authorization|cookie)$/i.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = sanitizeJobPayload(v);
      }
    }
    return clean;
  }
  return value;
}

function registerProcessor(jobName, handler) {
  if (typeof handler !== 'function') {
    throw new Error(`Job processor for '${jobName}' must be a function.`);
  }
  processors.set(jobName, handler);
}

function getRegisteredJobs() {
  return Array.from(processors.keys());
}

function notifyWaiters(jobRunId, outcome) {
  const key = String(jobRunId);
  const waiters = completionWaiters.get(key);
  if (!waiters) return;
  completionWaiters.delete(key);
  for (const w of waiters) {
    if (outcome.ok) w.resolve(outcome.jobRun);
    else w.reject(outcome.error);
  }
}

function waitForJobRun(jobRunId, timeoutMs = 15000) {
  const key = String(jobRunId);
  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = (entry) => {
      clearTimeout(timer);
      const list = completionWaiters.get(key);
      if (list) {
        const remaining = list.filter((w) => w !== entry);
        if (remaining.length) completionWaiters.set(key, remaining);
        else completionWaiters.delete(key);
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup(waiterEntry);
      reject(new Error(`Timed out waiting for jobRun ${key}`));
    }, timeoutMs);
    timer.unref?.();

    const waiterEntry = {
      resolve: (val) => {
        if (settled) return;
        settled = true;
        cleanup(waiterEntry);
        resolve(val);
      },
      reject: (err) => {
        if (settled) return;
        settled = true;
        cleanup(waiterEntry);
        reject(err);
      }
    };

    if (!completionWaiters.has(key)) completionWaiters.set(key, []);
    completionWaiters.get(key).push(waiterEntry);

    // Handle race condition where the fast in-process job already finished before waitForJobRun() was called
    JobRun.findById(jobRunId)
      .then((existing) => {
        if (existing && (existing.status === 'completed' || existing.status === 'failed')) {
          waiterEntry.resolve(existing);
        }
      })
      .catch(() => {});
  });
}

async function safeUpdateJobRun(jobRunId, update) {
  try {
    return await JobRun.findByIdAndUpdate(jobRunId, { $set: update }, { returnDocument: 'after' });
  } catch (err) {
    logger.warn({ err, jobRunId }, 'Failed to update JobRun document');
    return null;
  }
}

/**
 * In-process job execution with exponential backoff retry semantics.
 */
async function executeInProcessAttempt({
  jobRunId,
  jobName,
  payload,
  attempt,
  maxAttempts,
  backoffMs
}) {
  const handler = processors.get(jobName);
  const startedAt = new Date();

  if (!handler) {
    const missingErr = new Error(`No processor registered for job '${jobName}'`);
    const updated = await safeUpdateJobRun(jobRunId, {
      status: 'failed',
      attempts: attempt,
      startedAt,
      completedAt: new Date(),
      durationMs: 0,
      error: missingErr.message
    });
    notifyWaiters(jobRunId, { ok: true, jobRun: updated });
    return;
  }

  await safeUpdateJobRun(jobRunId, {
    status: 'running',
    attempts: attempt,
    startedAt
  });

  try {
    const result = await handler(payload, {
      jobRunId,
      jobName,
      attempt,
      maxAttempts,
      driver: 'in-process'
    });

    const completedAt = new Date();
    const durationMs = Math.max(0, completedAt.getTime() - startedAt.getTime());
    const updated = await safeUpdateJobRun(jobRunId, {
      status: 'completed',
      attempts: attempt,
      result: result === undefined ? { ok: true } : result,
      error: '',
      completedAt,
      durationMs
    });

    logger.info(
      { jobName, jobRunId: String(jobRunId), attempt, durationMs, driver: 'in-process' },
      'Background job completed'
    );
    notifyWaiters(jobRunId, { ok: true, jobRun: updated });
  } catch (err) {
    const errMsg = err && err.message ? String(err.message).slice(0, 1000) : 'Unknown job error';

    if (attempt < maxAttempts) {
      const delayMs = backoffMs * Math.pow(2, attempt - 1);
      await safeUpdateJobRun(jobRunId, {
        status: 'retrying',
        attempts: attempt,
        error: errMsg
      });
      logger.warn(
        {
          jobName,
          jobRunId: String(jobRunId),
          attempt,
          maxAttempts,
          retryInMs: delayMs,
          error: errMsg
        },
        'Background job failed; scheduling retry'
      );

      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        executeInProcessAttempt({
          jobRunId,
          jobName,
          payload,
          attempt: attempt + 1,
          maxAttempts,
          backoffMs
        }).catch(() => {});
      }, delayMs);
      timer.unref?.();
      pendingTimers.add(timer);
    } else {
      const completedAt = new Date();
      const durationMs = Math.max(0, completedAt.getTime() - startedAt.getTime());
      const updated = await safeUpdateJobRun(jobRunId, {
        status: 'failed',
        attempts: attempt,
        error: errMsg,
        completedAt,
        durationMs
      });
      logger.error(
        { jobName, jobRunId: String(jobRunId), attempt, maxAttempts, durationMs, error: errMsg },
        'Background job exhausted all retry attempts'
      );
      notifyWaiters(jobRunId, { ok: true, jobRun: updated });
    }
  }
}

/**
 * Initializes the job queue driver. Uses BullMQ + Redis when REDIS_URL is configured
 * and reachable; otherwise falls back cleanly to the in-process driver.
 */
async function initJobQueue(options = {}) {
  if (initialized && !options.force) {
    return { driver: activeDriver, redisConnected: activeDriver === 'bullmq' };
  }

  const desiredDriver = options.driver || env.JOB_QUEUE_DRIVER || 'auto';
  const redisUrl = options.redisUrl !== undefined ? options.redisUrl : env.REDIS_URL;

  if (desiredDriver !== 'in-process' && redisUrl) {
    try {
      const IORedis = require('ioredis');
      const { Queue, Worker } = require('bullmq');

      const probeClient = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
        connectTimeout: 2500,
        lazyConnect: true,
        retryStrategy: () => null
      });
      probeClient.on('error', () => {});

      await probeClient.connect();
      await probeClient.ping();

      redisClient = probeClient;
      bullQueue = new Queue(QUEUE_NAME, { connection: redisClient });
      bullWorker = new Worker(
        QUEUE_NAME,
        async (job) => {
          const { jobRunId, payload } = job.data;
          const handler = processors.get(job.name);
          const attempt = job.attemptsMade + 1;
          const maxAttempts = job.opts.attempts || env.JOB_DEFAULT_ATTEMPTS;
          const startedAt = new Date();

          if (!handler) {
            throw new Error(`No processor registered for job '${job.name}'`);
          }

          await safeUpdateJobRun(jobRunId, {
            status: 'running',
            attempts: attempt,
            startedAt
          });

          try {
            const result = await handler(payload, {
              jobRunId,
              jobName: job.name,
              attempt,
              maxAttempts,
              driver: 'bullmq'
            });
            const completedAt = new Date();
            const updated = await safeUpdateJobRun(jobRunId, {
              status: 'completed',
              attempts: attempt,
              result: result === undefined ? { ok: true } : result,
              error: '',
              completedAt,
              durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime())
            });
            notifyWaiters(jobRunId, { ok: true, jobRun: updated });
            return result;
          } catch (err) {
            const errMsg =
              err && err.message ? String(err.message).slice(0, 1000) : 'Unknown job error';
            const isFinal = attempt >= maxAttempts;
            const completedAt = isFinal ? new Date() : null;
            const updated = await safeUpdateJobRun(jobRunId, {
              status: isFinal ? 'failed' : 'retrying',
              attempts: attempt,
              error: errMsg,
              ...(isFinal
                ? {
                    completedAt,
                    durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime())
                  }
                : {})
            });
            if (isFinal) {
              notifyWaiters(jobRunId, { ok: true, jobRun: updated });
            }
            throw err;
          }
        },
        { connection: redisClient, concurrency: 4 }
      );

      bullWorker.on('error', (err) => {
        logger.warn({ err }, 'BullMQ worker runtime warning');
      });

      activeDriver = 'bullmq';
      initialized = true;
      logger.info(
        { driver: 'bullmq', queue: QUEUE_NAME },
        'Job queue initialized with BullMQ + Redis'
      );
      return { driver: activeDriver, redisConnected: true };
    } catch (err) {
      logger.warn(
        { reason: err.message },
        'Redis unavailable for BullMQ; falling back to in-process job queue driver'
      );
      if (redisClient) {
        try {
          redisClient.disconnect();
        } catch (_e) {}
        redisClient = null;
      }
    }
  }

  activeDriver = 'in-process';
  initialized = true;
  logger.info(
    { driver: 'in-process' },
    'Job queue initialized with in-process fallback driver (no Redis required)'
  );
  return { driver: activeDriver, redisConnected: false };
}

/**
 * Enqueue a background job and persist its JobRun audit/tracking record.
 */
async function enqueue(jobName, payload = {}, options = {}) {
  if (!initialized) {
    await initJobQueue();
  }

  const maxAttempts = Math.max(1, Number(options.maxAttempts) || env.JOB_DEFAULT_ATTEMPTS);
  const backoffMs = Math.max(5, Number(options.backoffMs) || env.JOB_BACKOFF_MS);
  const jobId = options.jobId || `job-${crypto.randomUUID()}`;
  const sanitizedPayload = sanitizeJobPayload(payload);

  const jobRun = await JobRun.create({
    jobId,
    name: jobName,
    driver: activeDriver,
    status: 'queued',
    attempts: 0,
    maxAttempts,
    payload: sanitizedPayload,
    triggeredBy: options.triggeredBy || null,
    triggeredByName: options.triggeredByName || 'System',
    campusId: options.campusId || null,
    parentRunId: options.parentRunId || null
  });

  if (activeDriver === 'bullmq' && bullQueue) {
    await bullQueue.add(
      jobName,
      { jobRunId: String(jobRun._id), payload },
      {
        jobId,
        attempts: maxAttempts,
        backoff: { type: 'exponential', delay: backoffMs },
        removeOnComplete: 500,
        removeOnFail: 500
      }
    );
  } else {
    const timer = setImmediate(() => {
      pendingTimers.delete(timer);
      executeInProcessAttempt({
        jobRunId: jobRun._id,
        jobName,
        payload,
        attempt: 1,
        maxAttempts,
        backoffMs
      }).catch(() => {});
    });
    pendingTimers.add(timer);
  }

  return { jobRun, jobId, driver: activeDriver };
}

/**
 * Enqueue a job and resolve with the final completed/failed JobRun document.
 */
async function enqueueAndWait(jobName, payload = {}, options = {}) {
  const { jobRun } = await enqueue(jobName, payload, options);
  const finished = await waitForJobRun(jobRun._id, options.timeoutMs || 15000);
  return finished || (await JobRun.findById(jobRun._id));
}

/**
 * Manually re-run an existing JobRun by ID.
 */
async function rerunJob(jobRunId, actor = null) {
  const original = await JobRun.findById(jobRunId);
  if (!original) return null;

  return enqueue(original.name, original.payload || {}, {
    maxAttempts: original.maxAttempts,
    triggeredBy: actor ? actor._id || actor.id : null,
    triggeredByName: actor ? actor.name || 'Admin' : 'Admin',
    campusId: original.campusId || (actor ? actor.campusId || null : null),
    parentRunId: original._id
  });
}

function getDriverInfo() {
  return {
    driver: activeDriver,
    initialized,
    redisConnected:
      activeDriver === 'bullmq' && Boolean(redisClient && redisClient.status === 'ready'),
    registeredJobs: getRegisteredJobs()
  };
}

async function shutdownJobQueue() {
  for (const t of pendingTimers) {
    clearTimeout(t);
    clearImmediate(t);
  }
  pendingTimers.clear();
  completionWaiters.clear();

  if (bullWorker) {
    try {
      await bullWorker.close();
    } catch (_e) {}
    bullWorker = null;
  }
  if (bullQueue) {
    try {
      await bullQueue.close();
    } catch (_e) {}
    bullQueue = null;
  }
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch (_e) {
      try {
        redisClient.disconnect();
      } catch (_e2) {}
    }
    redisClient = null;
  }

  activeDriver = 'in-process';
  initialized = false;
}

module.exports = {
  QUEUE_NAME,
  registerProcessor,
  getRegisteredJobs,
  initJobQueue,
  enqueue,
  enqueueAndWait,
  rerunJob,
  waitForJobRun,
  getDriverInfo,
  shutdownJobQueue
};
