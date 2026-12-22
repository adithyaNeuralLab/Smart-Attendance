const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: {
    code: 'VALIDATION_ERROR',
    status: 400,
    i18nKey: 'errors.validation.failed',
    defaultMessage: 'Request validation failed.'
  },
  INVALID_JSON: {
    code: 'INVALID_JSON',
    status: 400,
    i18nKey: 'errors.request.invalid_json',
    defaultMessage: 'Invalid JSON request payload.'
  },
  INVALID_ID: {
    code: 'INVALID_ID',
    status: 400,
    i18nKey: 'errors.request.invalid_id',
    defaultMessage: 'Invalid resource identifier format.'
  },
  DUPLICATE_RESOURCE: {
    code: 'DUPLICATE_RESOURCE',
    status: 400,
    i18nKey: 'errors.resource.duplicate',
    defaultMessage: 'A resource with the provided unique value already exists.'
  },
  AUTH_UNAUTHORIZED: {
    code: 'AUTH_UNAUTHORIZED',
    status: 401,
    i18nKey: 'errors.auth.unauthorized',
    defaultMessage: 'Not authorized. Please log in to access this resource.'
  },
  AUTH_TOKEN_INVALID: {
    code: 'AUTH_TOKEN_INVALID',
    status: 401,
    i18nKey: 'errors.auth.token_invalid',
    defaultMessage: 'Invalid authorization token.'
  },
  AUTH_TOKEN_EXPIRED: {
    code: 'AUTH_TOKEN_EXPIRED',
    status: 401,
    i18nKey: 'errors.auth.token_expired',
    defaultMessage: 'Authorization token has expired. Please log in again.'
  },
  AUTH_FORBIDDEN: {
    code: 'AUTH_FORBIDDEN',
    status: 403,
    i18nKey: 'errors.auth.forbidden',
    defaultMessage: 'Access denied. You do not have permission to perform this action.'
  },
  CORS_FORBIDDEN: {
    code: 'CORS_FORBIDDEN',
    status: 403,
    i18nKey: 'errors.security.cors_forbidden',
    defaultMessage: 'CORS policy: Origin not allowed'
  },
  RESOURCE_NOT_FOUND: {
    code: 'RESOURCE_NOT_FOUND',
    status: 404,
    i18nKey: 'errors.resource.not_found',
    defaultMessage: 'The requested resource was not found.'
  },
  ROUTE_NOT_FOUND: {
    code: 'ROUTE_NOT_FOUND',
    status: 404,
    i18nKey: 'errors.route.not_found',
    defaultMessage: 'API route not found'
  },
  CONFLICT: {
    code: 'CONFLICT',
    status: 409,
    i18nKey: 'errors.resource.conflict',
    defaultMessage: 'The request conflicts with the current resource state.'
  },
  RATE_LIMITED: {
    code: 'RATE_LIMITED',
    status: 429,
    i18nKey: 'errors.security.rate_limited',
    defaultMessage: 'Rate limit exceeded. Please slow down and try again shortly.'
  },
  INTERNAL_ERROR: {
    code: 'INTERNAL_ERROR',
    status: 500,
    i18nKey: 'errors.server.internal',
    defaultMessage: 'Internal Server Error'
  },
  SERVICE_UNAVAILABLE: {
    code: 'SERVICE_UNAVAILABLE',
    status: 503,
    i18nKey: 'errors.server.service_unavailable',
    defaultMessage: 'Service is temporarily unavailable.'
  }
});

class AppError extends Error {
  /**
   * @param {string} message Human-readable error message
   * @param {object} [options]
   * @param {string} [options.code] Machine-readable error code
   * @param {number} [options.status] HTTP status code
   * @param {number} [options.statusCode] Alias for HTTP status code
   * @param {string} [options.i18nKey] Localization lookup key
   * @param {*} [options.details] Optional structured validation/error details
   * @param {Error} [options.cause] Underlying error cause
   */
  constructor(message, options = {}) {
    const resolvedStatus = options.status || options.statusCode || 500;
    const resolvedCode = options.code || ERROR_CODES.INTERNAL_ERROR.code;
    const resolvedI18nKey = options.i18nKey || ERROR_CODES.INTERNAL_ERROR.i18nKey;

    super(message || ERROR_CODES.INTERNAL_ERROR.defaultMessage);
    this.name = 'AppError';
    this.code = resolvedCode;
    this.status = resolvedStatus;
    this.statusCode = resolvedStatus;
    this.i18nKey = resolvedI18nKey;
    this.isOperational = true;

    if (options.details !== undefined) {
      this.details = options.details;
    }
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }

    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    const payload = {
      success: false,
      code: this.code,
      i18nKey: this.i18nKey,
      message: this.message
    };
    if (this.details !== undefined) {
      payload.details = this.details;
    }
    return payload;
  }

  static fromDefinition(definition, messageOverride, details) {
    const def = definition || ERROR_CODES.INTERNAL_ERROR;
    return new AppError(messageOverride || def.defaultMessage, {
      code: def.code,
      status: def.status,
      i18nKey: def.i18nKey,
      details
    });
  }

  static badRequest(
    message,
    details,
    code = ERROR_CODES.VALIDATION_ERROR.code,
    i18nKey = ERROR_CODES.VALIDATION_ERROR.i18nKey
  ) {
    return new AppError(message || ERROR_CODES.VALIDATION_ERROR.defaultMessage, {
      code,
      status: 400,
      i18nKey,
      details
    });
  }

  static unauthorized(
    message,
    code = ERROR_CODES.AUTH_UNAUTHORIZED.code,
    i18nKey = ERROR_CODES.AUTH_UNAUTHORIZED.i18nKey
  ) {
    return new AppError(message || ERROR_CODES.AUTH_UNAUTHORIZED.defaultMessage, {
      code,
      status: 401,
      i18nKey
    });
  }

  static forbidden(
    message,
    code = ERROR_CODES.AUTH_FORBIDDEN.code,
    i18nKey = ERROR_CODES.AUTH_FORBIDDEN.i18nKey
  ) {
    return new AppError(message || ERROR_CODES.AUTH_FORBIDDEN.defaultMessage, {
      code,
      status: 403,
      i18nKey
    });
  }

  static notFound(
    message,
    code = ERROR_CODES.RESOURCE_NOT_FOUND.code,
    i18nKey = ERROR_CODES.RESOURCE_NOT_FOUND.i18nKey
  ) {
    return new AppError(message || ERROR_CODES.RESOURCE_NOT_FOUND.defaultMessage, {
      code,
      status: 404,
      i18nKey
    });
  }

  static conflict(message, details) {
    return AppError.fromDefinition(ERROR_CODES.CONFLICT, message, details);
  }

  static rateLimited(message) {
    return AppError.fromDefinition(ERROR_CODES.RATE_LIMITED, message);
  }

  static serviceUnavailable(message, details) {
    return AppError.fromDefinition(ERROR_CODES.SERVICE_UNAVAILABLE, message, details);
  }

  static internal(message, cause) {
    return new AppError(message || ERROR_CODES.INTERNAL_ERROR.defaultMessage, {
      code: ERROR_CODES.INTERNAL_ERROR.code,
      status: 500,
      i18nKey: ERROR_CODES.INTERNAL_ERROR.i18nKey,
      cause
    });
  }
}

module.exports = {
  AppError,
  ERROR_CODES
};
