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
const attendanceModeRoutes = require('./routes/attendanceModeRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const reportRoutes = require('./routes/reportRoutes');
const leaveRoutes = require('./routes/leaveRoutes');
const auditRoutes = require('./routes/auditRoutes');
const timetableRoutes = require('./routes/timetableRoutes');
const insightsRoutes = require('./routes/insightsRoutes');
const governanceRoutes = require('./routes/governanceRoutes');
const parentRoutes = require('./routes/parentRoutes');
const notificationRoutes = require('./routes/notificationRoutes');

const app = express();

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(additionalHeaders);
app.use(corsMiddleware);

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));
app.use(sanitizeInputs);

if (env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

const clientPath = process.env.CLIENT_STATIC_DIR
  ? path.resolve(process.env.CLIENT_STATIC_DIR)
  : path.join(__dirname, '../client');
app.use(express.static(clientPath));

app.use('/api', apiLimiter);

app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'online',
    appName: 'Smart Attendance Monitoring and Analytics System',
    version: '3.0.0',
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/subjects', subjectRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/attendance-modes', attendanceModeRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/timetable', timetableRoutes);
app.use('/api/insights', insightsRoutes);
app.use('/api/governance', governanceRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/realtime', notificationRoutes);

app.get('*', (req, res) => {
  if (req.originalUrl.startsWith('/api')) {
    return res.status(404).json({ success: false, message: 'API route not found' });
  }
  res.sendFile(path.join(clientPath, 'index.html'));
});

app.use(errorHandler);

module.exports = app;
