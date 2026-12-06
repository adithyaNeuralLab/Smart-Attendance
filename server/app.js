const express = require('express');
const path = require('path');
const morgan = require('morgan');

const env = require('./config/env');
const errorHandler = require('./middleware/errorHandler');
const {
  securityHeaders,
  additionalHeaders,
  corsMiddleware,
  sanitizeInputs,
  apiLimiter
} = require('./middleware/security');

// Route imports
const authRoutes = require('./routes/authRoutes');
const studentRoutes = require('./routes/studentRoutes');
const teacherRoutes = require('./routes/teacherRoutes');
const subjectRoutes = require('./routes/subjectRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const reportRoutes = require('./routes/reportRoutes');
const leaveRoutes = require('./routes/leaveRoutes');
const auditRoutes = require('./routes/auditRoutes');

const app = express();

// Disable X-Powered-By header
app.disable('x-powered-by');

// Security headers, CORS, and input sanitization
app.use(securityHeaders);
app.use(additionalHeaders);
app.use(corsMiddleware);

// Body Parsers with strict size bounds
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Strip NoSQL operator injection & null bytes
app.use(sanitizeInputs);

// HTTP Request Logger
if (env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Serve Frontend Client Static Files (supports packaged standalone dir override)
const clientPath = process.env.CLIENT_STATIC_DIR
  ? path.resolve(process.env.CLIENT_STATIC_DIR)
  : path.join(__dirname, '../client');
app.use(express.static(clientPath));

// API Rate Limiter
app.use('/api', apiLimiter);

// API Health Check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'online',
    appName: 'Smart Attendance Monitoring and Analytics System',
    version: '2.0.0',
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/subjects', subjectRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/audit', auditRoutes);

// Catch-all for unmatched routes
app.get('*', (req, res) => {
  if (req.originalUrl.startsWith('/api')) {
    return res.status(404).json({ success: false, message: 'API route not found' });
  }
  res.sendFile(path.join(clientPath, 'index.html'));
});

// Centralized Error Handling
app.use(errorHandler);

module.exports = app;
