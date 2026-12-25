const crypto = require('crypto');
const env = require('../config/env');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const Campus = require('../models/Campus');
const FaceEmbedding = require('../models/FaceEmbedding');
const LivenessChallenge = require('../models/LivenessChallenge');
const BiometricCheckin = require('../models/BiometricCheckin');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const { isValidObjectId, asCleanString } = require('../middleware/validate');
const { generateRandomToken, sha256Hex } = require('../utils/cryptoSecurity');
const {
  containsRawImagePayload,
  normalizeEmbedding,
  computeCosineSimilarity,
  similarityToConfidence,
  averageEnrollmentFrames,
  encryptFaceEmbedding,
  decryptFaceEmbedding
} = require('../utils/faceEmbedding');
const { ensureSubjectAccess, toDateString } = require('./attendanceController');
const { recordAudit } = require('../utils/auditLogger');
const { invalidateAttendanceCaches } = require('../services/cacheService');
const eventBus = require('../utils/eventBus');
const { AppError } = require('../utils/AppError');

const LIVENESS_TYPES = ['blink', 'turn_left', 'turn_right', 'smile'];
const LIVENESS_LABELS = {
  blink: 'Blink both eyes clearly',
  turn_left: 'Turn your head slightly to the left',
  turn_right: 'Turn your head slightly to the right',
  smile: 'Smile naturally at the camera'
};

function assertNoRawImages(req) {
  if (containsRawImagePayload(req.body)) {
    throw AppError.badRequest(
      'Raw image data is strictly forbidden. Compute 128-D face embeddings on-device in the browser.',
      undefined,
      'RAW_IMAGE_FORBIDDEN'
    );
  }
}

async function resolveCampusFaceConfig(campusId = null) {
  const campus = campusId
    ? await Campus.findById(campusId).lean()
    : await Campus.findOne({ active: true }).lean();
  const cfg = (campus && campus.faceMatchConfig) || {};
  return {
    campusId: campus ? campus._id : null,
    campusName: campus ? campus.name : 'Default Campus',
    matchThreshold: cfg.matchThreshold ?? env.FACE_MATCH_DEFAULT_THRESHOLD,
    reviewThreshold: cfg.reviewThreshold ?? env.FACE_REVIEW_DEFAULT_THRESHOLD,
    maxRetryAttempts: cfg.maxRetryAttempts ?? 3,
    minLightingScore: cfg.minLightingScore ?? 30,
    requireLiveness: cfg.requireLiveness !== false
  };
}

async function markBiometricAttendancePresent({
  subject,
  dateString,
  studentId,
  userId,
  confidenceScore,
  remarks
}) {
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
      markedBy: userId || subject.teacherId || studentId,
      markingMode: 'Biometric',
      remarks: 'On-Device Face Biometric Session'
    });
  }

  await AttendanceRecord.findOneAndUpdate(
    { sessionId: session._id, studentId },
    {
      $set: {
        subjectId: subject._id,
        date: session.date,
        dateString,
        status: 'Present',
        markingMethod: 'Biometric',
        remarks: remarks || `On-device face verified (${confidenceScore}%)`,
        markedAt: new Date()
      }
    },
    { upsert: true, runValidators: true }
  );

  const counts = await AttendanceRecord.aggregate([
    { $match: { sessionId: session._id } },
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
  await AttendanceSession.findByIdAndUpdate(session._id, {
    totalStudents: total,
    presentCount: present,
    absentCount: absent,
    leaveCount: leave
  });
  await invalidateAttendanceCaches();
  eventBus.broadcast('attendance_updated', {
    sessionId: session._id,
    subjectCode: subject.subjectCode,
    dateString,
    total,
    present,
    absent,
    leave
  });
  return session;
}

/**
 * Atomically consume a single-use, non-expired liveness challenge token.
 */
async function consumeLivenessChallenge({ token, expectedMode, studentId, livenessResult }) {
  const cleanToken = asCleanString(token, 128);
  if (!cleanToken) {
    throw AppError.badRequest(
      'A valid livenessToken is required.',
      undefined,
      'LIVENESS_TOKEN_REQUIRED'
    );
  }

  const now = new Date();
  const query = { token: cleanToken, used: false, expiresAt: { $gt: now } };
  if (expectedMode) query.mode = expectedMode;
  if (studentId && expectedMode === 'student') query.studentId = studentId;

  const consumed = await LivenessChallenge.findOneAndUpdate(
    query,
    { $set: { used: true, usedAt: now } },
    { returnDocument: 'after' }
  );

  if (!consumed) {
    const existing = await LivenessChallenge.findOne({ token: cleanToken }).lean();
    if (!existing) {
      throw AppError.forbidden('Unknown liveness challenge token.', 'LIVENESS_TOKEN_INVALID');
    }
    if (existing.used) {
      throw AppError.forbidden(
        'Liveness challenge token was already used (single-use only).',
        'LIVENESS_TOKEN_REUSED'
      );
    }
    if (existing.expiresAt <= now) {
      throw new AppError('Liveness challenge token has expired. Request a new challenge.', {
        code: 'LIVENESS_TOKEN_EXPIRED',
        status: 410,
        i18nKey: 'errors.biometric.liveness_expired'
      });
    }
    throw AppError.forbidden(
      'Liveness challenge token does not match this account or mode.',
      'LIVENESS_TOKEN_MISMATCH'
    );
  }

  if (
    !livenessResult ||
    livenessResult.passed !== true ||
    asCleanString(livenessResult.challengeType, 30) !== consumed.challengeType
  ) {
    throw AppError.forbidden(
      `Liveness challenge '${consumed.challengeType}' was not passed. Please try again or use QR/RFID fallback.`,
      'LIVENESS_FAILED'
    );
  }

  return consumed;
}

// 1. GET /api/v1/biometric/privacy — Student Privacy Dashboard
exports.getStudentPrivacyDashboard = async (req, res, next) => {
  try {
    const [student, embeddingMeta, recentCheckins, campusCfg] = await Promise.all([
      Student.findById(req.user.id)
        .select('name usn email department semester section campusId biometricConsent')
        .lean(),
      FaceEmbedding.findOne({ studentId: req.user.id })
        .select('dimensions frameCount modelVersion qualityMetrics enrolledAt updatedAt')
        .lean(),
      BiometricCheckin.find({ studentId: req.user.id })
        .populate('subjectId', 'subjectCode subjectName')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      resolveCampusFaceConfig(req.user.campusId || null)
    ]);

    if (!student) {
      return next(AppError.notFound('Student account not found.'));
    }

    res.status(200).json({
      success: true,
      data: {
        student: {
          name: student.name,
          usn: student.usn,
          department: student.department,
          semester: student.semester,
          section: student.section
        },
        consent: {
          consented: Boolean(student.biometricConsent?.consented),
          consentedAt: student.biometricConsent?.consentedAt || null,
          revokedAt: student.biometricConsent?.revokedAt || null,
          enrolled: Boolean(embeddingMeta && student.biometricConsent?.enrolled),
          enrolledAt: embeddingMeta?.enrolledAt || null,
          accessibilityExempt: Boolean(student.biometricConsent?.accessibilityExempt),
          accessibilityReason: student.biometricConsent?.accessibilityReason || ''
        },
        dataHeld: {
          rawImagesStored: 0,
          storageFormat: embeddingMeta
            ? 'AES-256-GCM encrypted 128-D float embedding (per-student salt)'
            : 'None',
          dimensions: embeddingMeta ? embeddingMeta.dimensions : 0,
          frameCount: embeddingMeta ? embeddingMeta.frameCount : 0,
          modelVersion: embeddingMeta ? embeddingMeta.modelVersion : null,
          qualityMetrics: embeddingMeta ? embeddingMeta.qualityMetrics : null
        },
        campusPolicy: campusCfg,
        recentCheckins
      }
    });
  } catch (err) {
    next(err);
  }
};

// 2. POST /api/v1/biometric/consent — Grant / Revoke Consent & Accessibility Exemption
exports.updateConsentAndAccessibility = async (req, res, next) => {
  try {
    assertNoRawImages(req);
    const hasConsentField = req.body.consented !== undefined;
    const consented = hasConsentField ? Boolean(req.body.consented) : undefined;
    const hasAccessField = req.body.accessibilityExempt !== undefined;
    const accessibilityExempt = hasAccessField ? Boolean(req.body.accessibilityExempt) : undefined;
    const accessibilityReason = asCleanString(req.body.accessibilityReason || '', 200);

    const student = await Student.findById(req.user.id);
    if (!student) return next(AppError.notFound('Student not found.'));

    if (!student.biometricConsent) student.biometricConsent = {};

    if (hasAccessField) {
      student.biometricConsent.accessibilityExempt = accessibilityExempt;
      student.biometricConsent.accessibilityReason = accessibilityExempt ? accessibilityReason : '';
    }

    let deletedEmbedding = false;
    if (hasConsentField) {
      if (consented) {
        student.biometricConsent.consented = true;
        student.biometricConsent.consentedAt = new Date();
        student.biometricConsent.revokedAt = null;
        student.biometricConsent.method = 'Face';
      } else {
        // Immediate revocation deletes encrypted embedding from database
        const delRes = await FaceEmbedding.deleteOne({ studentId: student._id });
        deletedEmbedding = delRes.deletedCount > 0;
        student.biometricConsent.consented = false;
        student.biometricConsent.revokedAt = new Date();
        student.biometricConsent.method = 'None';
        student.biometricConsent.enrolled = false;
        student.biometricConsent.enrolledAt = null;
        student.biometricConsent.frameCount = 0;
        student.biometricConsent.faceDescriptorHash = '';
      }
    }

    await student.save();

    await recordAudit({
      req,
      action: consented === false ? 'BIOMETRIC_CONSENT_REVOKED' : 'BIOMETRIC_CONSENT_UPDATED',
      targetType: 'Student',
      targetId: student._id,
      details: `Biometric consent=${student.biometricConsent.consented}, accessibilityExempt=${student.biometricConsent.accessibilityExempt}, deletedEmbedding=${deletedEmbedding}`
    });

    res.status(200).json({
      success: true,
      message:
        consented === false
          ? 'Biometric consent revoked and encrypted face embedding permanently deleted.'
          : 'Biometric privacy preferences updated.',
      deletedEmbedding,
      biometricConsent: student.biometricConsent
    });
  } catch (err) {
    next(err);
  }
};

// 3. POST /api/v1/biometric/enroll — Enroll 3-5 On-Device Face Embeddings (Encrypted AES-256-GCM)
exports.enrollFaceEmbedding = async (req, res, next) => {
  try {
    assertNoRawImages(req);

    const student = await Student.findById(req.user.id);
    if (!student) return next(AppError.notFound('Student not found.'));

    if (!student.biometricConsent?.consented) {
      return next(
        AppError.forbidden(
          'Explicit biometric consent is required before enrolling face embeddings.',
          'BIOMETRIC_CONSENT_REQUIRED'
        )
      );
    }

    const campusCfg = await resolveCampusFaceConfig(student.campusId || null);
    const { embeddings, qualityMetrics = {}, modelVersion = 'face-api-128d-v1' } = req.body;

    if (
      qualityMetrics.avgBrightness !== undefined &&
      qualityMetrics.avgBrightness !== null &&
      Number(qualityMetrics.avgBrightness) < campusCfg.minLightingScore
    ) {
      return next(
        AppError.badRequest(
          `Lighting score (${qualityMetrics.avgBrightness}) is below campus minimum (${campusCfg.minLightingScore}). Move to better lighting or use QR/RFID.`,
          { minLightingScore: campusCfg.minLightingScore },
          'POOR_LIGHTING_QUALITY'
        )
      );
    }

    const averaged = averageEnrollmentFrames(embeddings);
    if (!averaged.ok) {
      return next(AppError.badRequest(averaged.reason, undefined, 'INVALID_EMBEDDING_FRAMES'));
    }

    const encrypted = encryptFaceEmbedding(student._id, averaged.centroid);

    const doc = await FaceEmbedding.findOneAndUpdate(
      { studentId: student._id },
      {
        $set: {
          campusId: student.campusId || null,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          salt: encrypted.salt,
          dimensions: averaged.centroid.length,
          frameCount: averaged.frameCount,
          modelVersion: asCleanString(modelVersion, 60) || 'face-api-128d-v1',
          qualityMetrics: {
            avgBrightness:
              qualityMetrics.avgBrightness !== undefined
                ? Number(qualityMetrics.avgBrightness)
                : null,
            avgSharpness:
              qualityMetrics.avgSharpness !== undefined
                ? Number(qualityMetrics.avgSharpness)
                : null,
            frameConsistency: averaged.frameConsistency
          },
          enrolledAt: new Date()
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    student.biometricConsent.enrolled = true;
    student.biometricConsent.enrolledAt = doc.enrolledAt;
    student.biometricConsent.frameCount = doc.frameCount;
    student.biometricConsent.method = 'Face';
    student.biometricConsent.faceDescriptorHash = sha256Hex(encrypted.salt);
    await student.save();

    await recordAudit({
      req,
      action: 'FACE_EMBEDDING_ENROLLED',
      targetType: 'FaceEmbedding',
      targetId: doc._id,
      details: `Enrolled encrypted 128-D embedding (${doc.frameCount} frames, consistency=${averaged.frameConsistency}) for ${student.usn}; 0 raw images stored`
    });

    res.status(201).json({
      success: true,
      message: `Face enrolled using ${doc.frameCount} on-device frames (encrypted AES-256-GCM; zero raw images stored).`,
      data: {
        enrolled: true,
        dimensions: doc.dimensions,
        frameCount: doc.frameCount,
        frameConsistency: averaged.frameConsistency,
        modelVersion: doc.modelVersion,
        enrolledAt: doc.enrolledAt
      }
    });
  } catch (err) {
    next(err);
  }
};

// 4. DELETE /api/v1/biometric/enrollment — Immediately Delete Stored Encrypted Embedding
exports.deleteFaceEnrollment = async (req, res, next) => {
  try {
    const delRes = await FaceEmbedding.deleteOne({ studentId: req.user.id });
    await Student.findByIdAndUpdate(req.user.id, {
      $set: {
        'biometricConsent.enrolled': false,
        'biometricConsent.enrolledAt': null,
        'biometricConsent.frameCount': 0,
        'biometricConsent.faceDescriptorHash': '',
        'biometricConsent.revokedAt': new Date()
      }
    });

    await recordAudit({
      req,
      action: 'FACE_EMBEDDING_DELETED',
      targetType: 'Student',
      targetId: req.user.id,
      details: `Deleted face embedding for ${req.user.usn || req.user.id} (removed=${delRes.deletedCount})`
    });

    res.status(200).json({
      success: true,
      message: 'Encrypted face embedding deleted immediately.',
      deleted: delRes.deletedCount > 0
    });
  } catch (err) {
    next(err);
  }
};

// 5. POST /api/v1/biometric/liveness/challenge — Single-Use Expiring Random Challenge
exports.issueLivenessChallenge = async (req, res, next) => {
  try {
    const isStaff = req.user.role !== 'student';
    const mode = isStaff && req.body?.mode === 'kiosk' ? 'kiosk' : isStaff ? 'kiosk' : 'student';
    const challengeType = LIVENESS_TYPES[crypto.randomInt(0, LIVENESS_TYPES.length)];
    const token = generateRandomToken(24);
    const ttlSec = env.LIVENESS_CHALLENGE_TTL_SEC;
    const expiresAt = new Date(Date.now() + ttlSec * 1000);

    await LivenessChallenge.create({
      token,
      studentId: req.user.role === 'student' ? req.user.id : null,
      issuedBy: req.user._id || req.user.id,
      campusId: req.user.campusId || null,
      challengeType,
      mode,
      used: false,
      expiresAt
    });

    res.status(201).json({
      success: true,
      data: {
        livenessToken: token,
        challengeType,
        instruction: LIVENESS_LABELS[challengeType],
        mode,
        expiresAt,
        ttlSeconds: ttlSec
      }
    });
  } catch (err) {
    next(err);
  }
};

// 6. POST /api/v1/biometric/checkin — Student On-Device Face Matching Check-In
exports.faceMatchCheckin = async (req, res, next) => {
  try {
    assertNoRawImages(req);

    const {
      subjectId,
      date,
      embedding,
      livenessToken,
      livenessResult,
      lightingScore,
      attemptNumber = 1
    } = req.body;
    if (!subjectId || !isValidObjectId(String(subjectId))) {
      return next(AppError.badRequest('Valid subjectId is required.'));
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return next(AppError.notFound('Subject not found.'));

    const student = await Student.findById(req.user.id);
    if (!student || !student.biometricConsent?.consented) {
      return next(
        AppError.forbidden(
          'Biometric consent is required. Grant consent in Privacy Dashboard or use QR/RFID fallback.',
          'BIOMETRIC_CONSENT_REQUIRED'
        )
      );
    }

    const storedEmbedding = await FaceEmbedding.findOne({ studentId: student._id }).lean();
    if (!storedEmbedding || !student.biometricConsent.enrolled) {
      return next(
        AppError.forbidden(
          'No active face enrollment found (embedding may have been revoked). Enroll again or use QR/RFID.',
          'FACE_NOT_ENROLLED'
        )
      );
    }

    const campusCfg = await resolveCampusFaceConfig(subject.campusId || student.campusId || null);

    if (Number(attemptNumber) > campusCfg.maxRetryAttempts) {
      return res.status(429).json({
        success: false,
        code: 'RETRY_LIMIT_EXCEEDED',
        fallbackModes: ['QR', 'RFID', 'Manual'],
        message: `Face check-in retry limit (${campusCfg.maxRetryAttempts}) reached. Please switch to QR or RFID check-in.`
      });
    }

    if (
      lightingScore !== undefined &&
      lightingScore !== null &&
      Number(lightingScore) < campusCfg.minLightingScore
    ) {
      return res.status(400).json({
        success: false,
        code: 'POOR_LIGHTING_QUALITY',
        fallbackModes: ['QR', 'RFID'],
        message: `Lighting too low (${lightingScore} < ${campusCfg.minLightingScore}). Adjust lighting or use QR/RFID fallback.`
      });
    }

    const liveVec = normalizeEmbedding(embedding);
    if (!liveVec) {
      return next(AppError.badRequest('Valid 128-D numeric face embedding array is required.'));
    }

    let consumedLiveness = null;
    if (campusCfg.requireLiveness) {
      consumedLiveness = await consumeLivenessChallenge({
        token: livenessToken,
        expectedMode: 'student',
        studentId: student._id,
        livenessResult
      });
    }

    const enrolledVec = decryptFaceEmbedding(student._id, storedEmbedding);
    const cosSim = computeCosineSimilarity(liveVec, enrolledVec);
    const confidenceScore = similarityToConfidence(cosSim);
    const dateString = toDateString(date || new Date());

    if (confidenceScore < campusCfg.reviewThreshold) {
      return res.status(403).json({
        success: false,
        code: 'FACE_MATCH_FAILED',
        confidenceScore,
        matchThreshold: campusCfg.matchThreshold,
        fallbackModes: ['QR', 'RFID'],
        message: `Face verification confidence (${confidenceScore}%) is below threshold. Retry or fall back to QR/RFID.`
      });
    }

    const autoVerified = confidenceScore >= campusCfg.matchThreshold;
    const status = autoVerified ? 'Verified' : 'Pending';

    const checkin = await BiometricCheckin.create({
      studentId: student._id,
      subjectId: subject._id,
      campusId: subject.campusId || student.campusId || null,
      dateString,
      mode: 'Face',
      confidenceScore,
      matchThresholdUsed: campusCfg.matchThreshold,
      livenessChallengeType: consumedLiveness ? consumedLiveness.challengeType : '',
      livenessVerified: Boolean(consumedLiveness),
      autoVerified,
      kioskMode: false,
      consentVerified: true,
      snapshotDigest: sha256Hex(`${student.usn}:${dateString}:${confidenceScore}:${Date.now()}`),
      status,
      remarks: autoVerified
        ? `On-device face auto-verified (${confidenceScore}% >= ${campusCfg.matchThreshold}%)`
        : `Low confidence (${confidenceScore}% < ${campusCfg.matchThreshold}%) — routed to faculty verification queue`
    });

    if (autoVerified) {
      await markBiometricAttendancePresent({
        subject,
        dateString,
        studentId: student._id,
        userId: subject.teacherId || student._id,
        confidenceScore,
        remarks: `On-device face auto-verified (${confidenceScore}%)`
      });
    }

    await recordAudit({
      req,
      action: autoVerified ? 'BIOMETRIC_AUTO_VERIFIED' : 'BIOMETRIC_QUEUED_LOW_CONFIDENCE',
      targetType: 'BiometricCheckin',
      targetId: checkin._id,
      details: `${student.usn} face check-in for ${subject.subjectCode}: confidence=${confidenceScore}% (threshold=${campusCfg.matchThreshold}%, status=${status})`
    });

    res.status(autoVerified ? 200 : 202).json({
      success: true,
      autoVerified,
      routedToFacultyQueue: !autoVerified,
      confidenceScore,
      matchThreshold: campusCfg.matchThreshold,
      message: autoVerified
        ? `Attendance marked Present for ${subject.subjectCode} (${confidenceScore}% match).`
        : `Check-in captured (${confidenceScore}% confidence) and routed to faculty verification queue.`,
      data: checkin
    });
  } catch (err) {
    next(err);
  }
};

// 7. POST /api/v1/biometric/kiosk/checkin — Classroom Tablet Face Kiosk Mode (1:1 or 1:N)
exports.kioskFaceCheckin = async (req, res, next) => {
  try {
    assertNoRawImages(req);

    const {
      subjectId,
      date,
      usn = '',
      embedding,
      livenessToken,
      livenessResult,
      lightingScore
    } = req.body;
    if (!subjectId || !isValidObjectId(String(subjectId))) {
      return next(AppError.badRequest('Valid subjectId is required.'));
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return next(AppError.notFound('Subject not found.'));

    const dateString = toDateString(date || new Date());
    if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
      return next(AppError.forbidden('Not authorized to run kiosk for this subject.'));
    }

    const campusCfg = await resolveCampusFaceConfig(subject.campusId || req.user.campusId || null);

    if (
      lightingScore !== undefined &&
      lightingScore !== null &&
      Number(lightingScore) < campusCfg.minLightingScore
    ) {
      return res.status(400).json({
        success: false,
        code: 'POOR_LIGHTING_QUALITY',
        fallbackModes: ['QR', 'RFID'],
        message: `Classroom lighting too low (${lightingScore} < ${campusCfg.minLightingScore}). Adjust tablet angle or use RFID/QR.`
      });
    }

    const liveVec = normalizeEmbedding(embedding);
    if (!liveVec) {
      return next(AppError.badRequest('Valid 128-D numeric face embedding array is required.'));
    }

    let consumedLiveness = null;
    if (campusCfg.requireLiveness) {
      consumedLiveness = await consumeLivenessChallenge({
        token: livenessToken,
        expectedMode: 'kiosk',
        studentId: null,
        livenessResult
      });
    }

    // Candidate consenting enrolled students in this subject's section (and campus scope)
    const studentQuery = {
      department: subject.department,
      semester: subject.semester,
      section: subject.section,
      'biometricConsent.consented': true,
      'biometricConsent.enrolled': true
    };
    if (subject.campusId) studentQuery.campusId = subject.campusId;
    if (usn && String(usn).trim()) {
      studentQuery.usn = asCleanString(usn, 40).toUpperCase();
    }

    const candidates = await Student.find(studentQuery).select('_id name usn campusId').lean();
    if (candidates.length === 0) {
      return res.status(404).json({
        success: false,
        code: 'NO_ENROLLED_CANDIDATES',
        fallbackModes: ['QR', 'RFID'],
        message:
          'No consenting enrolled students matched for this section. Use QR or RFID fallback.'
      });
    }

    const candidateMap = new Map(candidates.map((c) => [String(c._id), c]));
    const storedEmbeddings = await FaceEmbedding.find({
      studentId: { $in: candidates.map((c) => c._id) }
    }).lean();

    let bestMatch = null;
    for (const embDoc of storedEmbeddings) {
      try {
        const enrolledVec = decryptFaceEmbedding(embDoc.studentId, embDoc);
        const sim = computeCosineSimilarity(liveVec, enrolledVec);
        const conf = similarityToConfidence(sim);
        if (!bestMatch || conf > bestMatch.confidenceScore) {
          bestMatch = {
            student: candidateMap.get(String(embDoc.studentId)),
            confidenceScore: conf
          };
        }
      } catch (_decErr) {}
    }

    if (!bestMatch || !bestMatch.student || bestMatch.confidenceScore < campusCfg.reviewThreshold) {
      return res.status(403).json({
        success: false,
        code: 'FACE_MATCH_FAILED',
        confidenceScore: bestMatch ? bestMatch.confidenceScore : 0,
        fallbackModes: ['QR', 'RFID'],
        message: 'Face did not match an enrolled student. Please try again or use QR/RFID.'
      });
    }

    const matchedStudent = bestMatch.student;
    const confidenceScore = bestMatch.confidenceScore;
    const autoVerified = confidenceScore >= campusCfg.matchThreshold;
    const status = autoVerified ? 'Verified' : 'Pending';

    const checkin = await BiometricCheckin.create({
      studentId: matchedStudent._id,
      subjectId: subject._id,
      campusId: subject.campusId || matchedStudent.campusId || null,
      dateString,
      mode: 'Face',
      confidenceScore,
      matchThresholdUsed: campusCfg.matchThreshold,
      livenessChallengeType: consumedLiveness ? consumedLiveness.challengeType : '',
      livenessVerified: Boolean(consumedLiveness),
      autoVerified,
      kioskMode: true,
      consentVerified: true,
      snapshotDigest: sha256Hex(
        `kiosk:${matchedStudent.usn}:${dateString}:${confidenceScore}:${Date.now()}`
      ),
      status,
      verifiedBy: autoVerified ? req.user._id : null,
      remarks: autoVerified
        ? `Classroom Face Kiosk auto-verified (${confidenceScore}%)`
        : `Classroom Face Kiosk low confidence (${confidenceScore}%) — routed to faculty queue`
    });

    if (autoVerified) {
      await markBiometricAttendancePresent({
        subject,
        dateString,
        studentId: matchedStudent._id,
        userId: req.user._id,
        confidenceScore,
        remarks: `Classroom Face Kiosk verified (${confidenceScore}%)`
      });
    }

    await recordAudit({
      req,
      action: autoVerified ? 'KIOSK_FACE_VERIFIED' : 'KIOSK_FACE_QUEUED',
      targetType: 'BiometricCheckin',
      targetId: checkin._id,
      details: `Kiosk check-in for ${matchedStudent.usn} (${subject.subjectCode}): confidence=${confidenceScore}%, status=${status}`
    });

    res.status(autoVerified ? 200 : 202).json({
      success: true,
      autoVerified,
      routedToFacultyQueue: !autoVerified,
      confidenceScore,
      student: {
        id: matchedStudent._id,
        name: matchedStudent.name,
        usn: matchedStudent.usn
      },
      message: autoVerified
        ? `Checked in: ${matchedStudent.name} (${matchedStudent.usn}) — ${confidenceScore}%`
        : `Queued for faculty review: ${matchedStudent.name} (${matchedStudent.usn}) — ${confidenceScore}%`,
      data: checkin
    });
  } catch (err) {
    next(err);
  }
};

// 8. POST /api/v1/biometric/kiosk/offline-sync — Sync Offline Kiosk Embeddings (Zero Raw Images)
exports.syncOfflineKioskCheckins = async (req, res, next) => {
  try {
    assertNoRawImages(req);
    const items = Array.isArray(req.body.checkins) ? req.body.checkins : [];
    if (items.length === 0) {
      return next(AppError.badRequest('Provide a non-empty array of offline kiosk checkins.'));
    }

    const synced = [];
    const failed = [];

    for (const item of items.slice(0, 100)) {
      try {
        const {
          subjectId,
          date,
          usn = '',
          embedding,
          livenessPassed = true,
          challengeType = 'blink'
        } = item || {};
        if (!subjectId || !isValidObjectId(String(subjectId))) {
          failed.push({ usn, reason: 'Invalid subjectId' });
          continue;
        }
        const liveVec = normalizeEmbedding(embedding);
        if (!liveVec || !livenessPassed) {
          failed.push({ usn, reason: 'Invalid embedding or liveness not passed' });
          continue;
        }
        const subject = await Subject.findById(subjectId);
        if (!subject) {
          failed.push({ usn, reason: 'Subject not found' });
          continue;
        }
        const dateString = toDateString(date || new Date());
        if (!(await ensureSubjectAccess(req.user, subject, dateString))) {
          failed.push({ usn, reason: 'Unauthorized subject' });
          continue;
        }

        const campusCfg = await resolveCampusFaceConfig(
          subject.campusId || req.user.campusId || null
        );
        const studentQuery = {
          department: subject.department,
          semester: subject.semester,
          section: subject.section,
          'biometricConsent.consented': true,
          'biometricConsent.enrolled': true
        };
        if (usn) studentQuery.usn = asCleanString(usn, 40).toUpperCase();

        const candidates = await Student.find(studentQuery).select('_id name usn campusId').lean();
        const embDocs = await FaceEmbedding.find({
          studentId: { $in: candidates.map((c) => c._id) }
        }).lean();
        const candMap = new Map(candidates.map((c) => [String(c._id), c]));

        let best = null;
        for (const doc of embDocs) {
          try {
            const vec = decryptFaceEmbedding(doc.studentId, doc);
            const conf = similarityToConfidence(computeCosineSimilarity(liveVec, vec));
            if (!best || conf > best.confidenceScore) {
              best = { student: candMap.get(String(doc.studentId)), confidenceScore: conf };
            }
          } catch (_e) {}
        }

        if (!best || !best.student || best.confidenceScore < campusCfg.reviewThreshold) {
          failed.push({ usn, reason: 'No matching enrolled student' });
          continue;
        }

        const autoVerified = best.confidenceScore >= campusCfg.matchThreshold;
        const checkin = await BiometricCheckin.create({
          studentId: best.student._id,
          subjectId: subject._id,
          campusId: subject.campusId || best.student.campusId || null,
          dateString,
          mode: 'Face',
          confidenceScore: best.confidenceScore,
          matchThresholdUsed: campusCfg.matchThreshold,
          livenessChallengeType: asCleanString(challengeType, 30),
          livenessVerified: true,
          autoVerified,
          kioskMode: true,
          consentVerified: true,
          status: autoVerified ? 'Verified' : 'Pending',
          verifiedBy: autoVerified ? req.user._id : null,
          remarks: 'Synced from Offline Face Kiosk'
        });

        if (autoVerified) {
          await markBiometricAttendancePresent({
            subject,
            dateString,
            studentId: best.student._id,
            userId: req.user._id,
            confidenceScore: best.confidenceScore,
            remarks: `Offline Face Kiosk verified (${best.confidenceScore}%)`
          });
        }

        synced.push({
          checkinId: checkin._id,
          usn: best.student.usn,
          confidenceScore: best.confidenceScore,
          autoVerified
        });
      } catch (e) {
        failed.push({ usn: item?.usn || '', reason: e.message });
      }
    }

    res.status(200).json({
      success: true,
      message: `Synced ${synced.length} offline kiosk check-in(s); ${failed.length} skipped.`,
      synced,
      failed
    });
  } catch (err) {
    next(err);
  }
};

// 9. GET /api/v1/biometric/config — Per-Campus Face Matching Config
exports.getBiometricConfig = async (req, res, next) => {
  try {
    const campusId =
      req.query.campusId && isValidObjectId(String(req.query.campusId))
        ? req.query.campusId
        : req.user.campusId || null;
    const cfg = await resolveCampusFaceConfig(campusId);
    res.status(200).json({ success: true, data: cfg });
  } catch (err) {
    next(err);
  }
};

// 10. PUT /api/v1/biometric/config — HoD/Admin Configure Per-Campus Face Threshold
exports.updateBiometricConfig = async (req, res, next) => {
  try {
    const targetCampusId =
      req.body.campusId && isValidObjectId(String(req.body.campusId))
        ? req.body.campusId
        : req.user.campusId || null;

    const campus = targetCampusId
      ? await Campus.findById(targetCampusId)
      : await Campus.findOne({ active: true });

    if (!campus) {
      return next(AppError.notFound('Target campus not found.'));
    }

    if (!campus.faceMatchConfig) campus.faceMatchConfig = {};

    if (req.body.matchThreshold !== undefined) {
      const v = Number(req.body.matchThreshold);
      if (Number.isNaN(v) || v < 50 || v > 98) {
        return next(AppError.badRequest('matchThreshold must be between 50 and 98.'));
      }
      campus.faceMatchConfig.matchThreshold = v;
    }
    if (req.body.reviewThreshold !== undefined) {
      const v = Number(req.body.reviewThreshold);
      if (Number.isNaN(v) || v < 30 || v > 95) {
        return next(AppError.badRequest('reviewThreshold must be between 30 and 95.'));
      }
      campus.faceMatchConfig.reviewThreshold = v;
    }
    if (req.body.maxRetryAttempts !== undefined) {
      const v = Number(req.body.maxRetryAttempts);
      if (Number.isNaN(v) || v < 1 || v > 10) {
        return next(AppError.badRequest('maxRetryAttempts must be between 1 and 10.'));
      }
      campus.faceMatchConfig.maxRetryAttempts = v;
    }
    if (req.body.minLightingScore !== undefined) {
      const v = Number(req.body.minLightingScore);
      if (Number.isNaN(v) || v < 0 || v > 100) {
        return next(AppError.badRequest('minLightingScore must be between 0 and 100.'));
      }
      campus.faceMatchConfig.minLightingScore = v;
    }
    if (req.body.requireLiveness !== undefined) {
      campus.faceMatchConfig.requireLiveness = Boolean(req.body.requireLiveness);
    }

    if (campus.faceMatchConfig.reviewThreshold > campus.faceMatchConfig.matchThreshold) {
      return next(AppError.badRequest('reviewThreshold cannot exceed matchThreshold.'));
    }

    await campus.save();

    await recordAudit({
      req,
      action: 'BIOMETRIC_CONFIG_UPDATED',
      targetType: 'Campus',
      targetId: campus._id,
      details: `Updated campus ${campus.code} faceMatchConfig: matchThreshold=${campus.faceMatchConfig.matchThreshold}, reviewThreshold=${campus.faceMatchConfig.reviewThreshold}`
    });

    res.status(200).json({
      success: true,
      message: `Face biometric matching thresholds updated for ${campus.name}.`,
      data: {
        campusId: campus._id,
        campusName: campus.name,
        ...campus.faceMatchConfig.toObject()
      }
    });
  } catch (err) {
    next(err);
  }
};
