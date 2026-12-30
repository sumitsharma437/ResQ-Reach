const mongoose = require('mongoose');

const languageSchema = new mongoose.Schema({
  code: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    match: /^[a-z]{2}$/,
  },
  name: { type: String, required: true },
  nativeName: { type: String, required: true },
  rtl: { type: Boolean, default: false },
  translations: {
    type: Map,
    of: mongoose.Schema.Types.Mixed,
    default: {},
  },
  isActive: { type: Boolean, default: true },
}, {
  timestamps: true,
});

languageSchema.methods.getUITranslations = function() {
  return Object.fromEntries(this.translations);
};

languageSchema.statics.getActiveLanguages = function() {
  return this.find({ isActive: true }).sort({ name: 1 });
};

module.exports = mongoose.model('Language', languageSchema);
