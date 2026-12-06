const mongoose = require('mongoose');
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const env = require('./env');

// On Windows, Node.js querySrv occasionally fails with ECONNREFUSED on local loopback DNS.
if (env.MONGODB_URI.includes('mongodb+srv')) {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
  } catch (dnsErr) {}
}

let mongodInstance = null;

const connectDB = async () => {
  const uri = env.MONGODB_URI;
  const isAtlas = uri.includes('mongodb+srv') || uri.includes('mongodb.net');
  const maskedUri = uri.replace(/\/\/[^@]*@/, '//***:***@');

  if (env.NODE_ENV !== 'test') {
    console.log(`[MongoDB] Initiating connection to ${isAtlas ? 'MongoDB Atlas Cloud' : 'Local MongoDB'}: ${maskedUri}...`);
  }

  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: isAtlas ? 12000 : 4000,
      autoIndex: true,
      dbName: 'smart_attendance'
    });

    if (env.NODE_ENV !== 'test') {
      const hostName = conn.connection.host || 'MongoDB Host';
      const dbName = conn.connection.name || 'smart_attendance';
      console.log(`[MongoDB] Connected successfully (${hostName} | db: ${dbName})`);
    }
    return conn;
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      console.warn(`[MongoDB Notice] Primary connection failed (${err.message}).`);
    }

    // If primary URI was Atlas/remote, check if local MongoDB service is available on 127.0.0.1:27017
    const localUri = 'mongodb://127.0.0.1:27017/smart_attendance';
    if (uri !== localUri) {
      try {
        const localConn = await mongoose.connect(localUri, {
          serverSelectionTimeoutMS: 2500,
          autoIndex: true,
          dbName: 'smart_attendance'
        });
        if (env.NODE_ENV !== 'test') {
          console.log('[MongoDB] Connected to local MongoDB service (127.0.0.1:27017).');
        }
        return localConn;
      } catch (localErr) {
        // Proceed to embedded fallback below
      }
    }

    if (env.NODE_ENV !== 'test') {
      console.warn('[MongoDB Notice] Starting embedded MongoDB fallback...');
    }

    try {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      const instanceOpts = { dbName: 'smart_attendance' };

      // If MONGO_DATA_DIR is set (e.g., standalone installer), persist embedded DB to disk
      if (env.MONGO_DATA_DIR) {
        fs.mkdirSync(env.MONGO_DATA_DIR, { recursive: true });
        instanceOpts.dbPath = path.resolve(env.MONGO_DATA_DIR);
        instanceOpts.storageEngine = 'wiredTiger';
      }

      mongodInstance = await MongoMemoryServer.create({
        instance: instanceOpts,
        spawn: { timeout: 180000 }
      });

      const memoryUri = mongodInstance.getUri();
      const conn = await mongoose.connect(memoryUri, { autoIndex: true });

      if (env.NODE_ENV !== 'test') {
        console.log(`[MongoDB Fallback] Embedded MongoDB running (${env.MONGO_DATA_DIR ? 'persistent disk' : 'in-memory'}).`);
      }
      return conn;
    } catch (memErr) {
      // Retry pure in-memory without dbPath if wiredTiger lock/dbPath failed
      if (env.MONGO_DATA_DIR) {
        try {
          const { MongoMemoryServer } = require('mongodb-memory-server');
          mongodInstance = await MongoMemoryServer.create({
            instance: { dbName: 'smart_attendance' },
            spawn: { timeout: 180000 }
          });
          const conn = await mongoose.connect(mongodInstance.getUri(), { autoIndex: true });
          console.log('[MongoDB Fallback] Embedded in-memory MongoDB started.');
          return conn;
        } catch (retryErr) {
          console.error('[MongoDB Critical Error] Fallback failed:', retryErr.message);
        }
      }
      console.error('[MongoDB Critical Error] Failed to initialize database:', memErr.message);
      process.exit(1);
    }
  }
};

const disconnectDB = async () => {
  try {
    await mongoose.disconnect();
  } catch (e) {}
  if (mongodInstance) {
    try {
      await mongodInstance.stop();
    } catch (e) {}
    mongodInstance = null;
  }
};

module.exports = { connectDB, disconnectDB };
