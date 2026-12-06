const mongoose = require('mongoose');

/**
 * Escape special regex characters to prevent ReDoS and regex errors
 */
const escapeRegex = (str) => {
  if (typeof str !== 'string') return '';
  return str.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/**
 * Check whether a value is a strict valid MongoDB ObjectId string
 */
const isValidObjectId = (id) => {
  if (!id || typeof id !== 'string') return false;
  return mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === id;
};

/**
 * Express middleware to validate an ObjectId route parameter
 */
const validateObjectIdParam = (paramName = 'id') => (req, res, next) => {
  const val = req.params[paramName];
  if (!isValidObjectId(val)) {
    return res.status(400).json({
      success: false,
      message: `Invalid identifier format for '${paramName}'.`
    });
  }
  next();
};

/**
 * Validate YYYY-MM-DD date string strictly
 */
const isValidDateString = (dateStr) => {
  if (typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/**
 * Safely coerce a string field, returning empty string if non-string
 */
const asCleanString = (val, maxLength = 250) => {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLength);
};

/**
 * Validate password complexity (minimum 6 chars, non-empty string)
 */
const validatePassword = (password, minLen = 6) => {
  if (typeof password !== 'string') {
    return 'Password must be a valid text string.';
  }
  if (password.length < minLen) {
    return `Password must be at least ${minLen} characters long.`;
  }
  if (password.length > 128) {
    return 'Password cannot exceed 128 characters.';
  }
  return null;
};

const VALID_ATTENDANCE_STATUSES = new Set(['Present', 'Absent', 'Leave']);

module.exports = {
  escapeRegex,
  isValidObjectId,
  validateObjectIdParam,
  isValidDateString,
  asCleanString,
  validatePassword,
  VALID_ATTENDANCE_STATUSES
};
