const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const env = require('../config/env');
const pkg = require('../../package.json');

const PROCESS_STARTED_AT = new Date();

const MONGO_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

/**
 * Checks disk accessibility and available space on the target path.
 */
const checkDiskHealth = async (targetPath) => {
  const resolvedPath = path.resolve(targetPath || process.cwd());
  try {
    await fs.promises.access(resolvedPath, fs.constants.R_OK);
    if (typeof fs.promises.statfs === 'function') {
      const stats = await fs.promises.statfs(resolvedPath);
      const freeBytes = Number(stats.bavail) * Number(stats.bsize);
      const totalBytes = Number(stats.blocks) * Number(stats.bsize);
      const freeMB = Math.round((freeBytes / (1024 * 1024)) * 100) / 100;
      const totalMB = Math.round((totalBytes / (1024 * 1024)) * 100) / 100;
      const minFreeMB = env.HEALTH_MIN_FREE_DISK_MB;
      const isUp = freeMB >= minFreeMB;
      return {
        status: isUp ? 'up' : 'degraded',
        freeMB,
        totalMB,
        minRequiredMB: minFreeMB
      };
    }
    return {
      status: 'up',
      freeMB: null,
      totalMB: null,
      minRequiredMB: env.HEALTH_MIN_FREE_DISK_MB
    };
  } catch (err) {
    return {
      status: 'down',
      error: err.message
    };
  }
};

/**
 * Checks MongoDB connection state and verifies live ping responsiveness.
 */
const checkMongoHealth = async () => {
  const readyState = mongoose.connection.readyState;
  const stateLabel = MONGO_STATES[readyState] || 'unknown';

  if (readyState !== 1 || !mongoose.connection.db) {
    return {
      status: 'down',
      readyState,
      state: stateLabel
    };
  }

  try {
    const started = Date.now();
    await mongoose.connection.db.admin().ping();
    return {
      status: 'up',
      readyState,
      state: stateLabel,
      latencyMs: Date.now() - started
    };
  } catch (err) {
    return {
      status: 'down',
      readyState,
      state: stateLabel,
      error: err.message
    };
  }
};

/**
 * GET /healthz - Lightweight liveness probe
 */
const getLiveness = (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: pkg.name,
    version: pkg.version,
    uptimeSeconds: Math.round(process.uptime() * 100) / 100,
    timestamp: new Date().toISOString()
  });
};

/**
 * GET /readyz - Readiness probe (MongoDB + Disk check)
 */
const getReadiness = async (req, res) => {
  const [mongo, disk] = await Promise.all([
    checkMongoHealth(),
    checkDiskHealth(env.MONGO_DATA_DIR || process.cwd())
  ]);

  const isReady = mongo.status === 'up' && disk.status === 'up';
  res.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'not_ready',
    service: pkg.name,
    version: pkg.version,
    checks: {
      mongo,
      disk
    },
    timestamp: new Date().toISOString()
  });
};

/**
 * GET /api/v1/health & /api/health - Backwards-compatible health payload
 */
const getApiHealth = (req, res) => {
  res.status(200).json({
    status: 'online',
    appName: 'Smart Attendance Monitoring and Analytics System',
    version: pkg.version,
    timestamp: new Date().toISOString()
  });
};

/**
 * GET /api/v1/system/info - Admin-only system & database runtime diagnostics
 */
const getSystemInfo = async (req, res) => {
  const mongo = await checkMongoHealth();
  const mem = process.memoryUsage();
  const toMB = (bytes) => Math.round((bytes / (1024 * 1024)) * 100) / 100;

  res.status(200).json({
    success: true,
    data: {
      service: pkg.name,
      version: pkg.version,
      apiVersion: 'v1',
      nodeVersion: process.version,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime() * 100) / 100,
      startedAt: PROCESS_STARTED_AT.toISOString(),
      memory: {
        rssMB: toMB(mem.rss),
        heapUsedMB: toMB(mem.heapUsed),
        heapTotalMB: toMB(mem.heapTotal)
      },
      database: {
        status: mongo.status,
        state: mongo.state,
        readyState: mongo.readyState,
        latencyMs: mongo.latencyMs ?? null,
        name: mongoose.connection.name || null
      },
      campusScope: req.user && req.user.campusId ? String(req.user.campusId) : null,
      requestId: req.id || null,
      timestamp: new Date().toISOString()
    }
  });
};

/**
 * POST /api/v1/system/batch - Low-bandwidth read-only request batching (up to 10 GET calls)
 * Preserves caller Authorization, RBAC, and campus scope by looping back to this server instance.
 */
const executeBatchRequests = async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.requests) ? req.body.requests : [];
    if (items.length === 0 || items.length > 10) {
      return res.status(400).json({
        success: false,
        message: 'Provide between 1 and 10 read-only GET requests to batch.'
      });
    }

    const baseOrigin = `${req.protocol}://${req.get('host')}`;
    const authHeader = req.headers.authorization || '';

    const results = await Promise.all(
      items.map(async (item, idx) => {
        const id = String(item?.id || idx);
        const rawPath = String(item?.path || '').trim();
        // Allow only relative /api/v1/... paths (prevent SSRF & recursion)
        if (
          !rawPath.startsWith('/api/v1/') ||
          rawPath.includes('..') ||
          rawPath.startsWith('/api/v1/system/batch') ||
          /^https?:/i.test(rawPath)
        ) {
          return { id, status: 400, body: { success: false, message: 'Invalid batch path.' } };
        }
        try {
          const resp = await fetch(`${baseOrigin}${rawPath}`, {
            method: 'GET',
            headers: {
              ...(authHeader ? { Authorization: authHeader } : {}),
              Accept: 'application/json'
            }
          });
          const ct = resp.headers.get('content-type') || '';
          const body = ct.includes('application/json') ? await resp.json() : await resp.text();
          return { id, status: resp.status, body };
        } catch (err) {
          return { id, status: 502, body: { success: false, message: err.message } };
        }
      })
    );

    res.status(200).json({ success: true, count: results.length, results });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getLiveness,
  getReadiness,
  getApiHealth,
  getSystemInfo,
  executeBatchRequests,
  checkDiskHealth,
  checkMongoHealth
};
