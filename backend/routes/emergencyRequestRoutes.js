const express = require('express');
const rateLimit = require('express-rate-limit');
const { admitAssistanceGuest } = require('../controllers/shelterRequestController');
const {
  acknowledgeEmergencyRequest,
  assignResponder,
  escalateIncident,
  getRecommendations,
  updateTeamFix,
  assignedResponderRequests,
  cancelEmergencyRequest,
  createLocationShare,
  listEmergencyRequests,
  listMyEmergencyRequests,
  listVerifiedResponders,
  markRequesterSafe,
  readSharedLocation,
  rejectEmergencyRequest,
  respondToAssignment,
  revokeLocationShare,
  submitEmergencyRequest,
  trackEmergencyRequest,
  updateEmergencyProgress,
  updateResponderVerification,
  updateSharedLocation,
} = require('../controllers/emergencyRequestController');
const {
  authenticateToken,
  authorize,
  optionalAuthenticateToken,
} = require('../middleware/authMiddleware');

const router = express.Router();
const governmentOnly = authorize(['Government']);
const reliefStaffOnly = authorize(['Relief_Staff']);
const submissionLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many emergency requests. Please try again later.' },
});

router.post('/', submissionLimit, optionalAuthenticateToken, submitEmergencyRequest);
router.get('/mine', authenticateToken, listMyEmergencyRequests);
router.get('/assigned', authenticateToken, reliefStaffOnly, assignedResponderRequests);
router.get('/responders', authenticateToken, governmentOnly, listVerifiedResponders);
router.patch('/responders/:userId/verification', authenticateToken, governmentOnly, updateResponderVerification);
router.get('/share/:requestId', readSharedLocation);
router.get('/', authenticateToken, governmentOnly, listEmergencyRequests);
router.get('/:requestId/track', optionalAuthenticateToken, trackEmergencyRequest);
router.post('/:requestId/cancel', optionalAuthenticateToken, cancelEmergencyRequest);
router.post('/:requestId/safe', optionalAuthenticateToken, markRequesterSafe);
router.post('/:requestId/location-share', optionalAuthenticateToken, createLocationShare);
router.patch('/:requestId/location', optionalAuthenticateToken, updateSharedLocation);
router.delete('/:requestId/location-share', optionalAuthenticateToken, revokeLocationShare);
router.get('/:requestId/recommendations', authenticateToken, governmentOnly, getRecommendations);
router.post('/:requestId/escalate', authenticateToken, governmentOnly, escalateIncident);
router.put('/:requestId/team-location', authenticateToken, reliefStaffOnly, updateTeamFix);
router.delete('/:requestId/team-location', authenticateToken, reliefStaffOnly, updateTeamFix);
router.post('/:requestId/assign', authenticateToken, governmentOnly, assignResponder);
router.post('/:requestId/acknowledge', authenticateToken, governmentOnly, acknowledgeEmergencyRequest);
router.post('/:requestId/reject', authenticateToken, governmentOnly, rejectEmergencyRequest);
router.post('/:requestId/respond', authenticateToken, reliefStaffOnly, respondToAssignment);
router.post('/:requestId/stay', authenticateToken, authorize(['Government', 'Relief_Staff']), admitAssistanceGuest);
router.patch('/:requestId/progress', authenticateToken, reliefStaffOnly, updateEmergencyProgress);

module.exports = router;
