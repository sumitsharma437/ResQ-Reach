const SUPPORTED_RADII_KM = [1, 5, 10, 25, 50, 100];

const parseCoordinate = (value, min, max, name) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new RangeError(`${name} must be a number between ${min} and ${max}`);
  }
  return parsed;
};

const parseRadiusKm = (value, fallback = 10) => {
  const radius = value === undefined ? fallback : Number(value);
  if (!SUPPORTED_RADII_KM.includes(radius)) {
    throw new RangeError(`radius must be one of: ${SUPPORTED_RADII_KM.join(', ')}`);
  }
  return radius;
};

const haversineMeters = (lat1, lng1, lat2, lng2) => {
  const radians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = radians(lat2 - lat1);
  const deltaLng = radians(lng2 - lng1);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(deltaLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = {
  SUPPORTED_RADII_KM,
  parseCoordinate,
  parseRadiusKm,
  haversineMeters,
  escapeRegex,
};
