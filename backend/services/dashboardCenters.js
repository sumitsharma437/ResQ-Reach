const { scopeFor } = require('./operationalScope');
const ReliefCamp = require('../models/ReliefCamp');
const ReliefCenter = require('../models/ReliefCenter');
const User = require('../models/User');

const dashboardCenter = (center, kind) => {
  const camp = kind === 'camp';
  const { total, available, occupied, reserved = 0 } = center.capacity;
  const free = available ?? total - (occupied || 0);
  const lastUpdated = center.lastUpdated || center.updatedAt;
  const open = camp ? center.operationalStatus === 'open' : center.status !== 'Inactive';
  const coordinates = center.location.coordinates;
  return {
    id: String(center._id),
    kind,
    name: center.name,
    latitude: camp ? coordinates[1] : coordinates.lat,
    longitude: camp ? coordinates[0] : coordinates.lng,
    capacity: total,
    // The old dashboard derives available space as capacity minus current_occupancy.
    current_occupancy: total - free,
    checked_in_occupancy: camp ? total - free - reserved : (occupied || 0),
    available_capacity: free,
    reserved_capacity: reserved,
    contact_number: center.contact?.phone || '',
    address: camp ? center.address : center.location.address,
    status: !open ? 'inactive' : free > 0 ? 'active' : 'full',
    resources: {
      food: camp ? (center.resources.food?.quantity ?? 0) : (center.resources.food?.available ?? 0),
      water: camp ? (center.resources.water?.quantity ?? 0) : (center.resources.water?.available ?? 0),
      medicine: camp ? (center.resources.medicine?.quantity ?? 0) : Number(Boolean(center.resources.medical?.available)),
      blankets: camp ? 0 : (center.resources.shelter?.blankets ?? 0),
      tents: camp ? 0 : (center.resources.shelter?.tents ?? 0),
    },
    last_updated: lastUpdated,
    created_at: center.createdAt,
    updated_at: center.updatedAt,
  };
};

async function getCenterFilters(user) {
  if (user?.role === 'Government') return { camps: scopeFor(user), legacy: user.operationalRegion ? { _id: null } : {} };
  if (user?.role !== 'Relief_Staff') {
    return { camps: { operationalStatus: 'open', verificationStatus: 'verified' }, legacy: { status: { $ne: 'Inactive' } } };
  }
  const staff = await User.findById(user._id).select('assignedCenter').lean();
  return {
    camps: { manager: user._id },
    legacy: { _id: staff?.assignedCenter || null },
  };
}

async function listDashboardCenters(user) {
  const filters = await getCenterFilters(user);
  const [camps, legacy] = await Promise.all([
    ReliefCamp.find(filters.camps).sort({ name: 1 }).lean(),
    ReliefCenter.find(filters.legacy).sort({ name: 1 }).lean(),
  ]);
  return [...camps.map((camp) => dashboardCenter(camp, 'camp')), ...legacy.map((center) => dashboardCenter(center, 'legacy'))];
}

module.exports = { dashboardCenter, getCenterFilters, listDashboardCenters };
