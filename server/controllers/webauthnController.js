const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} = require('@simplewebauthn/server');
const env = require('../config/env');
const User = require('../models/User');
const Student = require('../models/Student');
const Credential = require('../models/Credential');
const UserSession = require('../models/UserSession');
const { AppError } = require('../utils/AppError');
const { asCleanString } = require('../middleware/validate');
const { sha256Hex, generateRandomToken } = require('../utils/cryptoSecurity');
const { recordAudit } = require('../utils/auditLogger');

// Ephemeral single-use challenge store (5-minute TTL)
const challengeStore = new Map();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function storeChallenge(challenge, meta) {
  const challengeId = crypto.randomBytes(16).toString('hex');
  challengeStore.set(challengeId, {
    challenge,
    ...meta,
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });
  // Opportunistic sweep of expired challenges
  const now = Date.now();
  for (const [k, v] of challengeStore.entries()) {
    if (v.expiresAt < now) challengeStore.delete(k);
  }
  return challengeId;
}

function consumeChallenge(challengeId) {
  const entry = challengeStore.get(challengeId);
  if (!entry) return null;
  challengeStore.delete(challengeId);
  if (entry.expiresAt < Date.now()) return null;
  return entry;
}

function resolveRpContext(req) {
  const originHeader = req.headers.origin;
  let origin = env.WEBAUTHN_ORIGIN;
  let rpID = env.WEBAUTHN_RP_ID;

  if (originHeader && /^https?:\/\/[^/\s]+$/i.test(originHeader)) {
    try {
      const parsed = new URL(originHeader);
      origin = parsed.origin;
      rpID = parsed.hostname;
    } catch (_err) {}
  } else if (req.headers.host) {
    const hostOnly = String(req.headers.host).split(':')[0];
    if (hostOnly === '127.0.0.1' || hostOnly === 'localhost') {
      rpID = hostOnly;
      origin = `${req.protocol}://${req.headers.host}`;
    }
  }
  return { rpName: env.WEBAUTHN_RP_NAME, rpID, origin };
}

async function issueTokensForAccount({ req, account, userModel }) {
  const isStudent = userModel === 'Student';
  const payload = isStudent
    ? {
        id: account._id,
        role: 'student',
        name: account.name,
        usn: account.usn,
        email: account.email
      }
    : {
        id: account._id,
        role: account.role,
        name: account.name,
        email: account.email,
        department: account.department
      };

  const token = jwt.sign(payload, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRE
  });
  const refreshToken = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await UserSession.create({
    userId: account._id,
    userModel,
    role: isStudent ? 'student' : account.role,
    refreshTokenHash: sha256Hex(refreshToken),
    deviceLabel: String(req.headers['user-agent'] || 'WebAuthn Passkey').slice(0, 120),
    ipAddress: req.ip || '',
    expiresAt
  });

  const user = isStudent
    ? {
        id: account._id,
        name: account.name,
        usn: account.usn,
        email: account.email,
        department: account.department,
        semester: account.semester,
        section: account.section,
        campusId: account.campusId,
        role: 'student'
      }
    : {
        id: account._id,
        name: account.name,
        email: account.email,
        role: account.role,
        department: account.department,
        campusId: account.campusId
      };

  return { token, refreshToken, user };
}

// 1. POST /api/v1/webauthn/register/options (Authenticated)
exports.getRegistrationOptions = async (req, res, next) => {
  try {
    if (!env.ENABLE_WEBAUTHN) {
      return next(AppError.forbidden('WebAuthn / Passkey login is disabled by configuration.'));
    }
    const userId = req.user.id || req.user._id;
    const userModel = req.user.role === 'student' ? 'Student' : 'User';
    const existing = await Credential.find({ userId, userModel }).lean();
    const { rpName, rpID, origin } = resolveRpContext(req);

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: req.user.usn || req.user.email || String(userId),
      userDisplayName: req.user.name || 'Academic User',
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({
        id: c.credentialID,
        transports: c.transports || []
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred'
      }
    });

    const challengeId = storeChallenge(options.challenge, {
      purpose: 'registration',
      userId: String(userId),
      userModel,
      userRole: req.user.role,
      campusId: req.user.campusId || null,
      rpID,
      origin
    });

    res.status(200).json({
      success: true,
      data: { challengeId, options }
    });
  } catch (err) {
    next(err);
  }
};

// 2. POST /api/v1/webauthn/register/verify (Authenticated)
exports.verifyRegistration = async (req, res, next) => {
  try {
    const { challengeId, response, deviceName } = req.body || {};
    if (!challengeId || !response) {
      return next(
        AppError.badRequest('challengeId and WebAuthn attestation response are required.')
      );
    }

    const stored = consumeChallenge(String(challengeId));
    const userId = String(req.user.id || req.user._id);
    if (!stored || stored.purpose !== 'registration' || stored.userId !== userId) {
      return next(AppError.badRequest('Registration challenge is invalid or expired.'));
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: stored.challenge,
      expectedOrigin: stored.origin,
      expectedRPID: stored.rpID,
      requireUserVerification: false
    });

    if (!verification.verified || !verification.registrationInfo) {
      return next(AppError.badRequest('Passkey registration verification failed.'));
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const credDoc = await Credential.create({
      userId: req.user.id || req.user._id,
      userModel: stored.userModel,
      userRole: stored.userRole,
      campusId: stored.campusId,
      credentialID: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter || 0,
      transports: Array.isArray(response.response?.transports) ? response.response.transports : [],
      deviceType: credentialDeviceType === 'multiDevice' ? 'multiDevice' : 'singleDevice',
      backedUp: Boolean(credentialBackedUp),
      deviceName: asCleanString(deviceName || 'Passkey Authenticator', 100)
    });

    await recordAudit({
      req,
      action: 'PASSKEY_REGISTERED',
      targetType: stored.userModel,
      targetId: req.user.id || req.user._id,
      details: `Registered WebAuthn passkey '${credDoc.deviceName}' (${credDoc.deviceType})`
    });

    res.status(201).json({
      success: true,
      message: 'Passkey registered successfully. You can still recover access via 2FA/Email OTP.',
      data: {
        _id: credDoc._id,
        credentialID: credDoc.credentialID,
        deviceName: credDoc.deviceName,
        deviceType: credDoc.deviceType,
        backedUp: credDoc.backedUp,
        createdAt: credDoc.createdAt
      }
    });
  } catch (err) {
    if (err.message && /expected|challenge|origin|rpid|verification/i.test(err.message)) {
      return next(AppError.badRequest(`Passkey registration rejected: ${err.message}`));
    }
    next(err);
  }
};

// 3. GET /api/v1/webauthn/credentials (Authenticated)
exports.listMyCredentials = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const userModel = req.user.role === 'student' ? 'Student' : 'User';
    const creds = await Credential.find({ userId, userModel })
      .select(
        '_id credentialID deviceName deviceType backedUp transports counter lastUsedAt createdAt'
      )
      .sort({ createdAt: -1 })
      .lean();
    res.status(200).json({ success: true, count: creds.length, data: creds });
  } catch (err) {
    next(err);
  }
};

// 4. DELETE /api/v1/webauthn/credentials/:id (Authenticated)
exports.deleteMyCredential = async (req, res, next) => {
  try {
    const userId = req.user.id || req.user._id;
    const userModel = req.user.role === 'student' ? 'Student' : 'User';
    const deleted = await Credential.findOneAndDelete({
      _id: req.params.id,
      userId,
      userModel
    });
    if (!deleted) return next(AppError.notFound('Passkey credential not found.'));

    await recordAudit({
      req,
      action: 'PASSKEY_REVOKED',
      targetType: userModel,
      targetId: userId,
      details: `Revoked passkey '${deleted.deviceName}'`
    });
    res.status(200).json({ success: true, message: 'Passkey removed.' });
  } catch (err) {
    next(err);
  }
};

// 5. POST /api/v1/webauthn/login/options (Public)
exports.getAuthenticationOptions = async (req, res, next) => {
  try {
    if (!env.ENABLE_WEBAUTHN) {
      return next(AppError.forbidden('WebAuthn / Passkey login is disabled by configuration.'));
    }

    const identifier = asCleanString(req.body?.identifier || '', 150);
    const { rpID, origin } = resolveRpContext(req);
    let allowCredentials = [];
    let accountId = null;
    let userModel = null;

    if (identifier) {
      const user = await User.findOne({ email: identifier.toLowerCase() }).select('_id').lean();
      if (user) {
        accountId = user._id;
        userModel = 'User';
      } else {
        const student = await Student.findOne({
          $or: [{ usn: identifier.toUpperCase() }, { email: identifier.toLowerCase() }]
        })
          .select('_id')
          .lean();
        if (student) {
          accountId = student._id;
          userModel = 'Student';
        }
      }

      if (accountId) {
        const creds = await Credential.find({ userId: accountId, userModel }).lean();
        allowCredentials = creds.map((c) => ({
          id: c.credentialID,
          transports: c.transports || []
        }));
      }
    }

    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials
    });

    const challengeId = storeChallenge(options.challenge, {
      purpose: 'authentication',
      accountId: accountId ? String(accountId) : null,
      userModel,
      rpID,
      origin
    });

    res.status(200).json({
      success: true,
      data: { challengeId, options }
    });
  } catch (err) {
    next(err);
  }
};

// 6. POST /api/v1/webauthn/login/verify (Public)
exports.verifyAuthentication = async (req, res, next) => {
  try {
    const { challengeId, response } = req.body || {};
    if (!challengeId || !response || !response.id) {
      return next(AppError.badRequest('challengeId and WebAuthn assertion response are required.'));
    }

    const stored = consumeChallenge(String(challengeId));
    if (!stored || stored.purpose !== 'authentication') {
      return next(AppError.unauthorized('Authentication challenge is invalid or expired.'));
    }

    const cred = await Credential.findOne({ credentialID: String(response.id) });
    if (!cred) {
      return next(AppError.unauthorized('Passkey credential not recognized.'));
    }
    if (stored.accountId && String(cred.userId) !== stored.accountId) {
      return next(AppError.unauthorized('Passkey does not belong to this account.'));
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: stored.challenge,
      expectedOrigin: stored.origin,
      expectedRPID: stored.rpID,
      requireUserVerification: false,
      credential: {
        id: cred.credentialID,
        publicKey: new Uint8Array(cred.publicKey),
        counter: cred.counter,
        transports: cred.transports || []
      }
    });

    if (!verification.verified) {
      return next(AppError.unauthorized('Passkey signature verification failed.'));
    }

    // Update monotonic signature counter (replay defence)
    cred.counter = verification.authenticationInfo.newCounter;
    cred.lastUsedAt = new Date();
    await cred.save();

    const account =
      cred.userModel === 'Student'
        ? await Student.findById(cred.userId).select('-passwordHash')
        : await User.findById(cred.userId).select('-passwordHash');
    if (!account) {
      return next(AppError.unauthorized('Account associated with passkey no longer exists.'));
    }

    const { token, refreshToken, user } = await issueTokensForAccount({
      req,
      account,
      userModel: cred.userModel
    });

    await recordAudit({
      req,
      actor: {
        _id: account._id,
        role: user.role,
        name: account.name,
        email: account.email,
        usn: account.usn
      },
      action: 'PASSKEY_LOGIN',
      targetType: cred.userModel,
      targetId: account._id,
      details: `Authenticated via WebAuthn passkey '${cred.deviceName}' (counter=${cred.counter})`
    });

    res.status(200).json({
      success: true,
      message: 'Signed in with Passkey.',
      token,
      refreshToken,
      user
    });
  } catch (err) {
    if (err.message && /counter|challenge|origin|rpid|signature|verification/i.test(err.message)) {
      return next(AppError.unauthorized(`Passkey login rejected: ${err.message}`));
    }
    next(err);
  }
};
