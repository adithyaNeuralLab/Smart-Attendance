const crypto = require('crypto');
const pinoHttp = require('pino-http');
const { logger, sanitizeLogUrl } = require('../utils/logger');

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Resolves a safe incoming X-Request-Id or generates a fresh UUIDv4.
 */
const resolveRequestId = (req) => {
  const headerVal = req.headers && req.headers['x-request-id'];
  const candidate = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (SAFE_REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
};

/**
 * Attaches req.id and propagates X-Request-Id on every HTTP response.
 */
const requestIdMiddleware = (req, res, next) => {
  const requestId = resolveRequestId(req);
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

/**
 * Creates a pino-http middleware instance configured with request-id,
 * authenticated user id/role, latency, and secret redaction.
 */
const createHttpLogger = (customLogger = logger) =>
  pinoHttp({
    logger: customLogger,
    genReqId: (req, res) => {
      const id = req.id || resolveRequestId(req);
      req.id = id;
      if (!res.headersSent) {
        res.setHeader('X-Request-Id', id);
      }
      return id;
    },
    customAttributeKeys: {
      reqId: 'requestId',
      responseTime: 'latencyMs'
    },
    customLogLevel: (req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      if (req.url === '/healthz' || req.url === '/readyz') return 'debug';
      return 'info';
    },
    customProps: (req) => ({
      requestId: req.id,
      userId: req.user ? String(req.user._id || req.user.id || '') : null,
      userRole: req.user ? req.user.role || null : null
    }),
    serializers: {
      req: (req) => ({
        method: req.method,
        url: sanitizeLogUrl(req.url),
        remoteAddress: req.remoteAddress,
        userAgent: req.headers ? req.headers['user-agent'] : undefined
      }),
      res: (res) => ({
        statusCode: res.statusCode
      })
    }
  });

const httpLogger = createHttpLogger(logger);

module.exports = {
  resolveRequestId,
  requestIdMiddleware,
  createHttpLogger,
  httpLogger
};
