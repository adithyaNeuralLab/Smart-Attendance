const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const env = require('../config/env');

/**
 * Helmet security headers with strict CSP (no 'unsafe-inline' for scripts)
 */
const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'", 'https://cdn.jsdelivr.net'],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
});

const CAMERA_ENABLED_PAGES = new Set(['/face-kiosk.html', '/privacy.html', '/student-dashboard.html']);

/**
 * Additional defense-in-depth HTTP headers
 */
const additionalHeaders = (req, res, next) => {
  const cameraPolicy = CAMERA_ENABLED_PAGES.has(req.path) ? 'camera=(self)' : 'camera=()';
  res.setHeader('Permissions-Policy', `${cameraPolicy}, geolocation=(self), microphone=()`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
};

/**
 * Strict CORS configuration allowing configured localhost/app origins
 */
const corsMiddleware = cors({
  origin: (origin, callback) => {
    // Allow requests without Origin header (same-origin navigation, curl, server-to-server)
    if (!origin) return callback(null, true);
    if (env.CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('CORS policy: Origin not allowed'), false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Request-Id',
    'Idempotency-Key',
    'X-Idempotency-Key',
    'X-Device-Salt',
    'X-Device-Platform',
    'X-Device-Fingerprint'
  ],
  exposedHeaders: ['X-Request-Id', 'Deprecation', 'Sunset', 'Link', 'X-Cache', 'X-Idempotent-Replay', 'Idempotency-Key'],
  credentials: true
});

/**
 * Recursively strip MongoDB operator keys ($...) and dotted keys from objects
 * to protect against NoSQL injection payloads.
 */
function sanitizeValue(value) {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.replace(/\0/g, '');
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }

  if (typeof value === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue;
      }
      clean[key] = sanitizeValue(val);
    }
    return clean;
  }

  return value;
}

const sanitizeInputs = (req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeValue(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeValue(req.params);
  }
  next();
};

const shouldSkipRateLimit = () =>
  env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_TEST !== 'true';

/**
 * Brute-force protection on authentication endpoints
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.RATE_LIMIT_MAX_AUTH,
  standardHeaders: true,
  legacyHeaders: false,
  skip: shouldSkipRateLimit,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please wait 15 minutes and try again.'
  }
});

/**
 * General API rate limiter
 */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.RATE_LIMIT_MAX_API,
  standardHeaders: true,
  legacyHeaders: false,
  skip: shouldSkipRateLimit,
  message: {
    success: false,
    message: 'Rate limit exceeded. Please slow down and try again shortly.'
  }
});

module.exports = {
  securityHeaders,
  additionalHeaders,
  corsMiddleware,
  sanitizeInputs,
  sanitizeValue,
  authLimiter,
  apiLimiter
};
