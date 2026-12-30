const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  email: { type: String, unique: true, sparse: true },
  phone: { type: String, unique: true, sparse: true },
  name: { type: String, required: true },
  middleName: { type: String },
  dateOfBirth: { type: Date },
  age: { type: Number },
  role: { 
    type: String, 
    enum: ['Public', 'Government', 'Relief_Staff'], 
    default: 'Public' 
  },
  staffId: { type: String, trim: true, maxlength: 80, unique: true, sparse: true },
  localTestAccount: { type: String, unique: true, sparse: true, select: false },
  operationalRegion: {
    type: new mongoose.Schema({
      code: { type: String, required: true, maxlength: 60 },
      west: { type: Number, min: -180, max: 180, required: true },
      east: { type: Number, min: -180, max: 180, required: true },
      south: { type: Number, min: -90, max: 90, required: true },
      north: { type: Number, min: -90, max: 90, required: true },
    }, { _id: false }),
    validate: region => !region || (region.west < region.east && region.south < region.north),
  },
  responderProfile: {
    verified: { type: Boolean, default: false, index: true },
    active: { type: Boolean, default: true },
    qualifications: {
      type: [{
        type: String,
        enum: ['medical', 'rescue', 'relief'],
      }],
      default: [],
    },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  assignedCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'ReliefCenter' },
  responderAudit: {
    type: [new mongoose.Schema({
      actor: mongoose.Schema.Types.ObjectId,
      at: Date,
      verified: Boolean,
      active: Boolean,
      qualifications: [String],
    }, { _id: false })],
    default: undefined,
    select: false,
  },
  password: { type: String },
  isGuest: { type: Boolean, default: false },
  guestId: { type: String, unique: true, sparse: true },
  lastSyncTimestamp: { type: Date, default: Date.now },

  // ✅ Location Information
  location: {
    street: { type: String, trim: true, maxlength: 250 },
    village_city: { type: String },
    district: { type: String },
    state: { type: String },
    pincode: { type: String }
  },

  // ✅ Medical Information
  medicalInfo: {
    disabilities: {
      visualImpairment: { type: Boolean, default: false },
      hearingImpairment: { type: Boolean, default: false },
      physicalDisability: { type: Boolean, default: false },
      speechImpairment: { type: Boolean, default: false },
      cognitiveDisability: { type: Boolean, default: false },
      multipleDisabilities: { type: Boolean, default: false }
    },
    pregnancyNursingStatus: { type: Boolean, default: false },
    chronicHealthConditions: { type: String }
  },

  // ✅ Emergency Contacts
  emergencyContacts: {
    primary: {
      name: { type: String },
      phone: { type: String },
      relationship: { type: String }
    },
    secondary: {
      name: { type: String },
      phone: { type: String },
      relationship: { type: String }
    },
    medical: {
      name: { type: String },
      phone: { type: String },
      hospital: { type: String }
    }
  },
  permissions: {
    canUpdateCamps: { type: Boolean, default: false },
    canViewAnalytics: { type: Boolean, default: false },
    canManageAlerts: { type: Boolean, default: false }
  },
  offlineData: {
    cachedCamps: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ReliefCenter' }],
    lastOfflineAccess: { type: Date, default: Date.now }
  }
}, {
  timestamps: true
});

// Calculate age automatically from date of birth
userSchema.pre('save', function () {
  if (this.dateOfBirth && (!this.age || this.isModified('dateOfBirth'))) {
    const today = new Date();
    const birthDate = new Date(this.dateOfBirth);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDifference = today.getMonth() - birthDate.getMonth();
    
    if (monthDifference < 0 || (monthDifference === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    this.age = age;
  }
  
});

// Set permissions based on role
userSchema.pre('save', function () {
  if (!this.isNew && !this.isModified('role')) return;

  const government = this.role === 'Government';
  this.permissions.canUpdateCamps = government || this.role === 'Relief_Staff';
  this.permissions.canViewAnalytics = government;
  this.permissions.canManageAlerts = government;
});

userSchema.index({ role: 1, 'responderProfile.verified': 1, 'responderProfile.active': 1, name: 1 });

module.exports = mongoose.model('User', userSchema);
