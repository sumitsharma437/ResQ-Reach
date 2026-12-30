const mongoose = require('mongoose');

const syncLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  entityType: {
    type: String,
    enum: ['reliefCenter', 'notification', 'user'],
    required: true,
  },
  entityId: { type: mongoose.Schema.Types.Mixed, required: true },
  action: { type: String, required: true },
  changes: { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now },
  synced: { type: Boolean, default: false },
  syncedAt: Date,
  conflictData: mongoose.Schema.Types.Mixed,
}, {
  timestamps: true,
});

syncLogSchema.index({ userId: 1, synced: 1, timestamp: 1 });

module.exports = mongoose.model('SyncLog', syncLogSchema);
