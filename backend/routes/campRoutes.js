const express = require('express');
const {
  getNearbyCamps,
  searchCamps,
  getCampsInBounds,
  getManagedCamps,
  getCampById,
  createCamp,
  updateCamp,
  updateCampResources,
  importCamps,
} = require('../controllers/campController');
const {
  authenticateToken,
  authorize,
  optionalAuthenticateToken,
} = require('../middleware/authMiddleware');
const { createShelterRequest } = require('../controllers/shelterRequestController');

const router = express.Router();
const campManagers = authenticateToken;
const writeRoles = authorize(['Government', 'Relief_Staff']);
const governmentOnly = authorize(['Government']);

router.get('/nearby', getNearbyCamps);
router.get('/search', searchCamps);
router.get('/bounds', getCampsInBounds);
router.get('/managed', campManagers, writeRoles, getManagedCamps);
router.post('/:campId/shelter-requests', optionalAuthenticateToken, createShelterRequest);
router.post('/import', campManagers, governmentOnly, importCamps);
router.get('/:id', getCampById);
router.post('/', campManagers, writeRoles, createCamp);
router.patch('/:id/resources', campManagers, writeRoles, updateCampResources);
router.patch('/:id', campManagers, writeRoles, updateCamp);

module.exports = router;
