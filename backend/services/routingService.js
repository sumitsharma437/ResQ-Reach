const APP_USER_AGENT = 'ResQ-Reach/0.4 (+https://github.com/sumitsharma437/ResQ-Reach)';
const DEFAULT_OSRM_URL = 'https://router.project-osrm.org/route/v1';
const WALKING_OSRM_URL = process.env.OSRM_WALKING_URL || 'https://routing.openstreetmap.de/routed-foot/route/v1';

const routingError = (statusCode, publicMessage) => Object.assign(new Error(publicMessage), { statusCode, publicMessage });

const getRoadRoute = async (origin, destination, profile, timeout = 10000) => {
  const osrmProfile = profile === 'walking' ? 'foot' : 'driving';
  const coordinates = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
  // Each OSRM server uses the travel profile with which its routing graph was built.
  const baseUrl = profile === 'walking' ? WALKING_OSRM_URL : (process.env.OSRM_URL || DEFAULT_OSRM_URL);
  const url = new URL(`${baseUrl.replace(/\/$/, '')}/${osrmProfile}/${coordinates}`);
  url.search = new URLSearchParams({
    overview: 'full',
    geometries: 'geojson',
    steps: 'false',
  }).toString();

  let result;
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': APP_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    });
    result = await response.json();
    if (!response.ok && !['NoRoute', 'NoSegment'].includes(result?.code)) throw new Error('Provider error');
  } catch {
    throw routingError(502, 'The routing service is temporarily unavailable.');
  }

  if (['NoRoute', 'NoSegment'].includes(result?.code)) {
    throw routingError(422, `No ${profile} route could be found for these locations.`);
  }
  const route = result?.routes?.[0];
  const geometry = route?.geometry;
  if (result?.code !== 'Ok' || geometry?.type !== 'LineString' || !Array.isArray(geometry.coordinates)
    || geometry.coordinates.length < 2 || !Number.isFinite(route.distance) || !Number.isFinite(route.duration)) {
    throw routingError(502, 'The routing service returned an incomplete route.');
  }
  return {
    profile,
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    geometry: route.geometry,
    provider: 'OSRM',
    sourceUrl: profile === 'walking' ? 'https://routing.openstreetmap.de/about.html' : 'https://project-osrm.org/',
    disasterSafe: false,
    notice: 'This is a road route only. It is not verified for hazards or road closures.',
    generatedAt: new Date().toISOString(),
  };
};

module.exports = { getRoadRoute };
