const crypto = require('crypto');
const env = require('../config/env');
const IdempotencyRecord = require('../models/IdempotencyRecord');
const { AppError, ERROR_CODES } = require('../utils/AppError');

const SAFE_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function hashPayload(body) {
  return crypto
    .createHash('sha256')
    .update(stableStringify(body || {}))
    .digest('hex');
}

/**
 * Idempotency-Key middleware for mutating endpoints (attendance marking, offline sync, leave creation).
 * - If no Idempotency-Key header is provided, passes through untouched (backwards compatible).
 * - Replays stored statusCode & JSON payload with `X-Idempotent-Replay: true` when the same
 *   actor retries with the same key and identical payload.
 * - Rejects key reuse with a different payload using HTTP 409 Conflict.
 */
function idempotencyMiddleware(scopeName) {
  return async (req, res, next) => {
    const rawKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'];
    if (!rawKey) {
      return next();
    }

    const key = String(Array.isArray(rawKey) ? rawKey[0] : rawKey).trim();
    if (!SAFE_KEY_PATTERN.test(key)) {
      return next(
        AppError.badRequest(
          'Invalid Idempotency-Key header format. Use 1-128 alphanumeric, dash, underscore, dot, or colon characters.'
        )
      );
    }

    const scope = `${req.method}:${scopeName}`;
    const userId = req.user ? String(req.user._id || req.user.id || 'anon') : 'anon';
    const campusId = req.user && req.user.campusId ? req.user.campusId : null;
    const requestHash = hashPayload(req.body);
    const expiresAt = new Date(Date.now() + env.IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000);

    try {
      const existing = await IdempotencyRecord.findOne({ key, scope, userId });

      if (existing) {
        if (existing.requestHash !== requestHash) {
          return next(
            AppError.conflict('Idempotency-Key was already used with a different request payload.')
          );
        }
        if (existing.status === 'processing') {
          return next(
            AppError.conflict(
              'A request with this Idempotency-Key is currently in progress. Please retry shortly.'
            )
          );
        }

        res.setHeader('X-Idempotent-Replay', 'true');
        res.setHeader('Idempotency-Key', key);
        return res.status(existing.statusCode || 200).json(existing.responseBody);
      }

      let lockDoc;
      try {
        lockDoc = await IdempotencyRecord.create({
          key,
          scope,
          userId,
          campusId,
          requestHash,
          status: 'processing',
          expiresAt
        });
      } catch (dupErr) {
        if (dupErr && dupErr.code === 11000) {
          const raced = await IdempotencyRecord.findOne({ key, scope, userId });
          if (raced && raced.status === 'completed') {
            if (raced.requestHash !== requestHash) {
              return next(
                AppError.conflict(
                  'Idempotency-Key was already used with a different request payload.'
                )
              );
            }
            res.setHeader('X-Idempotent-Replay', 'true');
            res.setHeader('Idempotency-Key', key);
            return res.status(raced.statusCode || 200).json(raced.responseBody);
          }
          return next(
            AppError.conflict(
              'A duplicate request with this Idempotency-Key is currently in progress.'
            )
          );
        }
        throw dupErr;
      }

      res.setHeader('X-Idempotent-Replay', 'false');
      res.setHeader('Idempotency-Key', key);

      const originalJson = res.json.bind(res);
      let persisted = false;

      res.json = (body) => {
        if (!persisted) {
          persisted = true;
          if (res.statusCode >= 200 && res.statusCode < 500) {
            IdempotencyRecord.findByIdAndUpdate(lockDoc._id, {
              $set: {
                status: 'completed',
                statusCode: res.statusCode,
                responseBody: body
              }
            }).catch(() => {});
          } else {
            IdempotencyRecord.findByIdAndDelete(lockDoc._id).catch(() => {});
          }
        }
        return originalJson(body);
      };

      res.on('close', () => {
        if (!persisted) {
          IdempotencyRecord.findByIdAndDelete(lockDoc._id).catch(() => {});
        }
      });

      return next();
    } catch (err) {
      return next(AppError.fromDefinition(ERROR_CODES.INTERNAL_ERROR, err.message));
    }
  };
}

module.exports = {
  idempotencyMiddleware,
  hashPayload,
  stableStringify
};
