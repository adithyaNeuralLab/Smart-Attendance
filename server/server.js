const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const User = require('./models/User');
const { seedData } = require('./scripts/seed');

const startServer = async (options = {}) => {
  const port = options.port || env.PORT;
  await connectDB();

  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      console.log('[Startup] Fresh database detected. Auto-seeding initial college demo data...');
      await seedData(false);
    }
  } catch (seedErr) {
    console.warn('[Startup Notice] Auto-seed check finished:', seedErr.message);
  }

  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      console.log('====================================================');
      console.log('Smart Academic Attendance & Student Monitoring Ecosystem v3.0.0');
      console.log(`URL: http://localhost:${port}`);
      console.log(`Environment: ${env.NODE_ENV}`);
      console.log('====================================================');
      resolve();
    });
  });

  process.on('unhandledRejection', (err) => {
    console.error('UNHANDLED REJECTION! Shutting down gracefully...', err);
    server.close(() => {
      disconnectDB().finally(() => process.exit(1));
    });
  });

  const handleShutdown = async (signal) => {
    console.log(`\nReceived ${signal}. Gracefully stopping server...`);
    server.close(async () => {
      await disconnectDB();
      console.log('Database disconnected and server closed cleanly.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  return server;
};

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
