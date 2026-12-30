const express = require('express');
const {
  nearbyEmergencyServices,
  geocode,
  getRoute,
} = require('../controllers/mapDataController');

const router = express.Router();

router.get('/emergency-services/nearby', nearbyEmergencyServices);
router.get('/geocode', geocode);
router.get('/routes', getRoute);

module.exports = router;
