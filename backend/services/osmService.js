const { getCached } = require('./mapDataCache');
const { haversineMeters } = require('../utils/geo');

const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const APP_USER_AGENT = 'ResQ-Reach/0.4 (+https://github.com/sumitsharma437/ResQ-Reach)';
const CACHE_TTL_MS = 15 * 60 * 1000;

const requestOverpass = async (latitude, longitude, radiusKm) => {
  const radiusMeters = radiusKm * 1000;
  const query = `[out:json][timeout:20];(nwr["amenity"~"hospital|police|fire_station|pharmacy|shelter"](around:${radiusMeters},${latitude},${longitude}););out center tags 100;`;
  const response = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': APP_USER_AGENT,
      Accept: 'application/json',
    },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(25000),
  });

  if (!response.ok) {
    const error = new Error(`OpenStreetMap Overpass returned HTTP ${response.status}`);
    error.statusCode = 502;
    throw error;
  }

  const result = await response.json();
  const facilities = (Array.isArray(result.elements) ? result.elements : [])
    .map((element) => {
      const point = element.type === 'node' ? element : element.center;
      if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;

      const amenity = element.tags?.amenity;
      const categoryByAmenity = {
        hospital: 'hospital',
        police: 'police',
        fire_station: 'fire',
        pharmacy: 'pharmacy',
        shelter: 'osm-shelter',
      };
      const category = categoryByAmenity[amenity];
      if (!category) return null;

      return {
        id: `${element.type}/${element.id}`,
        name: element.tags?.name || null,
        category,
        latitude: point.lat,
        longitude: point.lon,
        distanceMeters: Math.round(haversineMeters(latitude, longitude, point.lat, point.lon)),
        address: [
          element.tags?.['addr:street'],
          element.tags?.['addr:city'],
        ].filter(Boolean).join(', ') || null,
        phone: element.tags?.phone || element.tags?.['contact:phone'] || null,
        availability: 'unknown',
        source: 'OpenStreetMap',
        sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
        lastUpdated: element.timestamp || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);

  return { facilities };
};

const getNearbyEmergencyServices = (latitude, longitude, radiusKm) => {
  const key = `overpass:${latitude.toFixed(4)}:${longitude.toFixed(4)}:${radiusKm}`;
  return getCached(key, CACHE_TTL_MS, () => requestOverpass(latitude, longitude, radiusKm));
};

module.exports = { getNearbyEmergencyServices };
