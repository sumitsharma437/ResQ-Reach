const User = require('../models/User');
const ReliefCamp = require('../models/ReliefCamp');
const Incident = require('../models/EmergencyRequest');
const { CATEGORY_QUALIFICATIONS, working } = require('./emergencyRequestPolicy');
const { verifiedFor, scopeFor, inside } = require('./operationalScope');
const { getRoadRoute } = require('./routingService');
const { haversineMeters } = require('../utils/geo');

const eligibleResponderFilter = (category, officer) => ({
  ...verifiedFor(officer),
  'responderProfile.qualifications': { $in: CATEGORY_QUALIFICATIONS[category] },
});
const openCamp = { operationalStatus: 'open', verificationStatus: 'verified' };
const validPoint = point => Array.isArray(point?.coordinates) && point.coordinates.length === 2
  && point.coordinates.every(Number.isFinite) && Math.abs(point.coordinates[0]) <= 180 && Math.abs(point.coordinates[1]) <= 90;
const coordinates = ([longitude, latitude]) => ({ longitude, latitude });

function managerBases(camps, point) {
  const bases = new Map();
  for (const camp of camps) {
    if (!validPoint(camp.location)) continue;
    const [x, y] = camp.location.coordinates;
    const distanceMeters = validPoint(point)
      ? haversineMeters(point.coordinates[1], point.coordinates[0], y, x) : null;
    const key = String(camp.manager);
    if (!bases.has(key) || distanceMeters < bases.get(key).distanceMeters) bases.set(key, { ...camp, distanceMeters });
  }
  return bases;
}

async function receivingCamp(officer, responderId, incident) {
  const camps = await ReliefCamp.find({
    ...scopeFor(officer), ...openCamp, manager: responderId,
    ...(incident.selectedCamp ? { _id: incident.selectedCamp } : {}),
  }).select('name manager location').sort({ lastUpdated: -1 }).lean();
  return managerBases(camps, incident.location).get(String(responderId));
}

// One query per collection. An unassigned team can be located only by its verified base.
async function teamDirectory(officer, incident) {
  const query = incident ? eligibleResponderFilter(incident.category, officer) : verifiedFor(officer);
  const [users, assignments, camps] = await Promise.all([
    User.find(query).select('name responderProfile.qualifications operationalRegion').lean(),
    Incident.find({ status: { $in: working }, assignedResponder: { $ne: null } })
      .select(incident ? 'assignedResponder' : 'requestId assignedResponder location status +teamFix').lean(),
    ReliefCamp.find({ ...openCamp, ...scopeFor(officer), manager: { $ne: null } })
      .select('name manager location lastUpdated verification.verifiedAt').sort({ lastUpdated: -1 }).lean(),
  ]);
  const busy = new Map(assignments.map(item => [String(item.assignedResponder), item]));
  const bases = managerBases(camps, incident?.location);
  const teams = [];
  for (const user of users) {
    const id = String(user._id);
    const assignment = busy.get(id);
    if (incident && (assignment || !inside(user.operationalRegion, incident.location))) continue;
    if (assignment && !inside(officer.operationalRegion, assignment.location)) continue;
    const fix = assignment?.teamFix;
    const shared = fix && String(fix.actor) === id && fix.expiresAt > new Date() && validPoint(fix);
    const base = bases.get(id);
    const at = shared ? fix.at : base?.lastUpdated;
    const stale = !at || Date.now() - at.getTime() > (shared ? 5 * 60000 : 86400000);
    teams.push({
      id, name: user.name, qualifications: user.responderProfile.qualifications,
      assignment: assignment?.requestId, status: assignment?.status,
      source: shared ? 'Shared GPS' : base ? 'Base · ' + base.name : 'No verified base',
      location: shared ? { type: 'Point', coordinates: fix.coordinates } : base?.location,
      at, stale, expiresAt: shared ? fix.expiresAt : undefined,
      distanceMeters: shared ? null : base?.distanceMeters ?? null,
    });
  }
  return teams;
}

async function recommendations(officer, incident) {
  if (!validPoint(incident.location)) return { teams: [], camps: [], missingLocation: true };
  const [teams, camps] = await Promise.all([
    teamDirectory(officer, incident),
    ReliefCamp.aggregate([
      { $geoNear: { near: incident.location, key: 'location', spherical: true, maxDistance: 50000,
        distanceField: 'distanceMeters', query: { ...openCamp, 'capacity.available': { $gt: 0 } } } },
      { $match: scopeFor(officer) }, { $limit: 5 },
      { $project: { name: 1, 'capacity.available': 1, distanceMeters: 1, lastUpdated: 1 } },
    ]),
  ]);
  teams.sort((a, b) => Number(a.stale) - Number(b.stale)
    || (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity) || a.name.localeCompare(b.name));
  // Do not send private incident coordinates to the public routing default.
  if (process.env.OSRM_URL) {
    await Promise.all(teams.filter(team => !team.stale && team.location).slice(0, 3).map(async team => {
      try {
        const route = await getRoadRoute(coordinates(team.location.coordinates), coordinates(incident.location.coordinates), 'driving', 1800);
        team.travelMinutes = Math.ceil(route.durationSeconds / 60);
      } catch { /* A routing outage must not block manual assignment. */ }
    }));
  }
  return { teams, camps, required: CATEGORY_QUALIFICATIONS[incident.category] };
}

module.exports = { eligibleResponderFilter, recommendations, receivingCamp, teamDirectory, validPoint };
