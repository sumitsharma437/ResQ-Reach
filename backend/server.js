const mongoose = require('mongoose');
const config = require('./config/env');
const connectDB = require('./config/db');
const logger = require('./utils/logger');
const syncService = require('./services/syncService');
const { expireShelterReservations } = require('./controllers/shelterRequestController');
const EmergencyRequest = require('./models/EmergencyRequest');
const { createDatabaseConnectionManager } = require('./services/databaseConnectionManager');
const { localTestEnabled, prepareLocalTestAccounts } = require('./services/localTestAccounts');
const { app, server, wss } = require('./app');

let reservationExpiryInterval;
let syncInterval;
let expirationRunning = false;
let shuttingDown = false;

const checkExpiredReservations = async () => {
  if (expirationRunning || mongoose.connection.readyState !== 1) return;
  expirationRunning = true;
  try {
    await Promise.all([
      expireShelterReservations(),
      EmergencyRequest.clearExpiredPositions().catch(error => logger.error('Team position cleanup failed', error.name)),
    ]);
  } catch (error) {
    logger.error('Shelter reservation expiry check failed:', error.name);
  } finally {
    expirationRunning = false;
  }
};

const databaseConnectionManager = createDatabaseConnectionManager({
  connect: connectDB,
  onConnected: async () => {
    logger.info('MongoDB connection is ready.');
    await prepareLocalTestAccounts().catch((error) => {
      logger.error('Local test account setup failed:', error.name, error.code || '');
    });
    if (!reservationExpiryInterval) {
      void checkExpiredReservations();
      reservationExpiryInterval = setInterval(checkExpiredReservations, 60 * 1000);
    }
  },
  onError: (error) => logger.warn(`MongoDB connection unavailable; retrying: ${error.name}`),
});

server.listen(config.port, localTestEnabled() ? '127.0.0.1' : undefined, () => {
  logger.info(`ResQ-Reach backend listening on port ${config.port}`);
  logger.info(`Environment: ${config.nodeEnv}`);

  databaseConnectionManager.start();
  syncInterval = syncService.startPeriodicSync();
});

const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  databaseConnectionManager.stop();
  if (reservationExpiryInterval) clearInterval(reservationExpiryInterval);
  if (syncInterval) clearInterval(syncInterval);
  for (const socket of wss.clients) socket.terminate();
  wss.close();
  server.close(async () => {
    try {
      await mongoose.disconnect();
      logger.info('Backend shut down cleanly.');
    } catch (error) {
      logger.error('MongoDB shutdown failed:', error.name);
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, wss };
