const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { authLimiter } = require('../middleware/security');
const { validateObjectIdParam } = require('../middleware/validate');
const ctrl = require('../controllers/webauthnController');

// Public Passkey Login endpoints (rate-limited with authLimiter)
router.post('/login/options', authLimiter, ctrl.getAuthenticationOptions);
router.post('/login/verify', authLimiter, ctrl.verifyAuthentication);

// Authenticated Passkey Registration & Device Management
router.use(protect);
router.post('/register/options', ctrl.getRegistrationOptions);
router.post('/register/verify', ctrl.verifyRegistration);
router.get('/credentials', ctrl.listMyCredentials);
router.delete('/credentials/:id', validateObjectIdParam('id'), ctrl.deleteMyCredential);

module.exports = router;
