const {
  getNearbyEmergencyServices,
} = require('../services/osmService');
const { searchAddress } = require('../services/geocodingService');
const { getRoadRoute } = require('../services/routingService');
const { parseCoordinate, parseRadiusKm } = require('../utils/geo');

const nearbyEmergencyServices = async (req, res, next) => {
  try {
    const latitude = parseCoordinate(req.query.lat, -90, 90, 'lat');
    const longitude = parseCoordinate(req.query.lng, -180, 180, 'lng');
    const radiusKm = parseRadiusKm(req.query.radius, 10);
    const result = await getNearbyEmergencyServices(latitude, longitude, radiusKm);
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: result.facilities,
      meta: {
        radiusKm,
        source: 'OpenStreetMap via Overpass',
        attribution: '© OpenStreetMap contributors',
        fetchedAt: result.fetchedAt,
        stale: result.stale,
        availability: 'not provided by this source',
      },
    });
  } catch (error) {
    next(error);
  }
};

const geocode = async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 3 || query.length > 200) {
      throw new RangeError('q must contain 3 to 200 characters');
    }
    const result = await searchAddress(query);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      success: true,
      data: result.results,
      meta: {
        source: 'OpenStreetMap Nominatim',
        attribution: '© OpenStreetMap contributors',
        fetchedAt: result.fetchedAt,
        stale: result.stale,
      },
    });
  } catch (error) {
    next(error);
  }
};

const getRoute = async (req, res, next) => {
  try {
    const origin = {
      latitude: parseCoordinate(req.query.originLat, -90, 90, 'originLat'),
      longitude: parseCoordinate(req.query.originLng, -180, 180, 'originLng'),
    };
    const destination = {
      latitude: parseCoordinate(req.query.destinationLat, -90, 90, 'destinationLat'),
      longitude: parseCoordinate(req.query.destinationLng, -180, 180, 'destinationLng'),
    };
    const profile = req.query.profile || 'driving';
    if (!['driving', 'walking'].includes(profile)) {
      throw new RangeError('profile must be driving or walking');
    }

    const route = await getRoadRoute(origin, destination, profile);
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: route });
  } catch (error) {
    next(error);
  }
};

module.exports = { nearbyEmergencyServices, geocode, getRoute };
