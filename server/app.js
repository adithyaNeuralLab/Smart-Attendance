const express = require('express');
const path = require('path');
const swaggerUi = require('swagger-ui-express');

const env = require('./config/env');
const errorHandler = require('./middleware/errorHandler');
const { requestIdMiddleware, httpLogger } = require('./middleware/requestLogger');
const { brotliOrGzipCompression } = require('./middleware/compressionMiddleware');
const {
  securityHeaders,
  additionalHeaders,
  corsMiddleware,
  sanitizeInputs,
  apiLimiter
} = require('./middleware/security');
const { getLiveness, getReadiness } = require('./controllers/systemController');
const { createApiRouter } = require('./routes/apiV1Router');
const { buildOpenApiSpec } = require('./config/openapi');
const { AppError, ERROR_CODES } = require('./utils/AppError');

const app = express();

app.disable('x-powered-by');
app.set('etag', 'strong');
app.use(requestIdMiddleware);
app.use(brotliOrGzipCompression);
app.use(securityHeaders);
app.use(additionalHeaders);
app.use(corsMiddleware);

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));
app.use(sanitizeInputs);

app.use(httpLogger);

// Operational health & readiness probes (unversioned root endpoints)
app.get('/healthz', getLiveness);
app.get('/readyz', getReadiness);

// OpenAPI 3 documentation served with CSP-compatible self-hosted assets
if (env.ENABLE_API_DOCS) {
  const openApiSpec = buildOpenApiSpec();
  app.get('/api/docs/openapi.json', (req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.get('/api/docs', (req, res, next) => {
    if (!req.path.endsWith('/')) {
      return res.redirect(301, '/api/docs/');
    }
    return next();
  });
  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      explorer: false,
      customSiteTitle: 'Smart Attendance API v1 Documentation',
      swaggerOptions: {
        persistAuthorization: true
      }
    })
  );
}

// Static PWA & web frontend
const clientPath = process.env.CLIENT_STATIC_DIR
  ? path.resolve(process.env.CLIENT_STATIC_DIR)
  : path.join(__dirname, '../client');
app.use(
  express.static(clientPath, {
    etag: true,
    lastModified: true,
    maxAge: env.NODE_ENV === 'production' ? '1d' : 0
  })
);

// Canonical versioned API router (/api/v1)
const apiRouter = createApiRouter();
app.use('/api/v1', apiLimiter, apiRouter);

// Backwards-compatible legacy API alias (/api) with standard deprecation headers
if (env.ENABLE_LEGACY_API_ALIAS) {
  const legacyDeprecationMiddleware = (req, res, next) => {
    const successorPath = `/api/v1${req.url}`;
    res.setHeader('Deprecation', 'true');
    res.setHeader('Sunset', env.API_DEPRECATION_SUNSET);
    res.setHeader('Link', `<${successorPath}>; rel="successor-version"`);
    res.setHeader('X-API-Warn', 'Deprecated unversioned API path; migrate to /api/v1');
    next();
  };
  app.use('/api', legacyDeprecationMiddleware, apiLimiter, apiRouter);
}

app.get('*', (req, res, next) => {
  if (req.originalUrl.startsWith('/api')) {
    return next(AppError.fromDefinition(ERROR_CODES.ROUTE_NOT_FOUND));
  }
  res.sendFile(path.join(clientPath, 'index.html'));
});

app.use(errorHandler);

module.exports = app;
