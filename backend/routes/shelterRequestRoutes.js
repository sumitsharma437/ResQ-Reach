const express = require('express');
const {
  listManagedShelterRequests,
  listMyShelterRequests,
  trackShelterRequest,
  updateShelterRequest,
} = require('../controllers/shelterRequestController');
const {
  authenticateToken,
  authorize,
  optionalAuthenticateToken,
} = require('../middleware/authMiddleware');

const router = express.Router();
const campRoles = authorize(['Government', 'Relief_Staff']);

router.get('/managed', authenticateToken, campRoles, listManagedShelterRequests);
router.get('/mine', authenticateToken, listMyShelterRequests);
router.get('/:requestId/track', optionalAuthenticateToken, trackShelterRequest);
router.patch('/:requestId', optionalAuthenticateToken, updateShelterRequest);

module.exports = router;
