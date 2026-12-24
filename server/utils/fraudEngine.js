const crypto = require('crypto');
const env = require('../config/env');
const { haversineMeters } = require('./geoUtils');

const DEFAULT_FRAUD_POLICY = Object.freeze({
  alertThreshold: 40,
  highSeverityThreshold: 70,
  maxFacultyDistanceMeters: 100,
  ipClusterWindowSeconds: 5,
  maxTravelSpeedKmh: 120,
  defaultRotationIntervalSeconds: 20,
  requireProximityChallengeByDefault: false,
  enforceDeviceBinding: true
});

/**
 * Non-invasive device fingerprint hash: SHA-256(userAgent | platform | stableClientSalt).
 * Never collects invasive browser biometrics/canvas/audio data.
 */
function computeDeviceFingerprintHash({ userAgent = '', platform = '', clientSalt = '' } = {}) {
  const ua = String(userAgent || '')
    .trim()
    .slice(0, 300);
  const plat = String(platform || '')
    .trim()
    .slice(0, 80)
    .toLowerCase();
  const salt = String(clientSalt || '')
    .trim()
    .slice(0, 128);
  if (!salt) return '';
  return crypto.createHash('sha256').update(`${ua}|${plat}|${salt}`).digest('hex');
}

/**
 * Compute HMAC-SHA256 signature for rotating QR payload:
 * canonical = `${tokenId}:${nonce}:${expiresAtMs}`
 */
function signRotatingQrPayload({ tokenId, nonce, expiresAtMs, secret }) {
  const key = secret || env.JWT_SECRET;
  const canonical = `${tokenId}:${nonce}:${expiresAtMs}`;
  return crypto.createHmac('sha256', key).update(canonical).digest('hex');
}

/**
 * Timing-safe verification of a rotating QR payload signature & expiry.
 */
function verifyRotatingQrPayload({ tokenId, nonce, expiresAtMs, sig, secret, nowMs = Date.now() }) {
  if (!tokenId || !nonce || !expiresAtMs || !sig) {
    return { valid: false, reason: 'Incomplete rotating QR payload.' };
  }
  const expNum = Number(expiresAtMs);
  if (Number.isNaN(expNum) || expNum <= nowMs) {
    return {
      valid: false,
      expired: true,
      reason: 'Rotating QR code expired. Scan the live projected code.'
    };
  }

  const expected = signRotatingQrPayload({ tokenId, nonce, expiresAtMs: expNum, secret });
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, tampered: true, reason: 'Invalid rotating QR signature.' };
  }

  return { valid: true };
}

/**
 * Signal 1: Same device marking attendance for multiple distinct students in one session.
 */
function detectSharedDeviceSignal({ deviceFingerprintHash, studentId, sessionScans = [] }) {
  if (!deviceFingerprintHash) return null;

  const studentSet = new Set([String(studentId)]);
  for (const s of sessionScans) {
    if (s.deviceFingerprintHash && s.deviceFingerprintHash === deviceFingerprintHash) {
      studentSet.add(String(s.studentId));
    }
  }

  const count = studentSet.size;
  if (count < 2) return null;

  const weight = count >= 3 ? 75 : 45;
  return {
    code: 'SHARED_DEVICE_MULTI_STUDENT',
    label: 'Same device used for multiple students',
    weight,
    details: `${count} distinct student(s) marked attendance from the same device fingerprint in this session.`,
    evidence: {
      deviceHashPrefix: deviceFingerprintHash.slice(0, 12),
      distinctStudentCount: count,
      studentIds: Array.from(studentSet)
    }
  };
}

/**
 * Signal 2: Same IP address + near-identical timestamp clusters.
 */
function detectIpTimestampClusterSignal({
  ipAddress,
  studentId,
  scannedAt,
  sessionScans = [],
  windowSeconds = DEFAULT_FRAUD_POLICY.ipClusterWindowSeconds
}) {
  if (!ipAddress) return null;
  const nowMs = new Date(scannedAt || Date.now()).getTime();
  const windowMs = Math.max(1, Number(windowSeconds) || 5) * 1000;

  const clusterStudents = new Set([String(studentId)]);
  for (const s of sessionScans) {
    if (!s.ipAddress || s.ipAddress !== ipAddress) continue;
    const tMs = new Date(s.scannedAt).getTime();
    if (!Number.isNaN(tMs) && Math.abs(nowMs - tMs) <= windowMs) {
      clusterStudents.add(String(s.studentId));
    }
  }

  const count = clusterStudents.size;
  if (count < 2) return null;

  const weight = count >= 3 ? 40 : 25;
  return {
    code: 'IP_TIMESTAMP_CLUSTER',
    label: 'Same IP with near-identical scan timestamps',
    weight,
    details: `${count} students scanned from IP ${ipAddress} within a ${windowSeconds}s window.`,
    evidence: {
      ipAddress,
      windowSeconds,
      distinctStudentCount: count,
      studentIds: Array.from(clusterStudents)
    }
  };
}

/**
 * Signal 3: Impossible travel velocity between a student's previous scan and current scan.
 */
function detectImpossibleTravelSignal({
  previousScan,
  currentScan,
  maxTravelSpeedKmh = DEFAULT_FRAUD_POLICY.maxTravelSpeedKmh
}) {
  if (
    !previousScan ||
    !currentScan ||
    previousScan.lat === null ||
    previousScan.lat === undefined ||
    previousScan.lng === null ||
    previousScan.lng === undefined ||
    currentScan.lat === null ||
    currentScan.lat === undefined ||
    currentScan.lng === null ||
    currentScan.lng === undefined ||
    !previousScan.scannedAt
  ) {
    return null;
  }

  const prevMs = new Date(previousScan.scannedAt).getTime();
  const currMs = new Date(currentScan.scannedAt || Date.now()).getTime();
  const elapsedSeconds = Math.abs(currMs - prevMs) / 1000;
  if (elapsedSeconds <= 0) return null;

  const distanceMeters = haversineMeters(
    previousScan.lat,
    previousScan.lng,
    currentScan.lat,
    currentScan.lng
  );
  if (distanceMeters === null || distanceMeters < 500) return null;

  const speedKmh = distanceMeters / 1000 / (elapsedSeconds / 3600);
  const limit = Math.max(20, Number(maxTravelSpeedKmh) || 120);
  if (speedKmh <= limit) return null;

  const weight = speedKmh > limit * 3 ? 65 : 45;
  return {
    code: 'IMPOSSIBLE_TRAVEL',
    label: 'Impossible travel speed between scans',
    weight,
    details: `Moved ${distanceMeters}m in ${Math.round(elapsedSeconds)}s (~${Math.round(speedKmh)} km/h > ${limit} km/h limit).`,
    evidence: {
      distanceMeters,
      elapsedSeconds: Math.round(elapsedSeconds),
      impliedSpeedKmh: Math.round(speedKmh),
      maxTravelSpeedKmh: limit
    }
  };
}

/**
 * Signal 4: GPS spoofing indicators (accuracy === 0, mocked flag, constant identical coordinates).
 */
function detectGpsSpoofingSignal({
  lat,
  lng,
  gpsAccuracy,
  gpsMocked = false,
  studentId,
  previousScan = null,
  sessionScans = []
}) {
  const reasons = [];
  let weight = 0;

  if (gpsMocked === true) {
    reasons.push('mocked location provider flag set');
    weight += 45;
  }

  if (
    gpsAccuracy !== undefined &&
    gpsAccuracy !== null &&
    gpsAccuracy !== '' &&
    Number(gpsAccuracy) === 0
  ) {
    reasons.push('GPS accuracy reported as exactly 0m');
    weight += 30;
  }

  const hasCoords =
    lat !== undefined &&
    lat !== null &&
    lng !== undefined &&
    lng !== null &&
    !Number.isNaN(Number(lat)) &&
    !Number.isNaN(Number(lng));

  if (hasCoords) {
    const coordKey = `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
    const sameCoordStudents = new Set([String(studentId)]);
    for (const s of sessionScans) {
      if (s.lat !== null && s.lat !== undefined && s.lng !== null && s.lng !== undefined) {
        const key = `${Number(s.lat).toFixed(6)},${Number(s.lng).toFixed(6)}`;
        if (key === coordKey) sameCoordStudents.add(String(s.studentId));
      }
    }

    const identicalAcrossSession = sameCoordStudents.size >= 3;
    const identicalToPrevScan =
      previousScan &&
      previousScan.lat !== null &&
      previousScan.lat !== undefined &&
      previousScan.lng !== null &&
      previousScan.lng !== undefined &&
      `${Number(previousScan.lat).toFixed(6)},${Number(previousScan.lng).toFixed(6)}` ===
        coordKey &&
      gpsAccuracy !== undefined &&
      Number(gpsAccuracy) <= 1;

    if (identicalAcrossSession) {
      reasons.push(
        `${sameCoordStudents.size} students reported bit-identical GPS coordinates (${coordKey})`
      );
      weight += 25;
    } else if (identicalToPrevScan) {
      reasons.push(`bit-identical static GPS coordinates (${coordKey}) across scans`);
      weight += 20;
    }
  }

  if (reasons.length === 0) return null;

  return {
    code: 'GPS_SPOOFING_INDICATOR',
    label: 'GPS spoofing indicators detected',
    weight: Math.min(80, weight),
    details: reasons.join('; '),
    evidence: {
      gpsMocked: Boolean(gpsMocked),
      gpsAccuracy: gpsAccuracy !== undefined && gpsAccuracy !== null ? Number(gpsAccuracy) : null,
      lat: hasCoords ? Number(lat) : null,
      lng: hasCoords ? Number(lng) : null,
      reasons
    }
  };
}

/**
 * Signal 5: Student scan distance exceeds faculty live classroom location threshold.
 */
function detectFacultyDistanceSignal({
  lat,
  lng,
  facultyLocation,
  maxFacultyDistanceMeters = DEFAULT_FRAUD_POLICY.maxFacultyDistanceMeters
}) {
  if (
    !facultyLocation ||
    facultyLocation.lat === undefined ||
    facultyLocation.lat === null ||
    facultyLocation.lng === undefined ||
    facultyLocation.lng === null ||
    lat === undefined ||
    lat === null ||
    lng === undefined ||
    lng === null
  ) {
    return null;
  }

  const dist = haversineMeters(lat, lng, facultyLocation.lat, facultyLocation.lng);
  const limit = Math.max(15, Number(maxFacultyDistanceMeters) || 100);
  if (dist === null || dist <= limit) return null;

  const weight = dist > limit * 3 ? 45 : 25;
  return {
    code: 'EXCESSIVE_FACULTY_DISTANCE',
    label: 'Scan too far from faculty live location',
    weight,
    details: `Student scanned ${dist}m from faculty live location (threshold ${limit}m).`,
    evidence: {
      distanceMeters: dist,
      maxFacultyDistanceMeters: limit,
      facultyLocation: { lat: Number(facultyLocation.lat), lng: Number(facultyLocation.lng) }
    }
  };
}

/**
 * Evaluate all 5 fraud signals and return normalized 0-100 risk score + severity + flag decision.
 */
function evaluateFraudSignals(context = {}, policyOverrides = {}) {
  const policy = { ...DEFAULT_FRAUD_POLICY, ...policyOverrides };

  const signals = [
    detectSharedDeviceSignal({
      deviceFingerprintHash: context.deviceFingerprintHash,
      studentId: context.studentId,
      sessionScans: context.sessionScans
    }),
    detectIpTimestampClusterSignal({
      ipAddress: context.ipAddress,
      studentId: context.studentId,
      scannedAt: context.scannedAt,
      sessionScans: context.sessionScans,
      windowSeconds: policy.ipClusterWindowSeconds
    }),
    detectImpossibleTravelSignal({
      previousScan: context.previousScan,
      currentScan: {
        lat: context.lat,
        lng: context.lng,
        scannedAt: context.scannedAt || new Date()
      },
      maxTravelSpeedKmh: policy.maxTravelSpeedKmh
    }),
    detectGpsSpoofingSignal({
      lat: context.lat,
      lng: context.lng,
      gpsAccuracy: context.gpsAccuracy,
      gpsMocked: context.gpsMocked,
      studentId: context.studentId,
      previousScan: context.previousScan,
      sessionScans: context.sessionScans
    }),
    detectFacultyDistanceSignal({
      lat: context.lat,
      lng: context.lng,
      facultyLocation: context.facultyLocation,
      maxFacultyDistanceMeters: policy.maxFacultyDistanceMeters
    })
  ].filter(Boolean);

  const rawScore = signals.reduce((sum, s) => sum + (Number(s.weight) || 0), 0);
  const score = Math.min(100, Math.max(0, Math.round(rawScore)));

  let severity = 'low';
  if (score >= 80) severity = 'critical';
  else if (score >= policy.highSeverityThreshold) severity = 'high';
  else if (score >= policy.alertThreshold) severity = 'medium';

  return {
    score,
    severity,
    thresholdUsed: policy.alertThreshold,
    shouldFlag: score >= policy.alertThreshold && signals.length > 0,
    signals
  };
}

module.exports = {
  DEFAULT_FRAUD_POLICY,
  computeDeviceFingerprintHash,
  signRotatingQrPayload,
  verifyRotatingQrPayload,
  detectSharedDeviceSignal,
  detectIpTimestampClusterSignal,
  detectImpossibleTravelSignal,
  detectGpsSpoofingSignal,
  detectFacultyDistanceSignal,
  evaluateFraudSignals
};
