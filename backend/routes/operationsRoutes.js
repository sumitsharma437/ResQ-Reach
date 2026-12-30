const express = require('express');
const mongoose = require('mongoose');
const EmergencyRequest = require('../models/EmergencyRequest');
const ReliefCamp = require('../models/ReliefCamp');
const Notification = require('../models/Notification');
const User = require('../models/User');
const OperationsReport = require('../models/OperationsReport');
const { authenticateToken, authorize } = require('../middleware/authMiddleware');
const { parseCoordinate, escapeRegex } = require('../utils/geo');
const pushService = require('../services/pushService');

const router = express.Router();
router.use(authenticateToken, authorize(['Government']), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

const { active, pending, working } = require('../services/emergencyRequestPolicy');
const { scopeFor, inside, verifiedFor: verifiedResponders, rosterFor } = require('../services/operationalScope');
const { teamDirectory } = require('../services/emergencyRouting');
const operational = { verificationStatus: 'verified', operationalStatus: 'open' };
const resources = ['food', 'water', 'medicine', 'shelter'];
const dayMs = 86400000;
const error = (statusCode, publicMessage) => Object.assign(new Error(publicMessage), { statusCode, publicMessage });
const getShortages = (camp) => [...resources.filter((resource) =>
  ['limited', 'unavailable'].includes(camp.resources?.[resource]?.status) || camp.resources?.[resource]?.quantity === 0),
...(camp.power && ['limited', 'unavailable'].includes(camp.power.status) ? ['power'] : [])];

const day = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw error(400, 'Use dates in YYYY-MM-DD format.');
  const result = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value) throw error(400, 'Enter a valid date.');
  return result;
};

router.get('/summary', async (req, res, next) => {
  try {
    const end = req.query.to === undefined ? new Date() : new Date(day(req.query.to).getTime() + dayMs);
    const start = req.query.from === undefined ? new Date(end.getTime() - 30 * dayMs) : day(req.query.from);
    if (end <= start || end - start > 366 * dayMs) throw error(400, 'Choose a date range of one year or less.');
    const campId = req.query.camp;
    if (campId && (typeof campId !== 'string' || !mongoose.isValidObjectId(campId))) throw error(400, 'Choose a valid relief camp.');
    const campObject = campId ? new mongoose.Types.ObjectId(campId) : null;
    const overview = req.query.view === 'overview';
    const scope = scopeFor(req.user);
    const incidentsAtCamp = campObject ? { $or: [{ 'receivingCenter.camp': campObject }, { selectedCamp: campObject }] } : {};
    const inPeriod = { $match: { createdAt: { $gte: start, $lt: end } } };
    const [facets, busy, rosterCount, camps, recentCamps, alerts, recent, operations] = await Promise.all([
      EmergencyRequest.aggregate([{ $match: { ...scope, ...incidentsAtCamp,
        ...(overview ? { status: { $in: active } } : inPeriod.$match) } }, { $facet: {
        statuses: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        ...(overview ? {} : {
        categories: [ { $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        trend: [ {
          $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } }, count: { $sum: 1 } },
        }, { $sort: { _id: 1 } }],
        response: [ { $match: { arrivedAt: { $type: 'date' }, $expr: { $gte: ['$arrivedAt', '$createdAt'] } } }, {
          $group: { _id: null, averageMs: { $avg: { $subtract: ['$arrivedAt', '$createdAt'] } },
            fastestMs: { $min: { $subtract: ['$arrivedAt', '$createdAt'] } }, longestMs: { $max: { $subtract: ['$arrivedAt', '$createdAt'] } }, samples: { $sum: 1 } },
        }],
        }),
      } }]),
      EmergencyRequest.distinct('assignedResponder', { status: { $in: working }, assignedResponder: { $ne: null } }),
      User.countDocuments(verifiedResponders(req.user)),
      ReliefCamp.find({ ...scope, ...operational, ...(campObject ? { _id: campObject } : {}) }).select('campId name capacity resources power').lean(),
      overview ? ReliefCamp.find({ ...scope, ...(campObject ? { _id: campObject } : {}) }).select('campId name lastUpdated').sort({ lastUpdated: -1 }).limit(5).lean() : [],
      overview ? Notification.find({ governmentAlert: true }).select('title createdAt retractedAt').sort({ createdAt: -1 }).limit(5).lean() : [],
      overview ? EmergencyRequest.find({ ...scope, ...incidentsAtCamp }).select('requestId status updatedAt').sort({ updatedAt: -1 }).limit(7).lean() : [],
      overview ? EmergencyRequest.find({ ...scope, ...incidentsAtCamp, status: { $in: working } })
        .select('requestId status category assignedResponder updatedAt urgency').populate('assignedResponder', 'name')
        .sort({ urgency: 1, createdAt: 1 }).limit(8).lean() : [],
    ]);
    const availableResponders = busy.length ? await User.countDocuments({ ...verifiedResponders(req.user), _id: { $nin: busy } }) : rosterCount;
    const data = facets[0];
    const count = (statuses) => data.statuses.filter(({ _id }) => statuses.includes(_id)).reduce((sum, entry) => sum + entry.count, 0);
    const campStats = camps.map((camp) => ({
      id: camp._id, campId: camp.campId, name: camp.name, ...camp.capacity, shortages: getShortages(camp),
      occupied: Math.max(0, camp.capacity.total - camp.capacity.available - (camp.capacity.reserved ?? 0)),
    }));
    const activity = [
      ...recent.map((incident) => ({ kind: 'request', id: incident.requestId, label: incident.requestId, status: incident.status, at: incident.updatedAt })),
      ...recentCamps.map((camp) => ({ kind: 'camp', id: camp._id, label: camp.name, at: camp.lastUpdated })),
      ...alerts.map((alert) => ({ kind: 'alert', id: alert._id, label: alert.title,
        status: alert.retractedAt ? 'retracted' : 'published', at: alert.retractedAt || alert.createdAt })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 8);
    res.json({ success: true, data: {
      kpis: { operations: count(working), active: count(active), pending: count(pending), availableResponders, verifiedResponders: rosterCount,
        operationalCamps: camps.length, availableBeds: campStats.reduce((sum, camp) => sum + camp.available, 0), resolved: count(['resolved']) },
      categories: (data.categories || []).map(({ _id, count: total }) => ({ label: _id, total })),
      trend: (data.trend || []).map(({ _id, count: total }) => ({ date: _id, total })),
      response: data.response?.[0] ? { averageMinutes: data.response[0].averageMs / 60000, fastestMinutes: data.response[0].fastestMs / 60000,
        longestMinutes: data.response[0].longestMs / 60000, samples: data.response[0].samples } : null,
      occupancy: campStats.reduce((sum, camp) => ({ total: sum.total + camp.total, occupied: sum.occupied + camp.occupied, reserved: sum.reserved + (camp.reserved || 0) }), { total: 0, occupied: 0, reserved: 0 }),
      camps: campStats.slice(0, 100), shortages: campStats.filter(({ shortages }) => shortages.length).slice(0, 20),
      operations, activity, generatedAt: new Date(),
    } });
  } catch (cause) { next(cause); }
});

router.get('/search', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    if (q.length < 2) throw error(400, 'Enter at least two characters.');
    const match = { $regex: escapeRegex(q), $options: 'i' };
    const [incidents, camps, responders] = await Promise.all([
      EmergencyRequest.find({ ...scopeFor(req.user), requestId: match }).select('requestId category status').sort({ createdAt: -1 }).limit(8).lean(),
      ReliefCamp.find({ ...scopeFor(req.user), $or: [{ name: match }, { campId: match }, { address: match }] }).select('campId name verificationStatus').sort({ name: 1 }).limit(8).lean(),
      User.find({ ...rosterFor(req.user), name: match })
        .select('name').sort({ name: 1 }).limit(8).lean(),
    ]);
    res.json({ success: true, data: [
      ...incidents.map((record) => ({ kind: 'request', id: record.requestId, title: record.requestId, detail: record.category })),
      ...camps.map((record) => ({ kind: 'camp', id: record._id, title: record.name, detail: record.campId })),
      ...responders.map((record) => ({ kind: 'responder', id: record._id, title: record.name, detail: 'Relief staff' })),
    ] });
  } catch (cause) { next(cause); }
});

router.get('/map', async (req, res, next) => {
  try {
    const viewport = scopeFor(req.user);
    let bounds;
    if (['west', 'south', 'east', 'north'].some((key) => req.query[key] !== undefined)) {
      const west = parseCoordinate(req.query.west, -180, 180, 'west');
      const east = parseCoordinate(req.query.east, -180, 180, 'east');
      const south = parseCoordinate(req.query.south, -90, 90, 'south');
      const north = parseCoordinate(req.query.north, -90, 90, 'north');
      if (east <= west || north <= south) throw error(400, 'Invalid map bounds.');
      bounds = { west, south, east, north };
      viewport.$and = [{ location: { $geoWithin: { $box: [[west, south], [east, north]] } } }];
    }
    const limit = 250;
    const incidentFields = 'requestId category status urgency affectedPeople location createdAt updatedAt escalatedAt';
    const [incidents, camps, reports, focus, teams] = await Promise.all([
      EmergencyRequest.find({ ...viewport, status: { $in: active } }).select(incidentFields)
        .sort({ urgency: 1, createdAt: 1 }).limit(limit + 1).lean(),
      ReliefCamp.find({ ...viewport, verificationStatus: 'verified' }).select('campId name capacity resources power operationalStatus location lastUpdated contact verification.verifiedAt address')
        .sort({ operationalStatus: -1, lastUpdated: -1 }).limit(limit + 1).lean(),
      OperationsReport.find({ ...viewport, kind: 'area', closedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] })
        .select('kind title source location radiusKm responder updatedAt expiresAt').sort({ updatedAt: -1 }).limit(limit + 1).lean(),
      typeof req.query.focus === 'string' && req.query.focus.length <= 80
        ? EmergencyRequest.findOne({ ...scopeFor(req.user), requestId: req.query.focus, status: { $in: active } }).select(incidentFields).lean() : null,
      teamDirectory(req.user),
    ]);
    const located = teams.filter(team => team.location && inside(bounds, team.location) && inside(req.user.operationalRegion, team.location));
    res.json({ success: true, data: {
      teams: located.slice(0, limit), region: req.user.operationalRegion, generatedAt: new Date(),
      incidents: focus ? [focus, ...incidents.filter((incident) => incident.requestId !== focus.requestId)].slice(0, limit) : incidents.slice(0, limit), camps: camps.slice(0, limit).map((camp) => ({
        _id: camp._id, campId: camp.campId, name: camp.name, capacity: camp.capacity, location: camp.location,
        contact: camp.contact, address: camp.address, lastUpdated: camp.lastUpdated, verifiedAt: camp.verification?.verifiedAt,
        resources: camp.resources, power: camp.power, operationalStatus: camp.operationalStatus, shortages: getShortages(camp),
      })),
      reports: reports.slice(0, limit),
      truncated: [incidents, camps, reports, located].some((list) => list.length > limit),
    } });
  } catch (cause) { next(cause); }
});

router.post('/map/reports', async (req, res, next) => {
  try {
    const { kind, latitude, longitude, radiusKm } = req.body || {};
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const source = typeof req.body?.source === 'string' ? req.body.source.trim().slice(0, 250) : '';
    if (kind !== 'area' || !source) throw error(400, 'Choose a report type and provide the verification source.');
    if (typeof latitude !== 'number' || typeof longitude !== 'number') throw error(400, 'Enter numeric latitude and longitude.');
    const location = { type: 'Point', coordinates: [parseCoordinate(longitude, -180, 180, 'longitude'), parseCoordinate(latitude, -90, 90, 'latitude')] };
    const at = new Date();
    const audit = { action: 'reported', at, actor: req.user._id };
    if (!inside(req.user.operationalRegion, location)) throw error(403, 'Outside your operational region.');
    if (!title || !Number.isFinite(radiusKm) || radiusKm < 0.1 || radiusKm > 250) throw error(400, 'Enter an area name and a radius of 0.1–250 km.');
    const result = await OperationsReport.create({ kind, title, source, location, radiusKm, reportedBy: req.user._id, audit: [audit] });
    await pushService.sendEventToRole('Government', 'operations_map_updated', {});
    res.status(201).json({ success: true, data: { id: result.id } });
  } catch (cause) { next(cause); }
});

router.patch('/map/reports/:id/close', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw error(404, 'Map report was not found.');
    const at = new Date();
    const result = await OperationsReport.updateOne({ ...scopeFor(req.user), kind: 'area', _id: req.params.id, closedAt: null }, {
      $set: { closedAt: at, closedBy: req.user._id },
      $push: { audit: { action: 'closed', at, actor: req.user._id } },
    });
    if (!result.modifiedCount) throw error(409, 'The map report has already been closed or removed.');
    await pushService.sendEventToRole('Government', 'operations_map_updated', {});
    res.json({ success: true, data: { id: req.params.id } });
  } catch (cause) { next(cause); }
});

module.exports = router;
