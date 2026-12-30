const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SUPPORTED_RADII_KM,
  parseCoordinate,
  parseRadiusKm,
  haversineMeters,
  escapeRegex,
} = require('../utils/geo');

test('accepts valid coordinates and rejects out-of-range values', () => {
  assert.equal(parseCoordinate('12.9716', -90, 90, 'latitude'), 12.9716);
  assert.throws(() => parseCoordinate('91', -90, 90, 'latitude'), RangeError);
  assert.throws(() => parseCoordinate('nope', -180, 180, 'longitude'), RangeError);
});

test('only accepts the supported nearby search radii', () => {
  assert.deepEqual(SUPPORTED_RADII_KM, [1, 5, 10, 25, 50, 100]);
  assert.equal(parseRadiusKm('5'), 5);
  assert.equal(parseRadiusKm(undefined), 10);
  assert.throws(() => parseRadiusKm('7'), RangeError);
});

test('calculates approximate surface distance without using road distance claims', () => {
  const oneDegreeAtEquator = haversineMeters(0, 0, 0, 1);
  assert.ok(oneDegreeAtEquator > 111000 && oneDegreeAtEquator < 112000);
  assert.equal(haversineMeters(12, 77, 12, 77), 0);
});

test('escapes user-supplied regular expression characters', () => {
  assert.equal(escapeRegex('camp (north)+'), 'camp \\(north\\)\\+');
});
