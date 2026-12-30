const syncService = require('../services/syncService');
const SyncLog = require('../models/SyncLog');

// Middleware to handle offline sync requests
const handleOfflineSync = async (req, res, next) => {
  try {
    // Check if this is an offline sync request
    if (req.headers['x-offline-sync'] === 'true') {
      const { offlineUpdates } = req.body;
      
      if (offlineUpdates && Array.isArray(offlineUpdates)) {
        // Process offline updates
        for (const update of offlineUpdates) {
          await new SyncLog({
            userId: req.user._id,
            entityType: update.entityType,
            entityId: update.entityId,
            action: update.action,
            changes: update.changes,
            timestamp: new Date(update.timestamp),
            synced: false
          }).save();
        }

        // Trigger sync process
        const syncResult = await syncService.syncQueuedUpdates(req.user._id);
        
        req.syncResult = syncResult;
      }
    }

    next();
  } catch (error) {
    console.error('Offline sync middleware error:', error.name);
    next(error);
  }
};

// Middleware to add sync metadata to responses
const addSyncMetadata = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = data => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return json(data);
    const payload = typeof data.toJSON === 'function' ? data.toJSON() : data;
    return json({ ...payload, syncMetadata: {
      timestamp: new Date().toISOString(),
      isOnline: syncService.isOnline,
      syncResult: req.syncResult || null,
    } });
  };
  next();
};

module.exports = {
  handleOfflineSync,
  addSyncMetadata
};
