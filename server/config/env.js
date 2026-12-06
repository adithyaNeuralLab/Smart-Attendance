const path = require('path');
const crypto = require('crypto');

// Load .env from executable/app root or server directory
const rootEnvPath = path.resolve(__dirname, '../../.env');
const serverEnvPath = path.resolve(__dirname, '../.env');
require('dotenv').config({ path: rootEnvPath });
require('dotenv').config({ path: serverEnvPath });

const NODE_ENV = process.env.NODE_ENV || 'development';
const PORT = Number(process.env.PORT) || 5050;

// Never use a hardcoded static JWT secret in source code.
// In production without ALLOW_EPHEMERAL_JWT=true, require JWT_SECRET explicitly.
let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (NODE_ENV === 'production' && process.env.ALLOW_EPHEMERAL_JWT !== 'true') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set in production.');
  }
  jwtSecret = crypto.randomBytes(48).toString('hex');
  if (NODE_ENV !== 'test') {
    console.warn('[Security] JWT_SECRET not set in .env; generated ephemeral runtime secret for this session.');
  }
}

const defaultOrigins = [
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`
];

const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : defaultOrigins;

module.exports = {
  NODE_ENV,
  PORT,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_attendance',
  MONGO_DATA_DIR: process.env.MONGO_DATA_DIR || '',
  JWT_SECRET: jwtSecret,
  JWT_EXPIRE: process.env.JWT_EXPIRE || '7d',
  CORS_ORIGINS: corsOrigins,
  RATE_LIMIT_MAX_AUTH: Number(process.env.RATE_LIMIT_MAX_AUTH) || 30,
  RATE_LIMIT_MAX_API: Number(process.env.RATE_LIMIT_MAX_API) || 500
};
