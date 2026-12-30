const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema({
  kind: { type: String, enum: ['area', 'responder'], required: true },
  title: { type: String, required: true, maxlength: 120 },
  source: { type: String, required: true, maxlength: 250 },
  location: {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  radiusKm: { type: Number, min: 0.1, max: 250 },
  responder: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reportedBy: { type: mongoose.Schema.Types.ObjectId, required: true },
  closedBy: mongoose.Schema.Types.ObjectId,
  closedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
  audit: {
    type: [new mongoose.Schema({ action: String, actor: mongoose.Schema.Types.ObjectId, at: Date }, { _id: false })],
    select: false,
  },
}, { timestamps: true });

reportSchema.index({ kind: 1, closedAt: 1, expiresAt: 1 });
reportSchema.index({ location: '2dsphere' });
reportSchema.index({ responder: 1 }, { unique: true, partialFilterExpression: { kind: 'responder' } });

module.exports = mongoose.model('OperationsReport', reportSchema);
