const QRCode = require('qrcode');
const env = require('../config/env');
const QrAttendanceToken = require('../models/QrAttendanceToken');
const BiometricCheckin = require('../models/BiometricCheckin');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const Subject = require('../models/Subject');
const Student = require('../models/Student');
const Campus = require('../models/Campus');
const FraudAlert = require('../models/FraudAlert');
const FraudSettings = require('../models/FraudSettings');
const FaceEmbedding = require('../models/FaceEmbedding');
const {
  isValidObjectId,
  asCleanString,
  VALID_ATTENDANCE_STATUSES
} = require('../middleware/validate');
const { haversineMeters, validateGeofence } = require('../utils/geoUtils');
const {
  generateRandomToken,
  generateNumericOtp,
  sha256Hex,
  buildRegisterSignature
} = require('../utils/cryptoSecurity');
const {
  DEFAULT_FRAUD_POLICY,
  computeDeviceFingerprintHash,
  signRotatingQrPayload,
  verifyRotatingQrPayload,
  evaluateFraudSignals
} = require('../utils/fraudEngine');
const { ensureSubjectAccess, toDateString } = require('./attendanceController');
const { recordAudit } = require('../utils/auditLogger');
const { sendNotification } = require('../services/notificationService');
const { invalidateAttendanceCaches } = require('../services/cacheService');
const eventBus = require('../utils/eventBus');

async function resolveFraudPolicy(campusId = null) {
  const campusPolicy = campusId ? await FraudSettings.findOne({ campusId }).lean() : null;
  const globalPolicy = campusPolicy || (await FraudSettings.findOne({ campusId: null }).lean());
  return {
    ...DEFAULT_FRAUD_POLICY,
    alertThreshold: env.FRAUD_ALERT_THRESHOLD,
    defaultRotationIntervalSeconds: env.FRAUD_QR_ROTATION_SECONDS,
    ...(globalPolicy || {})
  };
}

function buildRotatingEnvelope({ tokenId, secret, intervalSeconds }) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + intervalSeconds * 1000);
  const nonce = generateRandomToken(8);
  const expMs = expiresAt.getTime();
  const sig = signRotatingQrPayload({ tokenId, nonce, expiresAtMs: expMs, secret });
  const encodedPayload = `RQR1|${tokenId}|${nonce}|${expMs}|${sig}`;
  return {
    nonce,
    sig,
    issuedAt: now,
    expiresAt,
    expMs,
    encodedPayload
  };
}

function parseQrScanInput(body = {}) {
  const rawPayload = asCleanString(body.qrPayload || body.tokenId || '', 400);
  if (rawPayload.startsWith('RQR1|')) {
    const parts = rawPayload.split('|');
    if (parts.length === 5) {
      return {
        isRotatingPayload: true,
        tokenId: parts[1],
        nonce: parts[2],
        exp: Number(parts[3]),
        sig: parts[4]
      };
    }
  }
  return {
    isRotatingPayload: Boolean(body.nonce && body.sig),
    tokenId: asCleanString(body.tokenId || rawPayload, 120),
    nonce: asCleanString(body.nonce || '', 64),
    exp: body.exp !== undefined ? Number(body.exp) : null,
    sig: asCleanString(body.sig || '', 128)
  };
}

async function recalculateSessionCounts(sessionId) {
  const counts = await AttendanceRecord.aggregate([
    { $match: { sessionId } },
    { $group: { _id: '$status', count: { $sum: 1 } } }
  ]);
  let present = 0;
  let absent = 0;
  let leave = 0;
  let total = 0;
  counts.forEach((c) => {
    total += c.count;
    if (c._id === 'Present') present = c.count;
    else if (c._id === 'Absent') absent = c.count;
    else if (c._id === 'Leave') leave = c.count;
  });
  await AttendanceSession.findByIdAndUpdate(sessionId, {
    totalStudents: total,
    presentCount: present,
    absentCount: absent,
    leaveCount: leave
  });
  await invalidateAttendanceCaches();
  return { total, present, absent, leave };
}

async function getOrCreateDailySession({ subject, dateString, userId, markingMode }) {
  let session = await AttendanceSession.findOne({ subjectId: subject._id, dateString });
  if (!session) {
    session = await AttendanceSession.create({
      subjectId: subject._id,
      campusId: subject.campusId || null,
      date: new Date(`${dateString}T09:00:00Z`),
      dateString,
      department: subject.department,
      semester: subject.semester,
      section: subject.section,
      markedBy: userId,
      markingMode,
      remarks: `${markingMode} Attendance Session`
    });
  }
  return session;
}

// 1. Dynamic / Rotating QR Code Generation (Faculty) + Optional 3-Digit Proximity Challenge
exports.generateQrSession = async (req, res, next) => {
  try {
    const {
      subjectId,
      date,
      expiresInMinutes = 5,
      requireGeofence = true,
      lat,
      lng,
      radiusMeters,
      requireBiometric = false,
      rotatingEnabled = false,
      rotationIntervalSeconds,
      proximityChallengeEnabled,
      facultyLat,
      facultyLng
    } = req.body;

    if (!subjectId || !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Valid subjectId is required.' });
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ success: false, message: 'Subject not found.' });

    const dateString = toDateString(date || new Date());
    if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject.' });
    }

    const policy = await resolveFraudPolicy(subject.campusId || null);
    const campus = subject.campusId
      ? await Campus.findById(subject.campusId)
      : await Campus.findOne({ active: true });
    const fence = {
      lat: lat !== undefined && lat !== '' ? Number(lat) : (campus?.geofence?.lat ?? 13.0306),
      lng: lng !== undefined && lng !== '' ? Number(lng) : (campus?.geofence?.lng ?? 77.5649),
      radiusMeters:
        radiusMeters !== undefined && radiusMeters !== ''
          ? Math.min(10000, Math.max(20, Number(radiusMeters)))
          : (campus?.geofence?.radiusMeters ?? 500)
    };

    const liveFacultyLoc = {
      lat: facultyLat !== undefined && facultyLat !== '' ? Number(facultyLat) : fence.lat,
      lng: facultyLng !== undefined && facultyLng !== '' ? Number(facultyLng) : fence.lng,
      updatedAt: new Date()
    };

    const ttlMinutes = Math.min(60, Math.max(1, Number(expiresInMinutes) || 5));
    const tokenId = `QR-${subject.subjectCode}-${generateRandomToken(10).toUpperCase()}`;
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    const isRotating = Boolean(rotatingEnabled);
    const intervalSec = Math.min(
      30,
      Math.max(15, Number(rotationIntervalSeconds) || policy.defaultRotationIntervalSeconds || 20)
    );
    const rotationSecret = isRotating ? generateRandomToken(24) : '';
    const rotEnv = isRotating
      ? buildRotatingEnvelope({ tokenId, secret: rotationSecret, intervalSeconds: intervalSec })
      : null;

    const enableProx =
      proximityChallengeEnabled !== undefined
        ? Boolean(proximityChallengeEnabled)
        : Boolean(policy.requireProximityChallengeByDefault);
    const proxCode = enableProx ? generateNumericOtp(3) : '';
    const proxExpiresAt = enableProx
      ? new Date(Date.now() + env.FRAUD_PROXIMITY_CODE_TTL_SECONDS * 1000)
      : null;

    // Ensure session exists on that date
    await getOrCreateDailySession({
      subject,
      dateString,
      userId: req.user._id,
      markingMode: requireGeofence ? 'GPS' : 'QR'
    });

    const qrDoc = await QrAttendanceToken.create({
      tokenId,
      subjectId: subject._id,
      createdBy: req.user._id,
      campusId: subject.campusId || null,
      dateString,
      expiresAt,
      requireGeofence: Boolean(requireGeofence),
      geofence: fence,
      facultyLocation: liveFacultyLoc,
      rotatingEnabled: isRotating,
      rotationIntervalSeconds: intervalSec,
      rotationSecret,
      currentNonce: rotEnv ? rotEnv.nonce : '',
      nonceIssuedAt: rotEnv ? rotEnv.issuedAt : null,
      nonceExpiresAt: rotEnv ? rotEnv.expiresAt : null,
      issuedNonces: rotEnv
        ? [
            {
              nonce: rotEnv.nonce,
              sig: rotEnv.sig,
              issuedAt: rotEnv.issuedAt,
              expiresAt: rotEnv.expiresAt
            }
          ]
        : [],
      proximityChallengeEnabled: enableProx,
      proximityCode: proxCode,
      proximityCodeExpiresAt: proxExpiresAt,
      requireBiometric: Boolean(requireBiometric)
    });

    const qrContent = rotEnv ? rotEnv.encodedPayload : tokenId;
    const qrDataUrl = await QRCode.toDataURL(qrContent, { width: 240, margin: 2 });

    await recordAudit({
      req,
      action: 'QR_SESSION_GENERATED',
      targetType: 'QrAttendanceToken',
      targetId: qrDoc._id,
      details: `Generated ${isRotating ? `rotating (${intervalSec}s)` : 'dynamic'} QR ${tokenId} for ${subject.subjectCode} (${ttlMinutes}m${enableProx ? ', 3-digit proximity challenge ON' : ''})`
    });

    res.status(201).json({
      success: true,
      data: {
        tokenId,
        qrDataUrl,
        qrPayload: qrContent,
        rotatingEnabled: isRotating,
        rotationIntervalSeconds: intervalSec,
        nonce: rotEnv ? rotEnv.nonce : null,
        nonceExpiresAt: rotEnv ? rotEnv.expiresAt : null,
        proximityChallengeEnabled: enableProx,
        proximityCode: enableProx ? proxCode : null,
        proximityCodeExpiresAt: proxExpiresAt,
        subjectCode: subject.subjectCode,
        subjectName: subject.subjectName,
        dateString,
        expiresAt,
        requireGeofence: qrDoc.requireGeofence,
        geofence: qrDoc.geofence,
        facultyLocation: qrDoc.facultyLocation
      }
    });
  } catch (err) {
    next(err);
  }
};

// 1b. Rotate Active QR Nonce (HMAC-signed, every 15-30s) & Optional Proximity Challenge Refresh
exports.rotateQrSession = async (req, res, next) => {
  try {
    const tokenId = asCleanString(req.params.tokenId, 120);
    const qrDoc = await QrAttendanceToken.findOne({ tokenId, active: true }).populate('subjectId');
    if (!qrDoc) {
      return res.status(404).json({ success: false, message: 'Active QR session not found.' });
    }
    if (qrDoc.expiresAt < new Date()) {
      return res.status(410).json({ success: false, message: 'QR session has expired.' });
    }
    if (!(await ensureSubjectAccess(req.user, qrDoc.subjectId, qrDoc.dateString))) {
      return res
        .status(403)
        .json({ success: false, message: 'Not authorized to rotate this QR session.' });
    }

    if (!qrDoc.rotationSecret) {
      qrDoc.rotationSecret = generateRandomToken(24);
    }
    qrDoc.rotatingEnabled = true;

    const intervalSec = Math.min(30, Math.max(15, Number(qrDoc.rotationIntervalSeconds) || 20));
    const rotEnv = buildRotatingEnvelope({
      tokenId: qrDoc.tokenId,
      secret: qrDoc.rotationSecret,
      intervalSeconds: intervalSec
    });

    qrDoc.currentNonce = rotEnv.nonce;
    qrDoc.nonceIssuedAt = rotEnv.issuedAt;
    qrDoc.nonceExpiresAt = rotEnv.expiresAt;
    // Retain last 20 issued nonces for audit/validation while keeping array bounded
    qrDoc.issuedNonces.push({
      nonce: rotEnv.nonce,
      sig: rotEnv.sig,
      issuedAt: rotEnv.issuedAt,
      expiresAt: rotEnv.expiresAt
    });
    if (qrDoc.issuedNonces.length > 20) {
      qrDoc.issuedNonces = qrDoc.issuedNonces.slice(-20);
    }

    if (req.body && req.body.facultyLat !== undefined && req.body.facultyLng !== undefined) {
      qrDoc.facultyLocation = {
        lat: Number(req.body.facultyLat),
        lng: Number(req.body.facultyLng),
        updatedAt: new Date()
      };
    }

    // Refresh proximity 3-digit code if requested or expired
    if (
      qrDoc.proximityChallengeEnabled &&
      (req.body?.refreshProximityCode === true ||
        !qrDoc.proximityCodeExpiresAt ||
        qrDoc.proximityCodeExpiresAt <= new Date())
    ) {
      qrDoc.proximityCode = generateNumericOtp(3);
      qrDoc.proximityCodeExpiresAt = new Date(
        Date.now() + env.FRAUD_PROXIMITY_CODE_TTL_SECONDS * 1000
      );
    }

    await qrDoc.save();
    const qrDataUrl = await QRCode.toDataURL(rotEnv.encodedPayload, { width: 240, margin: 2 });

    res.status(200).json({
      success: true,
      data: {
        tokenId: qrDoc.tokenId,
        qrPayload: rotEnv.encodedPayload,
        qrDataUrl,
        nonce: rotEnv.nonce,
        nonceExpiresAt: rotEnv.expiresAt,
        rotationIntervalSeconds: intervalSec,
        proximityChallengeEnabled: qrDoc.proximityChallengeEnabled,
        proximityCode: qrDoc.proximityChallengeEnabled ? qrDoc.proximityCode : null,
        proximityCodeExpiresAt: qrDoc.proximityCodeExpiresAt
      }
    });
  } catch (err) {
    next(err);
  }
};

// 2. Student QR + Rotating Nonce + Proximity Challenge + GPS + Fraud Signal Evaluation
exports.scanQrAttendance = async (req, res, next) => {
  try {
    const parsed = parseQrScanInput(req.body);
    const { lat, lng, gpsAccuracy, gpsMocked = false, proximityCode } = req.body;

    if (!parsed.tokenId) {
      return res
        .status(400)
        .json({ success: false, message: 'QR tokenId or rotating qrPayload is required.' });
    }

    const qrDoc = await QrAttendanceToken.findOne({
      tokenId: parsed.tokenId,
      active: true
    }).populate('subjectId');
    if (!qrDoc) {
      return res.status(404).json({ success: false, message: 'Invalid or inactive QR code.' });
    }
    if (qrDoc.expiresAt < new Date()) {
      return res.status(410).json({ success: false, message: 'This QR session has expired.' });
    }

    // Verify rotating HMAC-signed nonce if enabled
    if (qrDoc.rotatingEnabled) {
      const check = verifyRotatingQrPayload({
        tokenId: qrDoc.tokenId,
        nonce: parsed.nonce,
        expiresAtMs: parsed.exp,
        sig: parsed.sig,
        secret: qrDoc.rotationSecret
      });
      if (!check.valid) {
        return res.status(check.expired ? 410 : 403).json({
          success: false,
          code: check.expired ? 'QR_NONCE_EXPIRED' : 'QR_SIGNATURE_INVALID',
          message: check.reason
        });
      }

      const matchedNonce = (qrDoc.issuedNonces || []).find(
        (n) => n.nonce === parsed.nonce && n.sig === parsed.sig
      );
      if (!matchedNonce) {
        return res.status(403).json({
          success: false,
          code: 'QR_NONCE_UNKNOWN',
          message: 'Unrecognized rotating QR nonce.'
        });
      }
      if (new Date(matchedNonce.expiresAt) <= new Date()) {
        return res.status(410).json({
          success: false,
          code: 'QR_NONCE_EXPIRED',
          message: 'Rotating QR code expired. Scan the live projected code.'
        });
      }
    }

    // Verify optional 3-digit proximity challenge code within 60s window
    if (qrDoc.proximityChallengeEnabled) {
      const cleanCode = asCleanString(String(proximityCode || ''), 10);
      if (!cleanCode) {
        return res.status(403).json({
          success: false,
          code: 'PROXIMITY_CODE_REQUIRED',
          message: 'A 3-digit classroom proximity code is required for this session.'
        });
      }
      if (!qrDoc.proximityCodeExpiresAt || qrDoc.proximityCodeExpiresAt < new Date()) {
        return res.status(410).json({
          success: false,
          code: 'PROXIMITY_CODE_EXPIRED',
          message:
            'The 3-digit proximity challenge code has expired. Ask faculty for the refreshed code.'
        });
      }
      if (cleanCode !== qrDoc.proximityCode) {
        return res.status(403).json({
          success: false,
          code: 'PROXIMITY_CODE_INVALID',
          message: 'Incorrect 3-digit proximity code.'
        });
      }
    }

    const subject = qrDoc.subjectId;
    if (
      req.user.department !== subject.department ||
      Number(req.user.semester) !== Number(subject.semester) ||
      req.user.section !== subject.section
    ) {
      return res
        .status(403)
        .json({ success: false, message: 'You are not enrolled in this subject section.' });
    }

    if (qrDoc.usedByStudents.some((id) => String(id) === String(req.user.id))) {
      return res
        .status(409)
        .json({ success: false, message: 'Duplicate scan prevented: attendance already marked.' });
    }

    let geoResult = { valid: true, distanceMeters: 0 };
    if (qrDoc.requireGeofence) {
      geoResult = validateGeofence(lat, lng, qrDoc.geofence);
      if (!geoResult.valid) {
        return res
          .status(403)
          .json({
            success: false,
            message: geoResult.reason,
            distanceMeters: geoResult.distanceMeters
          });
      }
    }

    const session = await getOrCreateDailySession({
      subject,
      dateString: qrDoc.dateString,
      userId: qrDoc.createdBy,
      markingMode: qrDoc.requireGeofence ? 'GPS' : 'QR'
    });

    const studentDoc = await Student.findById(req.user.id).select(
      'name usn campusId boundDevice lastScanTelemetry'
    );

    const rawSalt = asCleanString(req.body.deviceSalt || req.headers['x-device-salt'] || '', 128);
    const rawPlatform = asCleanString(
      req.body.devicePlatform || req.headers['x-device-platform'] || 'web',
      80
    );
    const rawExplicitFp = asCleanString(
      req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || '',
      128
    );
    let deviceFingerprintHash = '';
    if (rawSalt) {
      deviceFingerprintHash = computeDeviceFingerprintHash({
        userAgent: String(req.headers['user-agent'] || ''),
        platform: rawPlatform,
        clientSalt: rawSalt
      });
    } else if (rawExplicitFp) {
      deviceFingerprintHash = sha256Hex(rawExplicitFp);
    } else if (studentDoc?.boundDevice?.fingerprintHash) {
      deviceFingerprintHash = studentDoc.boundDevice.fingerprintHash;
    }

    const ipAddress = String(
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || ''
    ).slice(0, 64);
    const scannedAt = new Date();
    const facultyDistanceMeters =
      qrDoc.facultyLocation && lat !== undefined && lng !== undefined
        ? haversineMeters(lat, lng, qrDoc.facultyLocation.lat, qrDoc.facultyLocation.lng)
        : null;

    await AttendanceRecord.findOneAndUpdate(
      { sessionId: session._id, studentId: req.user.id },
      {
        $set: {
          subjectId: subject._id,
          date: session.date,
          dateString: qrDoc.dateString,
          status: 'Present',
          markingMethod: qrDoc.requireGeofence ? 'GPS' : 'QR',
          geoLocation: {
            lat: lat !== undefined ? Number(lat) : null,
            lng: lng !== undefined ? Number(lng) : null,
            distanceMeters: geoResult.distanceMeters
          },
          remarks: `QR Verified (${geoResult.distanceMeters ?? 0}m)`,
          markedAt: scannedAt
        }
      },
      { upsert: true, runValidators: true }
    );

    // Evaluate Anti-Proxy Fraud Signals
    const policy = await resolveFraudPolicy(subject.campusId || studentDoc?.campusId || null);
    const priorSessionScans = qrDoc.scanEvents || [];
    const fraudEval = evaluateFraudSignals(
      {
        studentId: req.user.id,
        deviceFingerprintHash,
        ipAddress,
        lat,
        lng,
        gpsAccuracy,
        gpsMocked: Boolean(gpsMocked),
        scannedAt,
        previousScan: studentDoc?.lastScanTelemetry || null,
        sessionScans: priorSessionScans,
        facultyLocation: qrDoc.facultyLocation
      },
      policy
    );

    qrDoc.usedByStudents.push(req.user.id);
    qrDoc.scanEvents.push({
      studentId: req.user.id,
      usn: req.user.usn || studentDoc?.usn || '',
      name: req.user.name || studentDoc?.name || '',
      deviceFingerprintHash,
      ipAddress,
      lat: lat !== undefined ? Number(lat) : null,
      lng: lng !== undefined ? Number(lng) : null,
      gpsAccuracy: gpsAccuracy !== undefined && gpsAccuracy !== '' ? Number(gpsAccuracy) : null,
      gpsMocked: Boolean(gpsMocked),
      distanceFromFacultyMeters: facultyDistanceMeters,
      scannedAt
    });
    await qrDoc.save();

    if (studentDoc && lat !== undefined && lng !== undefined) {
      studentDoc.lastScanTelemetry = {
        lat: Number(lat),
        lng: Number(lng),
        scannedAt,
        sessionId: session._id
      };
      await studentDoc.save();
    }

    let flaggedAlert = null;
    if (fraudEval.shouldFlag) {
      // Collect all students implicated by shared device or IP cluster signals
      const implicatedIds = new Set([String(req.user.id)]);
      for (const sig of fraudEval.signals) {
        if (sig.evidence && Array.isArray(sig.evidence.studentIds)) {
          sig.evidence.studentIds.forEach((id) => implicatedIds.add(String(id)));
        }
      }

      const implicatedDocs = await Student.find({ _id: { $in: Array.from(implicatedIds) } })
        .select('usn name')
        .lean();
      const studentsList = implicatedDocs.map((s) => ({
        studentId: s._id,
        usn: s.usn,
        name: s.name
      }));

      // Aggregate into existing open alert for same session + device/IP cluster if present
      const existingOpen = deviceFingerprintHash
        ? await FraudAlert.findOne({
            sessionId: session._id,
            status: 'open',
            'evidence.deviceHashPrefix': deviceFingerprintHash.slice(0, 12)
          })
        : null;

      if (existingOpen) {
        const mergedStudentsMap = new Map(
          existingOpen.students.map((st) => [String(st.studentId), st])
        );
        studentsList.forEach((st) => mergedStudentsMap.set(String(st.studentId), st));
        existingOpen.students = Array.from(mergedStudentsMap.values());
        existingOpen.signals = fraudEval.signals;
        existingOpen.score = Math.max(existingOpen.score, fraudEval.score);
        existingOpen.severity = fraudEval.severity;
        existingOpen.thresholdUsed = fraudEval.thresholdUsed;
        existingOpen.evidence = {
          ...(existingOpen.evidence || {}),
          deviceHashPrefix: deviceFingerprintHash ? deviceFingerprintHash.slice(0, 12) : '',
          ipAddress,
          latestScanAt: scannedAt.toISOString(),
          distanceFromFacultyMeters: facultyDistanceMeters,
          gpsAccuracy: gpsAccuracy !== undefined ? Number(gpsAccuracy) : null,
          gpsMocked: Boolean(gpsMocked)
        };
        await existingOpen.save();
        flaggedAlert = existingOpen;
      } else {
        flaggedAlert = await FraudAlert.create({
          sessionId: session._id,
          qrTokenId: qrDoc.tokenId,
          subjectId: subject._id,
          campusId: subject.campusId || studentDoc?.campusId || null,
          department: subject.department,
          dateString: qrDoc.dateString,
          students: studentsList,
          signals: fraudEval.signals,
          score: fraudEval.score,
          severity: fraudEval.severity,
          thresholdUsed: fraudEval.thresholdUsed,
          status: 'open',
          evidence: {
            deviceHashPrefix: deviceFingerprintHash ? deviceFingerprintHash.slice(0, 12) : '',
            ipAddress,
            latestScanAt: scannedAt.toISOString(),
            distanceFromFacultyMeters: facultyDistanceMeters,
            gpsAccuracy: gpsAccuracy !== undefined ? Number(gpsAccuracy) : null,
            gpsMocked: Boolean(gpsMocked)
          }
        });
      }

      await recordAudit({
        req,
        action: 'FRAUD_ALERT_FLAGGED',
        targetType: 'FraudAlert',
        targetId: flaggedAlert._id,
        details: `Flagged proxy risk (score=${flaggedAlert.score}, severity=${flaggedAlert.severity}) in ${subject.subjectCode} (${qrDoc.dateString}): ${fraudEval.signals.map((s) => s.code).join(', ')}`
      });

      eventBus.broadcast('fraud_alert', {
        alertId: flaggedAlert._id,
        sessionId: session._id,
        subjectCode: subject.subjectCode,
        score: flaggedAlert.score,
        severity: flaggedAlert.severity,
        studentsCount: flaggedAlert.students.length
      });
    }

    const counts = await recalculateSessionCounts(session._id);
    eventBus.broadcast('attendance_updated', {
      sessionId: session._id,
      subjectCode: subject.subjectCode,
      dateString: qrDoc.dateString,
      ...counts
    });

    res.status(200).json({
      success: true,
      message: `Attendance marked Present for ${subject.subjectCode} (${qrDoc.dateString}).`,
      distanceMeters: geoResult.distanceMeters,
      fraudFlagged: Boolean(flaggedAlert),
      fraudScore: fraudEval.score
    });
  } catch (err) {
    next(err);
  }
};

// 3. NFC / RFID Smart ID Tap Check-In
exports.rfidTapCheckin = async (req, res, next) => {
  try {
    const rfidUid = asCleanString(req.body.rfidUid, 60).toUpperCase();
    const { subjectId, date } = req.body;

    if (!rfidUid || !subjectId || !isValidObjectId(String(subjectId))) {
      return res
        .status(400)
        .json({ success: false, message: 'Valid rfidUid and subjectId are required.' });
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ success: false, message: 'Subject not found.' });

    const dateString = toDateString(date || new Date());
    if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject.' });
    }

    const student = await Student.findOne({ rfidUid });
    if (!student) {
      return res
        .status(404)
        .json({
          success: false,
          message: `No student registered with Smart Card UID '${rfidUid}'.`
        });
    }

    const session = await getOrCreateDailySession({
      subject,
      dateString,
      userId: req.user._id,
      markingMode: 'RFID'
    });

    await AttendanceRecord.findOneAndUpdate(
      { sessionId: session._id, studentId: student._id },
      {
        $set: {
          subjectId: subject._id,
          date: session.date,
          dateString,
          status: 'Present',
          markingMethod: 'RFID',
          remarks: `RFID/NFC Tap (${rfidUid})`,
          markedAt: new Date()
        }
      },
      { upsert: true, runValidators: true }
    );

    const counts = await recalculateSessionCounts(session._id);
    eventBus.broadcast('attendance_updated', {
      sessionId: session._id,
      subjectCode: subject.subjectCode,
      dateString,
      ...counts
    });

    res.status(200).json({
      success: true,
      message: `Smart ID tap recorded: ${student.name} (${student.usn}) marked Present.`,
      student: { name: student.name, usn: student.usn, rfidUid }
    });
  } catch (err) {
    next(err);
  }
};

// 4. Biometric & Face Recognition Check-in (Consent + Faculty Verification)
exports.updateBiometricConsent = async (req, res, next) => {
  try {
    const consented = Boolean(req.body.consented);
    const method = consented ? asCleanString(req.body.method, 20) || 'Face' : 'None';
    const descriptorSample = asCleanString(req.body.descriptorSample || 'consent-template', 200);

    if (!consented) {
      await FaceEmbedding.deleteOne({ studentId: req.user.id });
    }

    const student = await Student.findByIdAndUpdate(
      req.user.id,
      {
        $set: {
          'biometricConsent.consented': consented,
          'biometricConsent.consentedAt': consented ? new Date() : null,
          'biometricConsent.revokedAt': consented ? null : new Date(),
          'biometricConsent.method': ['Face', 'WebAuthn', 'None'].includes(method)
            ? method
            : 'Face',
          'biometricConsent.enrolled': consented ? undefined : false,
          'biometricConsent.faceDescriptorHash': consented ? sha256Hex(descriptorSample) : ''
        }
      },
      { returnDocument: 'after' }
    );

    res.status(200).json({
      success: true,
      message: consented
        ? 'Biometric consent enabled.'
        : 'Biometric consent revoked and template erased.',
      biometricConsent: student.biometricConsent
    });
  } catch (err) {
    next(err);
  }
};

exports.submitBiometricCheckin = async (req, res, next) => {
  try {
    const { subjectId, date, mode = 'Face', confidenceScore = 96, snapshotNote = '' } = req.body;
    if (!subjectId || !isValidObjectId(String(subjectId))) {
      return res.status(400).json({ success: false, message: 'Valid subjectId is required.' });
    }

    const student = await Student.findById(req.user.id);
    if (!student || !student.biometricConsent?.consented) {
      return res.status(403).json({
        success: false,
        message: 'Biometric consent must be granted before using Face/Biometric attendance mode.'
      });
    }

    const dateString = toDateString(date || new Date());
    const checkin = await BiometricCheckin.create({
      studentId: student._id,
      subjectId,
      dateString,
      mode: mode === 'WebAuthn' ? 'WebAuthn' : 'Face',
      confidenceScore: Math.min(100, Math.max(0, Number(confidenceScore) || 95)),
      consentVerified: true,
      snapshotDigest: sha256Hex(`${student.usn}:${dateString}:${snapshotNote}`),
      status: 'Pending',
      remarks: asCleanString(snapshotNote, 200)
    });

    res.status(201).json({
      success: true,
      message: 'Biometric check-in queued for faculty verification.',
      data: checkin
    });
  } catch (err) {
    next(err);
  }
};

exports.getBiometricQueue = async (req, res, next) => {
  try {
    const items = await BiometricCheckin.find()
      .populate('studentId', 'name usn department semester section')
      .populate('subjectId', 'subjectCode subjectName')
      .sort({ createdAt: -1 })
      .limit(100);
    res.status(200).json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
};

exports.verifyBiometricCheckin = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['Verified', 'Rejected'].includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: 'Status must be Verified or Rejected.' });
    }

    const item = await BiometricCheckin.findById(req.params.id).populate('subjectId');
    if (!item)
      return res.status(404).json({ success: false, message: 'Check-in record not found.' });

    item.status = status;
    item.verifiedBy = req.user._id;
    await item.save();

    if (status === 'Verified' && item.subjectId) {
      const session = await getOrCreateDailySession({
        subject: item.subjectId,
        dateString: item.dateString,
        userId: req.user._id,
        markingMode: 'Biometric'
      });

      await AttendanceRecord.findOneAndUpdate(
        { sessionId: session._id, studentId: item.studentId },
        {
          $set: {
            subjectId: item.subjectId._id,
            date: session.date,
            dateString: item.dateString,
            status: 'Present',
            markingMethod: 'Biometric',
            remarks: `Biometric ${item.mode} verified (${item.confidenceScore}%)`,
            markedAt: new Date()
          }
        },
        { upsert: true, runValidators: true }
      );
      await recalculateSessionCounts(session._id);
    }

    res
      .status(200)
      .json({ success: true, message: `Biometric check-in ${status.toLowerCase()}.`, data: item });
  } catch (err) {
    next(err);
  }
};

// 5. Offline Attendance Synchronization with Conflict Detection
exports.syncOfflineSessions = async (req, res, next) => {
  try {
    const { sessions = [] } = req.body;
    if (!Array.isArray(sessions) || sessions.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Provide an array of offline sessions to sync.' });
    }

    const synced = [];
    const conflicts = [];
    const errors = [];

    for (const item of sessions) {
      try {
        const {
          clientSyncId,
          subjectId,
          date,
          records,
          resolvedRecords,
          remarks,
          overwriteOnConflict = false,
          resolutionStrategy = overwriteOnConflict ? 'local' : 'check'
        } = item;
        if (!subjectId || !isValidObjectId(String(subjectId)) || !Array.isArray(records)) {
          errors.push({ clientSyncId, message: 'Invalid subjectId or records.' });
          continue;
        }
        const subject = await Subject.findById(subjectId);
        if (!subject) {
          errors.push({ clientSyncId, message: 'Subject not found.' });
          continue;
        }
        const dateString = toDateString(date);
        if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
          errors.push({ clientSyncId, message: 'Not authorized for subject.' });
          continue;
        }

        const existing = await AttendanceSession.findOne({ subjectId: subject._id, dateString });
        const hasConflict = Boolean(existing && existing.clientSyncId !== clientSyncId);

        if (hasConflict && resolutionStrategy === 'check' && !overwriteOnConflict) {
          const serverRecs = await AttendanceRecord.find({ sessionId: existing._id })
            .populate('studentId', 'usn name')
            .lean();
          const serverMap = new Map(
            serverRecs.map((r) => [
              String(r.studentId?._id || r.studentId),
              {
                usn: r.studentId?.usn || '',
                name: r.studentId?.name || '',
                status: r.status
              }
            ])
          );
          const localMap = new Map(
            records
              .filter((r) => isValidObjectId(String(r.studentId)))
              .map((r) => [String(r.studentId), r.status])
          );
          const allStudentIds = [...new Set([...serverMap.keys(), ...localMap.keys()])];
          const missingIds = allStudentIds.filter((id) => !serverMap.has(id));
          const extraStudents = missingIds.length
            ? await Student.find({ _id: { $in: missingIds } })
                .select('_id usn name')
                .lean()
            : [];
          const extraMap = new Map(extraStudents.map((s) => [String(s._id), s]));

          const diffRows = allStudentIds.map((sid) => {
            const sv = serverMap.get(sid);
            const ex = extraMap.get(sid);
            const serverStatus = sv ? sv.status : 'Unmarked';
            const localStatus = localMap.get(sid) || 'Unmarked';
            return {
              studentId: sid,
              usn: sv?.usn || ex?.usn || '',
              name: sv?.name || ex?.name || 'Student',
              serverStatus,
              localStatus,
              differs: serverStatus !== localStatus
            };
          });

          conflicts.push({
            clientSyncId,
            sessionId: existing._id,
            subjectId: subject._id,
            subjectCode: subject.subjectCode,
            subjectName: subject.subjectName,
            dateString,
            serverUpdatedAt: existing.updatedAt,
            summary: {
              totalStudents: diffRows.length,
              differingCount: diffRows.filter((d) => d.differs).length,
              serverPresent: diffRows.filter((d) => d.serverStatus === 'Present').length,
              localPresent: diffRows.filter((d) => d.localStatus === 'Present').length
            },
            diffRows,
            message:
              'Session already exists on server for this date. Review diff and choose server, local, or merge.'
          });
          continue;
        }

        // Strategy: keep server records untouched, mark offline entry resolved
        if (hasConflict && resolutionStrategy === 'server') {
          synced.push({
            clientSyncId,
            sessionId: existing._id,
            subjectCode: subject.subjectCode,
            dateString,
            resolution: 'server'
          });
          continue;
        }

        // Determine final records list based on strategy (local vs merge)
        let recordsToApply = records;
        if (hasConflict && resolutionStrategy === 'merge') {
          if (Array.isArray(resolvedRecords) && resolvedRecords.length > 0) {
            recordsToApply = resolvedRecords;
          } else {
            // Smart merge: Present > Leave > Absent precedence between server and local
            const priority = { Present: 3, Leave: 2, Absent: 1 };
            const serverRecs = await AttendanceRecord.find({ sessionId: existing._id }).lean();
            const mergedMap = new Map();
            for (const sr of serverRecs) {
              mergedMap.set(String(sr.studentId), {
                studentId: String(sr.studentId),
                status: sr.status,
                remarks: sr.remarks || ''
              });
            }
            for (const lr of records) {
              if (
                !isValidObjectId(String(lr.studentId)) ||
                !VALID_ATTENDANCE_STATUSES.has(lr.status)
              ) {
                continue;
              }
              const sid = String(lr.studentId);
              const existingRec = mergedMap.get(sid);
              if (
                !existingRec ||
                (priority[lr.status] || 0) >= (priority[existingRec.status] || 0)
              ) {
                mergedMap.set(sid, {
                  studentId: sid,
                  status: lr.status,
                  remarks: lr.remarks || existingRec?.remarks || ''
                });
              }
            }
            recordsToApply = [...mergedMap.values()];
          }
        }

        const session =
          existing ||
          new AttendanceSession({
            subjectId: subject._id,
            campusId: subject.campusId || null,
            date: new Date(`${dateString}T09:00:00Z`),
            dateString,
            department: subject.department,
            semester: subject.semester,
            section: subject.section,
            markedBy: req.user._id,
            markingMode: 'OfflineSync',
            clientSyncId: asCleanString(clientSyncId || '', 80),
            remarks: asCleanString(remarks || 'Synced from offline mode', 300)
          });

        session.clientSyncId = asCleanString(clientSyncId || '', 80);
        session.markedBy = req.user._id;
        await session.save();

        for (const rec of recordsToApply) {
          if (
            !isValidObjectId(String(rec.studentId)) ||
            !VALID_ATTENDANCE_STATUSES.has(rec.status)
          ) {
            continue;
          }
          await AttendanceRecord.findOneAndUpdate(
            { sessionId: session._id, studentId: rec.studentId },
            {
              $set: {
                subjectId: subject._id,
                date: session.date,
                dateString,
                status: rec.status,
                markingMethod: 'OfflineSync',
                remarks: asCleanString(rec.remarks || '', 200),
                markedAt: new Date()
              }
            },
            { upsert: true, runValidators: true }
          );
        }

        await recalculateSessionCounts(session._id);
        synced.push({
          clientSyncId,
          sessionId: session._id,
          subjectCode: subject.subjectCode,
          dateString,
          resolution: hasConflict ? resolutionStrategy : 'created'
        });
      } catch (e) {
        errors.push({ clientSyncId: item?.clientSyncId, message: e.message });
      }
    }

    res.status(200).json({
      success: true,
      message: `Synced ${synced.length} session(s). ${conflicts.length} conflict(s).`,
      synced,
      conflicts,
      errors
    });
  } catch (err) {
    next(err);
  }
};

// 6. Digital Attendance Register Signing (Faculty & HoD)
exports.signAttendanceRegister = async (req, res, next) => {
  try {
    const session = await AttendanceSession.findById(req.params.id).populate(
      'subjectId',
      'subjectCode'
    );
    if (!session)
      return res.status(404).json({ success: false, message: 'Attendance session not found.' });

    const roleType = req.user.role === 'hod' || req.user.role === 'admin' ? 'hod' : 'faculty';
    const signatureHash = buildRegisterSignature({
      sessionId: session._id,
      subjectId: session.subjectId._id,
      dateString: session.dateString,
      presentCount: session.presentCount,
      absentCount: session.absentCount,
      leaveCount: session.leaveCount,
      signerId: req.user._id,
      role: roleType
    });

    if (roleType === 'hod' && req.body.asHod !== false) {
      session.signedByHod = {
        userId: req.user._id,
        name: req.user.name,
        signedAt: new Date(),
        signatureHash
      };
    } else {
      session.signedByFaculty = {
        userId: req.user._id,
        name: req.user.name,
        signedAt: new Date(),
        signatureHash
      };
    }

    await session.save();
    await recordAudit({
      req,
      action: 'REGISTER_DIGITALLY_SIGNED',
      targetType: 'AttendanceSession',
      targetId: session._id,
      details: `${req.user.name} (${roleType}) signed ${session.subjectId.subjectCode} (${session.dateString})`
    });

    res.status(200).json({
      success: true,
      message: `Register digitally signed (${signatureHash.slice(0, 12)}...).`,
      data: session
    });
  } catch (err) {
    next(err);
  }
};

// 7. Attendance Correction Request & Approval Workflow
exports.requestCorrection = async (req, res, next) => {
  try {
    const { recordId, requestedStatus, reason } = req.body;
    if (
      !recordId ||
      !isValidObjectId(String(recordId)) ||
      !VALID_ATTENDANCE_STATUSES.has(requestedStatus)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Valid recordId and requestedStatus are required.' });
    }
    const cleanReason = asCleanString(reason, 500);
    if (cleanReason.length < 5) {
      return res
        .status(400)
        .json({ success: false, message: 'Provide a clear reason (at least 5 characters).' });
    }

    const record = await AttendanceRecord.findOne({ _id: recordId, studentId: req.user.id });
    if (!record)
      return res.status(404).json({ success: false, message: 'Attendance record not found.' });

    const existingPending = await AttendanceCorrection.findOne({
      recordId: record._id,
      status: 'Pending'
    });
    if (existingPending) {
      return res
        .status(400)
        .json({
          success: false,
          message: 'A pending correction request already exists for this record.'
        });
    }

    const correction = await AttendanceCorrection.create({
      studentId: req.user.id,
      sessionId: record.sessionId,
      recordId: record._id,
      subjectId: record.subjectId,
      dateString: record.dateString,
      currentStatus: record.status,
      requestedStatus,
      reason: cleanReason
    });

    res
      .status(201)
      .json({
        success: true,
        message: 'Correction request submitted to faculty.',
        data: correction
      });
  } catch (err) {
    next(err);
  }
};

exports.getCorrections = async (req, res, next) => {
  try {
    const query = req.user.role === 'student' ? { studentId: req.user.id } : {};
    if (req.query.status && ['Pending', 'Approved', 'Rejected'].includes(req.query.status)) {
      query.status = req.query.status;
    }

    const items = await AttendanceCorrection.find(query)
      .populate('studentId', 'name usn department semester section')
      .populate('subjectId', 'subjectCode subjectName')
      .populate('reviewedBy', 'name role')
      .sort({ createdAt: -1 })
      .limit(150);

    res.status(200).json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
};

exports.reviewCorrection = async (req, res, next) => {
  try {
    const { status, reviewRemarks } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: 'Review status must be Approved or Rejected.' });
    }

    const corr = await AttendanceCorrection.findById(req.params.id).populate(
      'studentId',
      'name usn email'
    );
    if (!corr)
      return res.status(404).json({ success: false, message: 'Correction request not found.' });

    corr.status = status;
    corr.reviewedBy = req.user._id;
    corr.reviewRemarks = asCleanString(reviewRemarks || '', 300);
    corr.reviewedAt = new Date();
    await corr.save();

    if (status === 'Approved') {
      const record = await AttendanceRecord.findById(corr.recordId);
      if (record) {
        record.changeHistory.push({
          previousStatus: record.status,
          newStatus: corr.requestedStatus,
          changedBy: req.user._id,
          changedByName: req.user.name,
          reason: `Correction approved: ${corr.reason}`,
          changedAt: new Date()
        });
        record.status = corr.requestedStatus;
        await record.save();
        await recalculateSessionCounts(record.sessionId);
      }
    }

    if (corr.studentId) {
      await sendNotification({
        recipientId: corr.studentId._id,
        recipientRole: 'student',
        recipientName: corr.studentId.name,
        recipientContact: corr.studentId.email,
        channels: ['inApp', 'email'],
        category: 'Correction',
        title: `Attendance Correction ${status}`,
        message: `Your correction request for ${corr.dateString} was ${status}.`
      });
    }

    res
      .status(200)
      .json({ success: true, message: `Correction ${status.toLowerCase()}.`, data: corr });
  } catch (err) {
    next(err);
  }
};
