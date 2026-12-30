const mongoose = require('mongoose');

const resourceSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['available', 'limited', 'unavailable', 'unknown'],
    default: 'unknown',
  },
  quantity: {
    type: Number,
    min: 0,
    default: null,
  },
  unit: {
    type: String,
    trim: true,
    maxlength: 30,
    default: null,
  },
  updatedAt: {
    type: Date,
    default: null,
  },
  dailyUse: { type: Number, min: 0, default: null },
  storageCapacity: { type: Number, min: 0, default: null },
}, { _id: false });

const reliefCampSchema = new mongoose.Schema({
  campId: {
    type: String,
    unique: true,
    index: true,
    default: () => `CAMP-${new mongoose.Types.ObjectId().toString()}`,
  },
  name: { type: String, required: true, trim: true, maxlength: 160 },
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
  address: { type: String, required: true, trim: true, maxlength: 500 },
  contact: {
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  },
  capacity: {
    total: { type: Number, required: true, min: 0, validate: Number.isInteger },
    available: { type: Number, required: true, min: 0, validate: Number.isInteger },
    reserved: { type: Number, min: 0, validate: Number.isInteger, default: 0 },
  },
  admissionAllocations: {
    food: { type: Number, min: 0, validate: Number.isSafeInteger },
    water: { type: Number, min: 0, validate: Number.isSafeInteger },
    medicine: { type: Number, min: 0, validate: Number.isSafeInteger },
  },
  resources: {
    food: { type: resourceSchema, default: () => ({}) },
    water: { type: resourceSchema, default: () => ({}) },
    medicine: { type: resourceSchema, default: () => ({}) },
    shelter: { type: resourceSchema, default: () => ({}) },
  },
  power: {
    status: { type: String, enum: ['available', 'limited', 'unavailable', 'unknown'], default: 'unknown' },
    backupHours: { type: Number, min: 0, default: null },
    updatedAt: { type: Date, default: null },
  },
  operationalStatus: {
    type: String,
    enum: ['open', 'closed', 'unknown'],
    default: 'unknown',
    index: true,
  },
  verificationStatus: {
    type: String,
    enum: ['unverified', 'pending', 'verified', 'rejected'],
    default: 'unverified',
    index: true,
  },
  verification: {
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  source: {
    provider: { type: String, required: true, trim: true, maxlength: 100, default: 'manual' },
    recordId: { type: String, trim: true, maxlength: 200, default: null },
    url: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  governmentAudit: {
    type: [new mongoose.Schema({ actor: mongoose.Schema.Types.ObjectId, at: Date, fields: [String] }, { _id: false })],
    default: undefined,
    select: false,
  },
  lastUpdated: { type: Date, default: Date.now, index: true },
}, { timestamps: true });

reliefCampSchema.index({ location: '2dsphere' });
reliefCampSchema.index(
  { 'source.provider': 1, 'source.recordId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'source.recordId': { $type: 'string' } },
  },
);
reliefCampSchema.index({
  verificationStatus: 1,
  operationalStatus: 1,
  lastUpdated: -1,
});

reliefCampSchema.pre('validate', function validateCapacity() {
  if (this.capacity?.available > this.capacity?.total) {
    this.invalidate('capacity.available', 'Available capacity cannot exceed total capacity');
  }
  if ((this.capacity?.available || 0) + (this.capacity?.reserved || 0) > (this.capacity?.total || 0)) {
    this.invalidate('capacity.reserved', 'Available and reserved capacity cannot exceed total capacity');
  }
});

module.exports = mongoose.model('ReliefCamp', reliefCampSchema);
