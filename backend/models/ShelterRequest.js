const crypto = require('crypto');
const mongoose = require('mongoose');

const shelterHistorySchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['requested', 'approved', 'waitlisted', 'rejected', 'cancelled', 'checked_in', 'checked_out', 'expired'],
    required: true,
  },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorRole: { type: String, enum: ['Public', 'Government', 'Relief_Staff', 'Guest', 'System'], required: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  at: { type: Date, default: Date.now },
}, { _id: false });

const shelterRequestSchema = new mongoose.Schema({
  requestId: {
    type: String,
    unique: true,
    index: true,
    default: () => `SHEL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
  },
  idempotencyKey: { type: String, unique: true, sparse: true, select: false },
  trackingTokenHash: { type: String, required: true, select: false },
  trackingExpiresAt: { type: Date, required: true, index: true },
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  assistanceRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'EmergencyRequest', unique: true, sparse: true },
  camp: { type: mongoose.Schema.Types.ObjectId, ref: 'ReliefCamp', required: true, index: true },
  familySize: { type: Number, required: true, min: 1, max: 100, validate: Number.isInteger },
  contactName: { type: String, trim: true, maxlength: 100, default: '', select: false },
  contactPhone: { type: String, trim: true, maxlength: 40, default: '', select: false },
  status: {
    type: String,
    enum: ['requested', 'approving', 'approved', 'waitlisted', 'rejected', 'cancelled', 'checked_in', 'checked_out', 'expired'],
    default: 'requested',
    index: true,
  },
  reservationExpiresAt: { type: Date, default: null, index: true },
  approvedAt: { type: Date, default: null },
  checkedInAt: { type: Date, default: null },
  plannedDepartureAt: { type: Date, default: null },
  checkoutNotifiedAt: { type: Date, default: null, index: true },
  checkoutNotifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  checkedOutAt: { type: Date, default: null },
  supplyIssues: {
    type: [new mongoose.Schema({
      resource: { type: String, enum: ['food', 'water', 'medicine'], required: true },
      quantity: { type: Number, required: true, min: 1 },
      unit: { type: String, default: null },
      issuedAt: { type: Date, required: true },
      issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      operationId: { type: String, required: true },
    }, { _id: false })],
    default: [],
    select: false,
  },
  statusHistory: { type: [shelterHistorySchema], default: [] },
}, { timestamps: true });

shelterRequestSchema.index({ camp: 1, status: 1, createdAt: 1 });
shelterRequestSchema.index({ requester: 1, createdAt: -1 });

module.exports = mongoose.model('ShelterRequest', shelterRequestSchema);
