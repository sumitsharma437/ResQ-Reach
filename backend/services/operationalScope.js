// Bounds are provisioned on staff accounts. Never derive authority from a profile address.
const inside = (region, point) => {
  if (!region) return true;
  const [x, y] = point?.coordinates || [];
  return x >= region.west && x <= region.east && y >= region.south && y <= region.north;
};
const scopeFor = ({ operationalRegion: region }) => region ? {
  location: { $geoWithin: { $box: [[region.west, region.south], [region.east, region.north]] } },
} : {};
const rosterFor = (user) => ({
  role: 'Relief_Staff', isGuest: { $ne: true },
  ...(user.localTest ? {} : { localTestAccount: { $exists: false } }),
  ...(user.operationalRegion ? { 'operationalRegion.code': user.operationalRegion.code } : {}),
});
const verifiedFor = (user) => ({
  ...rosterFor(user), 'responderProfile.verified': true, 'responderProfile.active': true,
  'responderProfile.qualifications.0': { $exists: true },
});
module.exports = { inside, scopeFor, rosterFor, verifiedFor };
