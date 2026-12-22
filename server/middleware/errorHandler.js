const env = require('../config/env');
const { AppError, ERROR_CODES } = require('../utils/AppError');
const { logger } = require('../utils/logger');

// Centralized Error Handling Middleware
const errorHandler = (err, req, res, _next) => {
  const requestId = req.id || null;
  const activeLogger = req.log || logger;

  // Handle explicit AppError instances
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      activeLogger.error({ err, requestId, code: err.code }, err.message);
    } else {
      activeLogger.warn({ requestId, code: err.code, status: err.statusCode }, err.message);
    }

    const message =
      err.statusCode === 500 && env.NODE_ENV === 'production'
        ? ERROR_CODES.INTERNAL_ERROR.defaultMessage
        : err.message;

    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      i18nKey: err.i18nKey,
      message,
      requestId,
      ...(err.details !== undefined ? { details: err.details } : {})
    });
  }

  const statusCode = err.statusCode || err.status || 500;
  let message = err.message || ERROR_CODES.INTERNAL_ERROR.defaultMessage;

  if (statusCode >= 500) {
    activeLogger.error({ err, requestId, method: req.method, url: req.originalUrl }, message);
  } else {
    activeLogger.warn({ requestId, method: req.method, url: req.originalUrl, statusCode }, message);
  }

  // CORS origin rejection
  if (err.message && err.message.startsWith('CORS policy:')) {
    return res.status(403).json({
      success: false,
      code: ERROR_CODES.CORS_FORBIDDEN.code,
      i18nKey: ERROR_CODES.CORS_FORBIDDEN.i18nKey,
      message: err.message,
      requestId
    });
  }

  // Malformed JSON payload
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      code: ERROR_CODES.INVALID_JSON.code,
      i18nKey: ERROR_CODES.INVALID_JSON.i18nKey,
      message: ERROR_CODES.INVALID_JSON.defaultMessage,
      requestId
    });
  }

  // Mongoose Bad ObjectId (CastError)
  if (err.name === 'CastError') {
    return res.status(404).json({
      success: false,
      code: ERROR_CODES.RESOURCE_NOT_FOUND.code,
      i18nKey: ERROR_CODES.RESOURCE_NOT_FOUND.i18nKey,
      message: `Resource not found with id '${err.value}'`,
      requestId
    });
  }

  // Mongoose Duplicate Key Error (E11000)
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    const val = err.keyValue ? err.keyValue[field] : '';
    return res.status(400).json({
      success: false,
      code: ERROR_CODES.DUPLICATE_RESOURCE.code,
      i18nKey: ERROR_CODES.DUPLICATE_RESOURCE.i18nKey,
      message: `Duplicate value '${val}' entered for ${field}. Must be unique.`,
      field,
      requestId
    });
  }

  // Mongoose Validation Error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((val) => val.message);
    return res.status(400).json({
      success: false,
      code: ERROR_CODES.VALIDATION_ERROR.code,
      i18nKey: ERROR_CODES.VALIDATION_ERROR.i18nKey,
      message: messages.join(', '),
      errors: messages,
      requestId
    });
  }

  // JWT Errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      code: ERROR_CODES.AUTH_TOKEN_INVALID.code,
      i18nKey: ERROR_CODES.AUTH_TOKEN_INVALID.i18nKey,
      message: ERROR_CODES.AUTH_TOKEN_INVALID.defaultMessage,
      requestId
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      code: ERROR_CODES.AUTH_TOKEN_EXPIRED.code,
      i18nKey: ERROR_CODES.AUTH_TOKEN_EXPIRED.i18nKey,
      message: ERROR_CODES.AUTH_TOKEN_EXPIRED.defaultMessage,
      requestId
    });
  }

  // Never leak stack traces or internal DB details in production
  if (statusCode === 500 && env.NODE_ENV === 'production') {
    message = ERROR_CODES.INTERNAL_ERROR.defaultMessage;
  }

  res.status(statusCode).json({
    success: false,
    code: statusCode >= 500 ? ERROR_CODES.INTERNAL_ERROR.code : ERROR_CODES.VALIDATION_ERROR.code,
    i18nKey:
      statusCode >= 500 ? ERROR_CODES.INTERNAL_ERROR.i18nKey : ERROR_CODES.VALIDATION_ERROR.i18nKey,
    message,
    requestId
  });
};

module.exports = errorHandler;
