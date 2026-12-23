const env = require('../config/env');
const { logger } = require('../utils/logger');

const KEY_PREFIX = 'smart_attendance:cache:';

let driver = 'memory';
let redisClient = null;
let initialized = false;

// Bounded in-memory Map fallback: key -> { value, expiresAt }
const memoryStore = new Map();

const stats = {
  hits: 0,
  misses: 0,
  sets: 0,
  invalidations: 0
};

function evictExpiredMemory() {
  const now = Date.now();
  for (const [k, entry] of memoryStore.entries()) {
    if (entry.expiresAt <= now) {
      memoryStore.delete(k);
    }
  }
}

async function initCache(options = {}) {
  if (initialized && !options.force) {
    return { driver };
  }

  const redisUrl = options.redisUrl !== undefined ? options.redisUrl : env.REDIS_URL;

  if (redisUrl && options.driver !== 'memory') {
    try {
      const IORedis = require('ioredis');
      const client = new IORedis(redisUrl, {
        connectTimeout: 2500,
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null
      });
      client.on('error', () => {});
      await client.connect();
      await client.ping();
      redisClient = client;
      driver = 'redis';
      initialized = true;
      logger.info({ driver: 'redis' }, 'Cache service initialized with Redis');
      return { driver };
    } catch (err) {
      logger.warn(
        { reason: err.message },
        'Redis unavailable for cache; using in-memory TTL fallback'
      );
    }
  }

  driver = 'memory';
  initialized = true;
  return { driver };
}

async function get(key) {
  if (!env.CACHE_ENABLED) return null;
  const fullKey = `${KEY_PREFIX}${key}`;

  if (driver === 'redis' && redisClient) {
    try {
      const raw = await redisClient.get(fullKey);
      if (raw !== null) {
        stats.hits++;
        return JSON.parse(raw);
      }
      stats.misses++;
      return null;
    } catch (_err) {
      // Fallback transparently to memory
    }
  }

  const entry = memoryStore.get(fullKey);
  if (!entry) {
    stats.misses++;
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    memoryStore.delete(fullKey);
    stats.misses++;
    return null;
  }

  // Refresh LRU order
  memoryStore.delete(fullKey);
  memoryStore.set(fullKey, entry);
  stats.hits++;
  return entry.value;
}

async function set(key, value, ttlSeconds = env.CACHE_DEFAULT_TTL_SEC) {
  if (!env.CACHE_ENABLED) return;
  const ttl = Math.max(1, Number(ttlSeconds) || env.CACHE_DEFAULT_TTL_SEC);
  const fullKey = `${KEY_PREFIX}${key}`;

  if (driver === 'redis' && redisClient) {
    try {
      await redisClient.set(fullKey, JSON.stringify(value), 'EX', ttl);
      stats.sets++;
      return;
    } catch (_err) {
      // Fallback transparently to memory
    }
  }

  if (memoryStore.size >= env.CACHE_MAX_ENTRIES) {
    evictExpiredMemory();
    if (memoryStore.size >= env.CACHE_MAX_ENTRIES) {
      const oldestKey = memoryStore.keys().next().value;
      if (oldestKey) memoryStore.delete(oldestKey);
    }
  }

  memoryStore.set(fullKey, {
    value,
    expiresAt: Date.now() + ttl * 1000
  });
  stats.sets++;
}

async function del(key) {
  const fullKey = `${KEY_PREFIX}${key}`;
  let removed = 0;

  if (driver === 'redis' && redisClient) {
    try {
      removed += await redisClient.del(fullKey);
    } catch (_err) {}
  }
  if (memoryStore.delete(fullKey)) {
    removed++;
  }
  if (removed > 0) stats.invalidations++;
  return removed;
}

async function invalidatePrefix(prefix) {
  const fullPrefix = `${KEY_PREFIX}${prefix}`;
  let removed = 0;

  if (driver === 'redis' && redisClient) {
    try {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redisClient.scan(
          cursor,
          'MATCH',
          `${fullPrefix}*`,
          'COUNT',
          200
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          removed += await redisClient.del(...keys);
        }
      } while (cursor !== '0');
    } catch (_err) {}
  }

  for (const k of Array.from(memoryStore.keys())) {
    if (k.startsWith(fullPrefix)) {
      memoryStore.delete(k);
      removed++;
    }
  }

  stats.invalidations++;
  return removed;
}

async function flushAll() {
  return invalidatePrefix('');
}

/**
 * Invalidate all analytics, insights, and reports caches when attendance or leave data changes.
 */
async function invalidateAttendanceCaches() {
  const counts = await Promise.all([
    invalidatePrefix('analytics:'),
    invalidatePrefix('insights:'),
    invalidatePrefix('reports:')
  ]);
  return counts.reduce((acc, n) => acc + n, 0);
}

function buildSortedQueryString(query = {}) {
  const keys = Object.keys(query).sort();
  return keys.map((k) => `${k}=${String(query[k])}`).join('&');
}

/**
 * Express middleware that caches JSON GET responses with TTL and sets X-Cache header.
 * Automatically namespaces keys by campusId for multi-campus isolation.
 */
function cacheResponse({ prefix, ttlSeconds = env.CACHE_DEFAULT_TTL_SEC } = {}) {
  return async (req, res, next) => {
    if (!env.CACHE_ENABLED || req.method !== 'GET' || req.query.nocache === 'true') {
      res.setHeader('X-Cache', 'BYPASS');
      return next();
    }

    const campusPart = req.user && req.user.campusId ? String(req.user.campusId) : 'all';
    const rolePart = req.user && req.user.role ? req.user.role : 'anon';
    const qs = buildSortedQueryString(req.query);
    const cacheKey = `${prefix}:c=${campusPart}:r=${rolePart}:${req.path}?${qs}`;

    try {
      const cached = await get(cacheKey);
      if (cached !== null) {
        res.setHeader('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }
    } catch (_err) {
      // Proceed uncached on error
    }

    res.setHeader('X-Cache', 'MISS');
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        set(cacheKey, body, ttlSeconds).catch(() => {});
      }
      return originalJson(body);
    };

    return next();
  };
}

function getCacheStats() {
  evictExpiredMemory();
  const total = stats.hits + stats.misses;
  return {
    driver,
    enabled: env.CACHE_ENABLED,
    defaultTtlSec: env.CACHE_DEFAULT_TTL_SEC,
    memoryEntries: memoryStore.size,
    hits: stats.hits,
    misses: stats.misses,
    sets: stats.sets,
    invalidations: stats.invalidations,
    hitRatePercent: total > 0 ? Number(((stats.hits / total) * 100).toFixed(2)) : 0
  };
}

function resetCacheStats() {
  stats.hits = 0;
  stats.misses = 0;
  stats.sets = 0;
  stats.invalidations = 0;
}

async function shutdownCache() {
  memoryStore.clear();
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
  driver = 'memory';
  initialized = false;
}

module.exports = {
  initCache,
  get,
  set,
  del,
  invalidatePrefix,
  flushAll,
  invalidateAttendanceCaches,
  cacheResponse,
  getCacheStats,
  resetCacheStats,
  shutdownCache
};
