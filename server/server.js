const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const { logger } = require('./utils/logger');
const { initCache, shutdownCache } = require('./services/cacheService');
const { initJobQueue, shutdownJobQueue } = require('./services/jobQueue');
const { registerAllJobProcessors } = require('./services/jobProcessors');
const { startScheduler, stopScheduler } = require('./services/cronScheduler');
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

  registerAllJobProcessors();
  const [cacheInfo, queueInfo] = await Promise.all([initCache(), initJobQueue()]);
  const schedulerInfo = await startScheduler();

  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(port, host, () => {
      logger.info(
        {
          host,
          port,
          url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`,
          docsUrl: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/api/docs/`,
          environment: env.NODE_ENV,
          jobQueueDriver: queueInfo.driver,
          cacheDriver: cacheInfo.driver,
          cronActiveCount: schedulerInfo.activeCount
        },
        'Smart Academic Attendance & Student Monitoring Ecosystem v3.0.0 started'
      );
      resolve();
    });
  });

  const gracefulCleanup = async () => {
    stopScheduler();
    await Promise.allSettled([shutdownJobQueue(), shutdownCache()]);
    await disconnectDB();
  };

  process.on('unhandledRejection', (err) => {
    logger.fatal({ err }, 'UNHANDLED REJECTION! Shutting down gracefully...');
    server.close(() => {
      gracefulCleanup().finally(() => process.exit(1));
    });
  });

  const handleShutdown = async (signal) => {
    logger.info({ signal }, 'Gracefully stopping server...');
    server.close(async () => {
      await gracefulCleanup();
      logger.info('Background workers, cache, database, and server closed cleanly.');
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
