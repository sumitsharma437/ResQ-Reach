const crypto = require('crypto');
const mongoose = require('mongoose');
const { RESOLUTION_OUTCOMES } = require('../services/emergencyRequestPolicy');

const requestHistorySchema = new mongoose.Schema({
  status: {
    type: String,
    enum: [
      'submitted',
      'acknowledged',
      'assigned',
      'accepted',
      'en_route',
      'arrived',
      'in_progress',
      'resolved',
      'cancelled',
      'rejected',
    ],
    required: true,
  },
  action: String,
  operation: String,
  fingerprint: String,
  team: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorRole: { type: String, enum: ['Public', 'Government', 'Relief_Staff', 'Guest', 'System'], required: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  at: { type: Date, default: Date.now },
}, { _id: false });

const emergencyRequestSchema = new mongoose.Schema({
  requestId: {
    type: String,
    unique: true,
    index: true,
    default: () => `RR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
  },
  idempotencyKey: { type: String, unique: true, sparse: true, select: false },
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  trackingTokenHash: { type: String, required: true, select: false },
  trackingExpiresAt: { type: Date, required: true, index: true },
  category: {
    type: String,
    enum: ['medical', 'trapped', 'flood', 'food', 'shelter', 'other'],
    required: true,
    index: true,
  },
  urgency: { type: String, enum: ['critical', 'high', 'normal'], required: true, index: true },
  affectedPeople: { type: Number, required: true, min: 1, max: 100, validate: Number.isInteger },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  contactName: { type: String, trim: true, maxlength: 100, default: '', select: false },
  contactPhone: { type: String, trim: true, maxlength: 40, default: '', select: false },
  location: {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (coordinates) => Array.isArray(coordinates)
          && coordinates.length === 2
          && coordinates.every(Number.isFinite)
          && coordinates[0] >= -180
          && coordinates[0] <= 180
          && coordinates[1] >= -90
          && coordinates[1] <= 90,
        message: 'location.coordinates must be [longitude, latitude]',
      },
    },
  },
  locationAccuracyMeters: { type: Number, min: 0, max: 100000, default: null },
  selectedCamp: { type: mongoose.Schema.Types.ObjectId, ref: 'ReliefCamp', default: null },
  shelterStay: { type: mongoose.Schema.Types.ObjectId, ref: 'ShelterRequest', default: null },
  assignedResponder: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  receivingCenter: {
    type: new mongoose.Schema({
      camp: { type: mongoose.Schema.Types.ObjectId, ref: 'ReliefCamp' },
      name: { type: String, required: true, trim: true },
    }, { _id: false }),
    default: null,
  },
  // A sparse unique slot also protects competing assignments on standalone MongoDB.
  assignmentSlot: { type: mongoose.Schema.Types.ObjectId, unique: true, sparse: true, select: false },
  teamFix: {
    type: new mongoose.Schema({
      coordinates: { type: [Number], required: true },
      accuracy: Number, at: Date, expiresAt: Date, actor: mongoose.Schema.Types.ObjectId,
    }, { _id: false }),
    select: false,
  },
  acknowledgedAt: Date,
  escalatedAt: Date,
  inProgressAt: Date,
  assignedAt: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  enRouteAt: { type: Date, default: null },
  arrivedAt: { type: Date, default: null },
  resolvedAt: { type: Date, default: null },
  resolution: {
    type: new mongoose.Schema({
      outcome: { type: String, enum: RESOLUTION_OUTCOMES, required: true },
      note: { type: String, trim: true, maxlength: 500, default: '' },
      recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    }, { _id: false }),
    default: null,
  },
  cancelledAt: { type: Date, default: null },
  requesterMarkedSafeAt: { type: Date, default: null },
  status: {
    type: String,
    enum: [
      'submitted',
      'acknowledged',
      'assigned',
      'accepted',
      'en_route',
      'arrived',
      'in_progress',
      'resolved',
      'cancelled',
      'rejected',
    ],
    default: 'submitted',
    index: true,
  },
  statusHistory: { type: [requestHistorySchema], default: [] },
  locationSharing: {
    tokenHash: { type: String, default: null, select: false },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    currentCoordinates: { type: [Number], default: undefined, select: false },
    lastUpdatedAt: { type: Date, default: null },
  },
}, { timestamps: true, optimisticConcurrency: true });

// History is appended together with the state change and version check. Refuse
// accidental rewrites by document saves or generic query updates.
function rejectHistoryEdits(changes) {
  for (const [operator, fields] of Object.entries(changes)) {
    if (operator === '$push') continue;
    if (operator.startsWith('statusHistory') || Object.keys(fields || {}).some(key => key === 'statusHistory' || key.startsWith('statusHistory.'))) {
      throw new Error('Incident history is append-only.');
    }
  }
}
emergencyRequestSchema.pre('save', function () {
  if (!this.isNew && this.isModified('statusHistory')) rejectHistoryEdits(this.$getChanges());
});
emergencyRequestSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], function () {
  rejectHistoryEdits(this.getUpdate());
});

emergencyRequestSchema.index({ location: '2dsphere' });
// A TTL index would delete the entire incident. Only remove the expired position.
emergencyRequestSchema.index({ 'teamFix.expiresAt': 1 }, { sparse: true });
emergencyRequestSchema.statics.clearExpiredPositions = function () {
  return this.updateMany({ 'teamFix.expiresAt': { $lte: new Date() } },
    { $unset: { teamFix: 1 } }, { timestamps: false });
};
emergencyRequestSchema.index({ status: 1, urgency: 1, createdAt: 1, _id: 1 });
emergencyRequestSchema.index({ updatedAt: -1 });
emergencyRequestSchema.index({ createdAt: -1, _id: -1 });
emergencyRequestSchema.index({ requester: 1, createdAt: -1 });
emergencyRequestSchema.index({ assignedResponder: 1, status: 1, updatedAt: -1 });
emergencyRequestSchema.index({ assignedResponder: 1, updatedAt: -1 });

module.exports = mongoose.model('EmergencyRequest', emergencyRequestSchema);
