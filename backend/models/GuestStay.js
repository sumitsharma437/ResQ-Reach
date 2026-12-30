const mongoose = require('mongoose');

const requiredFields = ['firstName', 'lastName', 'gender', 'mobilePhone'];
const optionalFields = [
  'middleName', 'dateOfBirth', 'age', 'alternateMobile', 'email', 'permanentAddress', 'familyMembers',
  'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelation', 'dependents',
  'medicalConditions', 'currentMedications', 'allergies', 'disabilityStatus', 'specialNeeds',
];

const guestStaySchema = new mongoose.Schema({
  ...Object.fromEntries([...requiredFields, ...optionalFields].map((field) => [field, {
    type: String, trim: true, maxlength: 500, required: requiredFields.includes(field),
  }])),
  centerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  centerType: { type: String, enum: ['camp', 'legacy'], required: true },
  checkoutNotifiedAt: { type: Date, default: null, index: true },
  checkoutNotifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  checkedOutAt: { type: Date, default: null },
}, { timestamps: true, optimisticConcurrency: true });

module.exports = mongoose.model('GuestStay', guestStaySchema);
module.exports.editableFields = [...requiredFields, ...optionalFields];
