const path = require('path');
const crypto = require('crypto');

// Load .env from executable/app root or server directory
const rootEnvPath = path.resolve(__dirname, '../../.env');
const serverEnvPath = path.resolve(__dirname, '../.env');
require('dotenv').config({ path: rootEnvPath });
require('dotenv').config({ path: serverEnvPath });

const NODE_ENV = process.env.NODE_ENV || 'development';
const PORT = Number(process.env.PORT) || 5050;
const HOST = process.env.HOST || '127.0.0.1';

// Never use a hardcoded static JWT secret in source code.
// In production without ALLOW_EPHEMERAL_JWT=true, require JWT_SECRET explicitly.
let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (NODE_ENV === 'production' && process.env.ALLOW_EPHEMERAL_JWT !== 'true') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set in production.');
  }
  jwtSecret = crypto.randomBytes(48).toString('hex');
  if (NODE_ENV !== 'test') {
    console.warn(
      '[Security] JWT_SECRET not set in .env; generated ephemeral runtime secret for this session.'
    );
  }
}

const defaultOrigins = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];

const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  : defaultOrigins;

const parseBoolean = (val, defaultValue) => {
  if (val === undefined || val === '') return defaultValue;
  return String(val).toLowerCase() === 'true';
};

module.exports = {
  NODE_ENV,
  PORT,
  HOST,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_attendance',
  MONGO_DATA_DIR: process.env.MONGO_DATA_DIR || '',
  JWT_SECRET: jwtSecret,
  JWT_EXPIRE: process.env.JWT_EXPIRE || '7d',
  CORS_ORIGINS: corsOrigins,
  RATE_LIMIT_MAX_AUTH: Number(process.env.RATE_LIMIT_MAX_AUTH) || 30,
  RATE_LIMIT_MAX_API: Number(process.env.RATE_LIMIT_MAX_API) || 500,
  LOG_LEVEL: process.env.LOG_LEVEL || (NODE_ENV === 'test' ? 'silent' : 'info'),
  HEALTH_MIN_FREE_DISK_MB: Number(process.env.HEALTH_MIN_FREE_DISK_MB) || 50,
  ENABLE_LEGACY_API_ALIAS: parseBoolean(process.env.ENABLE_LEGACY_API_ALIAS, true),
  ENABLE_API_DOCS: parseBoolean(process.env.ENABLE_API_DOCS, true),
  API_DEPRECATION_SUNSET: process.env.API_DEPRECATION_SUNSET || 'Wed, 31 Dec 2027 23:59:59 GMT',

  // Background Jobs, Redis, Cron Scheduler, Caching & Idempotency
  REDIS_URL: process.env.REDIS_URL || '',
  JOB_QUEUE_DRIVER: process.env.JOB_QUEUE_DRIVER || 'auto',
  JOB_DEFAULT_ATTEMPTS: Math.max(1, Number(process.env.JOB_DEFAULT_ATTEMPTS) || 3),
  JOB_BACKOFF_MS: Math.max(10, Number(process.env.JOB_BACKOFF_MS) || 1000),
  ENABLE_CRON_SCHEDULER: parseBoolean(process.env.ENABLE_CRON_SCHEDULER, NODE_ENV !== 'test'),
  CRON_TIMEZONE: process.env.CRON_TIMEZONE || 'UTC',
  CACHE_ENABLED: parseBoolean(process.env.CACHE_ENABLED, true),
  CACHE_DEFAULT_TTL_SEC: Math.max(1, Number(process.env.CACHE_DEFAULT_TTL_SEC) || 60),
  CACHE_MAX_ENTRIES: Math.max(50, Number(process.env.CACHE_MAX_ENTRIES) || 500),
  IDEMPOTENCY_TTL_HOURS: Math.max(1, Number(process.env.IDEMPOTENCY_TTL_HOURS) || 24),

  // Anti-Proxy Attendance & Fraud Detection
  FRAUD_ALERT_THRESHOLD: Math.min(
    95,
    Math.max(10, Number(process.env.FRAUD_ALERT_THRESHOLD) || 40)
  ),
  FRAUD_QR_ROTATION_SECONDS: Math.min(
    30,
    Math.max(15, Number(process.env.FRAUD_QR_ROTATION_SECONDS) || 20)
  ),
  FRAUD_PROXIMITY_CODE_TTL_SECONDS: Math.min(
    180,
    Math.max(15, Number(process.env.FRAUD_PROXIMITY_CODE_TTL_SECONDS) || 60)
  ),
  ENABLE_DEVICE_BINDING: parseBoolean(process.env.ENABLE_DEVICE_BINDING, true),

  // On-Device Face Biometric Matching & Liveness
  BIOMETRIC_KEY: process.env.BIOMETRIC_KEY || '',
  FACE_MATCH_DEFAULT_THRESHOLD: Math.min(
    98,
    Math.max(50, Number(process.env.FACE_MATCH_DEFAULT_THRESHOLD) || 80)
  ),
  FACE_REVIEW_DEFAULT_THRESHOLD: Math.min(
    95,
    Math.max(30, Number(process.env.FACE_REVIEW_DEFAULT_THRESHOLD) || 60)
  ),
  LIVENESS_CHALLENGE_TTL_SEC: Math.min(
    300,
    Math.max(15, Number(process.env.LIVENESS_CHALLENGE_TTL_SEC) || 90)
  ),

  // AI Assistant, Pluggable LLM Provider & Model Lab
  LLM_PROVIDER: String(process.env.LLM_PROVIDER || 'mock')
    .trim()
    .toLowerCase(),
  LLM_API_KEY: process.env.LLM_API_KEY || '',
  LLM_MODEL: process.env.LLM_MODEL || '',
  LLM_ALLOW_EXTERNAL_PII: parseBoolean(process.env.LLM_ALLOW_EXTERNAL_PII, false),
  AI_RATE_LIMIT_MAX: Math.max(5, Number(process.env.AI_RATE_LIMIT_MAX) || 30),

  // Communications Hub, Web Push (VAPID) & i18n
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || '',
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || '',
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || 'mailto:admin@college.edu',
  DEFAULT_LOCALE: String(process.env.DEFAULT_LOCALE || 'en')
    .trim()
    .toLowerCase(),
  MSG_RATE_LIMIT_MAX: Math.max(5, Number(process.env.MSG_RATE_LIMIT_MAX) || 40),

  // WebAuthn / Passkey Authentication
  ENABLE_WEBAUTHN: parseBoolean(process.env.ENABLE_WEBAUTHN, true),
  WEBAUTHN_RP_NAME: process.env.WEBAUTHN_RP_NAME || 'Smart Attendance Ecosystem',
  WEBAUTHN_RP_ID: process.env.WEBAUTHN_RP_ID || 'localhost',
  WEBAUTHN_ORIGIN: process.env.WEBAUTHN_ORIGIN || `http://localhost:${PORT}`
};
