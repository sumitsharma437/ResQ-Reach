const { getCached } = require('./mapDataCache');

const NOMINATIM_URL = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org/search';
const APP_USER_AGENT = 'ResQ-Reach/0.4 (+https://github.com/sumitsharma437/ResQ-Reach)';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
let geocodeQueue = Promise.resolve();
let lastRequestAt = 0;

const searchAddress = async (query) => {
  const key = `nominatim:${query.trim().toLocaleLowerCase()}`;
  return getCached(key, CACHE_TTL_MS, () => {
    const request = geocodeQueue.then(async () => {
      const delay = Math.max(0, 1000 - (Date.now() - lastRequestAt));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      lastRequestAt = Date.now();

      const url = new URL(NOMINATIM_URL);
      url.search = new URLSearchParams({
        q: query.trim(),
        format: 'jsonv2',
        limit: '5',
        addressdetails: '1',
      }).toString();
      const response = await fetch(url, {
        headers: {
          'User-Agent': APP_USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        const error = new Error(`OpenStreetMap geocoder returned HTTP ${response.status}`);
        error.statusCode = 502;
        throw error;
      }

      const results = await response.json();
      return {
        results: (Array.isArray(results) ? results : []).map((item) => ({
          label: item.display_name,
          latitude: Number(item.lat),
          longitude: Number(item.lon),
          source: 'OpenStreetMap Nominatim',
          sourceUrl: item.osm_id && item.osm_type
            ? `https://www.openstreetmap.org/${item.osm_type}/${item.osm_id}`
            : 'https://www.openstreetmap.org/',
        })).filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude)),
      };
    });

    geocodeQueue = request.catch(() => undefined);
    return request;
  });
};

module.exports = { searchAddress };
