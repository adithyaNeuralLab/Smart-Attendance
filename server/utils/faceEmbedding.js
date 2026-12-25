const crypto = require('crypto');
const env = require('../config/env');

const EMBEDDING_DIM = 128;
const MIN_ENROLL_FRAMES = 3;
const MAX_ENROLL_FRAMES = 5;
const FORBIDDEN_IMAGE_KEY_PATTERN =
  /(image|photo|picture|frameData|rawFrame|base64|snapshot|jpeg|jpg|png|webp|pixel)/i;
const DATA_IMAGE_URI_PATTERN = /data:image\/[a-z0-9.+-]+;base64,/i;

/**
 * Recursively scans request payloads and rejects any raw image data.
 * Guarantees raw face images never touch server persistence or logs.
 */
function containsRawImagePayload(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    return DATA_IMAGE_URI_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsRawImagePayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_IMAGE_KEY_PATTERN.test(k) && v !== undefined && v !== null && v !== '') {
        return true;
      }
      if (containsRawImagePayload(v, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Validates and L2-normalizes a 128-D numeric face embedding vector.
 */
function normalizeEmbedding(vector, expectedDim = EMBEDDING_DIM) {
  if (!Array.isArray(vector) || vector.length !== expectedDim) {
    return null;
  }
  const nums = new Array(expectedDim);
  let sumSq = 0;
  for (let i = 0; i < expectedDim; i++) {
    const n = Number(vector[i]);
    if (!Number.isFinite(n)) return null;
    nums[i] = n;
    sumSq += n * n;
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-8) return null;
  for (let i = 0; i < expectedDim; i++) {
    nums[i] = Number((nums[i] / norm).toFixed(6));
  }
  return nums;
}

/**
 * Cosine similarity between two normalized vectors in [-1, 1].
 */
function computeCosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) {
    return -1;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-8) return -1;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Euclidean distance between two vectors.
 */
function computeEuclideanDistance(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < vecA.length; i++) {
    const diff = vecA[i] - vecB[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Maps cosine similarity to a 0-100 matching confidence score.
 */
function similarityToConfidence(cosineSim) {
  if (!Number.isFinite(cosineSim) || cosineSim <= 0) return 0;
  return Math.round(Math.max(0, Math.min(100, cosineSim * 100)));
}

/**
 * Averages 3-5 enrollment frame embeddings into a single L2-normalized centroid
 * and computes frame consistency score to catch bad lighting / mismatched frames.
 */
function averageEnrollmentFrames(rawFrames) {
  if (
    !Array.isArray(rawFrames) ||
    rawFrames.length < MIN_ENROLL_FRAMES ||
    rawFrames.length > MAX_ENROLL_FRAMES
  ) {
    return {
      ok: false,
      reason: `Provide between ${MIN_ENROLL_FRAMES} and ${MAX_ENROLL_FRAMES} on-device face embeddings.`
    };
  }

  const normalized = [];
  for (const frame of rawFrames) {
    const norm = normalizeEmbedding(frame);
    if (!norm) {
      return {
        ok: false,
        reason: `Each face embedding must be a valid non-zero ${EMBEDDING_DIM}-dimensional numeric array.`
      };
    }
    normalized.push(norm);
  }

  const centroid = new Array(EMBEDDING_DIM).fill(0);
  for (const vec of normalized) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      centroid[i] += vec[i];
    }
  }
  const normCentroid = normalizeEmbedding(centroid);
  if (!normCentroid) {
    return { ok: false, reason: 'Failed to compute normalized enrollment centroid.' };
  }

  let simSum = 0;
  for (const vec of normalized) {
    simSum += computeCosineSimilarity(vec, normCentroid);
  }
  const frameConsistency = Number((simSum / normalized.length).toFixed(4));
  if (frameConsistency < 0.7) {
    return {
      ok: false,
      reason:
        'Captured frames are inconsistent (poor lighting or multiple faces). Please retry in even lighting.'
    };
  }

  return {
    ok: true,
    centroid: normCentroid,
    frameCount: normalized.length,
    frameConsistency
  };
}

function deriveStudentEmbeddingKey(studentId, saltHex) {
  const masterSecret = env.BIOMETRIC_KEY || env.JWT_SECRET;
  return crypto.scryptSync(masterSecret, `face-emb-v1:${String(studentId)}:${saltHex}`, 32);
}

/**
 * Encrypts a 128-D face embedding with AES-256-GCM using a unique per-student random salt.
 */
function encryptFaceEmbedding(studentId, embeddingVector) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iv = crypto.randomBytes(12);
  const key = deriveStudentEmbeddingKey(studentId, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(embeddingVector), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    salt
  };
}

/**
 * Decrypts a stored per-student AES-256-GCM face embedding strictly in memory.
 */
function decryptFaceEmbedding(studentId, encryptedDoc) {
  if (
    !encryptedDoc ||
    !encryptedDoc.ciphertext ||
    !encryptedDoc.iv ||
    !encryptedDoc.authTag ||
    !encryptedDoc.salt
  ) {
    throw new Error('Encrypted embedding record is incomplete.');
  }
  const key = deriveStudentEmbeddingKey(studentId, encryptedDoc.salt);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(encryptedDoc.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(encryptedDoc.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedDoc.ciphertext, 'base64')),
    decipher.final()
  ]);
  return JSON.parse(decrypted.toString('utf8'));
}

module.exports = {
  EMBEDDING_DIM,
  MIN_ENROLL_FRAMES,
  MAX_ENROLL_FRAMES,
  containsRawImagePayload,
  normalizeEmbedding,
  computeCosineSimilarity,
  computeEuclideanDistance,
  similarityToConfidence,
  averageEnrollmentFrames,
  encryptFaceEmbedding,
  decryptFaceEmbedding
};
