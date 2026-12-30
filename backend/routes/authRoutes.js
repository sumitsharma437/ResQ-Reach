const express = require('express');
const { 
  register, 
  registerGuest, 
  login, 
  governmentLogin,
  rescueCenterLogin,
  getProfile,
  updateProfile,
  updateEmergencyContacts,
  updateMedicalInfo,
  getUsersByLocation,
  getUsersWithSpecialNeeds 
} = require('../controllers/userController');

const { 
  validateRegistration,
  validateGuestRegistration, 
  validateLogin,
  validateProfileUpdate,
  validateEmergencyContacts,
  validateLocationQuery,
  handleValidationErrors 
} = require('../middleware/validationMiddleware');

const { authenticateToken } = require('../middleware/authMiddleware');
const { describeLocalTestAccount } = require('../services/localTestAccounts');

const router = express.Router();

// Authentication
router.get('/local-test-account/:portal', describeLocalTestAccount);
router.post('/register', validateRegistration, handleValidationErrors, register);
router.post('/guest-register', validateGuestRegistration, handleValidationErrors, registerGuest);
router.post('/login', validateLogin, handleValidationErrors, login);
router.post('/government-login', governmentLogin);
router.post('/rescue-center-login', rescueCenterLogin);

// Profile Management
router.get('/profile', authenticateToken, getProfile); 
router.put('/profile', authenticateToken, validateProfileUpdate, handleValidationErrors, updateProfile);

const legacyProfileRouter = express.Router();
legacyProfileRouter.put('/profile', authenticateToken, validateProfileUpdate, handleValidationErrors, updateProfile);

// Emergency Information
router.put('/emergency-contacts', authenticateToken, validateEmergencyContacts, handleValidationErrors, updateEmergencyContacts);
router.put('/medical-info', authenticateToken, updateMedicalInfo);

// Emergency Responder Endpoints
router.get('/users/location', authenticateToken, validateLocationQuery, handleValidationErrors, getUsersByLocation);
router.get('/users/special-needs', authenticateToken, getUsersWithSpecialNeeds);

module.exports = router;
module.exports.legacyProfileRouter = legacyProfileRouter;
