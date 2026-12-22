const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const { logger } = require('./utils/logger');
const User = require('./models/User');
const { seedData } = require('./scripts/seed');

const startServer = async (options = {}) => {
  const port = options.port || env.PORT;
  const host = options.host || env.HOST;
  await connectDB();

  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      logger.info('Fresh database detected. Auto-seeding initial college demo data...');
      await seedData(false);
    }
  } catch (seedErr) {
    logger.warn({ err: seedErr }, 'Auto-seed check completed with notice');
  }

  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(port, host, () => {
      logger.info(
        {
          host,
          port,
          url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`,
          docsUrl: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/api/docs/`,
          environment: env.NODE_ENV
        },
        'Smart Academic Attendance & Student Monitoring Ecosystem v3.0.0 started'
      );
      resolve();
    });
  });

  process.on('unhandledRejection', (err) => {
    logger.fatal({ err }, 'UNHANDLED REJECTION! Shutting down gracefully...');
    server.close(() => {
      disconnectDB().finally(() => process.exit(1));
    });
  });

  const handleShutdown = async (signal) => {
    logger.info({ signal }, 'Gracefully stopping server...');
    server.close(async () => {
      await disconnectDB();
      logger.info('Database disconnected and server closed cleanly.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  return server;
};

if (require.main === module) {
  startServer().catch((err) => {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  });
}

module.exports = { startServer };
