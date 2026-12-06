const crypto = require('crypto');
const env = require('../config/env');

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function generateNumericOtp(digits = 6) {
  const max = 10 ** digits;
  const num = crypto.randomInt(0, max);
  return String(num).padStart(digits, '0');
}

// RFC 4648 Base32 decode for TOTP secrets
function base32ToBuffer(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = String(base32).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output = [];
  for (const ch of cleaned) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function generateBase32Secret(bytes = 20) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const buf = crypto.randomBytes(bytes);
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += alphabet[(value << (5 - bits)) & 31];
  }
  return out;
}

function computeTotp(secretBase32, windowOffset = 0, stepSeconds = 30) {
  const key = base32ToBuffer(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / stepSeconds) + windowOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function verifyTotp(secretBase32, code) {
  if (!secretBase32 || !code) return false;
  const clean = String(code).trim();
  for (const offset of [-1, 0, 1]) {
    if (computeTotp(secretBase32, offset) === clean) {
      return true;
    }
  }
  return false;
}

// AES-256-GCM Encrypted Backup Helpers
function deriveBackupKey(secret) {
  return crypto.scryptSync(secret || env.JWT_SECRET, 'smart-attendance-backup-salt-v3', 32);
}

function encryptBackupJson(obj, secret) {
  const key = deriveBackupKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('SAv3'), iv, authTag, encrypted]);
}

function decryptBackupBuffer(buffer, secret) {
  const magic = buffer.subarray(0, 4).toString('utf8');
  if (magic !== 'SAv3') {
    throw new Error('Invalid or unsupported encrypted backup format.');
  }
  const iv = buffer.subarray(4, 16);
  const authTag = buffer.subarray(16, 32);
  const ciphertext = buffer.subarray(32);
  const key = deriveBackupKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

function buildRegisterSignature({ sessionId, subjectId, dateString, presentCount, absentCount, leaveCount, signerId, role }) {
  const canonical = `${sessionId}|${subjectId}|${dateString}|${presentCount}:${absentCount}:${leaveCount}|${signerId}|${role}`;
  return crypto.createHmac('sha256', env.JWT_SECRET).update(canonical).digest('hex');
}

module.exports = {
  sha256Hex,
  generateRandomToken,
  generateNumericOtp,
  generateBase32Secret,
  computeTotp,
  verifyTotp,
  encryptBackupJson,
  decryptBackupBuffer,
  buildRegisterSignature
};
