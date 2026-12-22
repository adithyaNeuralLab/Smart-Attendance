const pino = require('pino');
const env = require('../config/env');

const SENSITIVE_KEYS = [
  'password',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'refreshTokenHash',
  'resetToken',
  'otp',
  'totp',
  'totpSecret',
  'otpCode',
  'twoFactorCode',
  'challengeToken',
  'secret',
  'backupKey',
  'authorization',
  'Authorization',
  'cookie',
  'Cookie',
  'set-cookie'
];

const buildRedactPaths = () => {
  const paths = new Set([
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'res.headers["set-cookie"]'
  ]);

  for (const key of SENSITIVE_KEYS) {
    const safeKey = key.includes('-') ? `["${key}"]` : key;
    const prefixKey = key.includes('-') ? `["${key}"]` : `.${key}`;
    paths.add(safeKey);
    paths.add(`*${prefixKey}`);
    paths.add(`*.*${prefixKey}`);
    paths.add(`*.*.*${prefixKey}`);
    paths.add(`req.body${prefixKey}`);
    paths.add(`req.query${prefixKey}`);
  }

  return Array.from(paths);
};

const REDACT_PATHS = buildRedactPaths();

const SENSITIVE_QUERY_PARAM =
  /^(token|access_token|refresh_token|otp|totp|password|secret|ticket|authorization|key)$/i;

/**
 * Redacts sensitive query string parameters from URLs before logging.
 */
const sanitizeLogUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.includes('?')) {
    return rawUrl;
  }
  const [pathname, queryStr] = rawUrl.split('?', 2);
  const params = new URLSearchParams(queryStr);
  let mutated = false;
  for (const key of Array.from(params.keys())) {
    if (SENSITIVE_QUERY_PARAM.test(key)) {
      params.set(key, '[REDACTED]');
      mutated = true;
    }
  }
  return mutated ? `${pathname}?${params.toString()}` : rawUrl;
};

const createLogger = (options = {}, destination) => {
  const defaultLevel =
    process.env.LOG_LEVEL || env.LOG_LEVEL || (env.NODE_ENV === 'test' ? 'silent' : 'info');

  const config = {
    level: options.level || defaultLevel,
    base: {
      service: 'smart-attendance-system',
      version: '3.0.0',
      env: env.NODE_ENV
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label })
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]'
    },
    ...options
  };

  return destination ? pino(config, destination) : pino(config);
};

const logger = createLogger();

module.exports = {
  logger,
  createLogger,
  sanitizeLogUrl,
  REDACT_PATHS
};
