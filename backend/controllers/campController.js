const { scopeFor, inside, rosterFor } = require('../services/operationalScope');
const mongoose = require('mongoose');
const User = require('../models/User');
const ReliefCamp = require('../models/ReliefCamp');
const ShelterRequest = require('../models/ShelterRequest');
const GuestStay = require('../models/GuestStay');
const { publishCampUpdate } = require('../services/campEvents');
const { allocationChanges, allocationNames, occupiedBeds } = require('../services/campAdmissionAllocations');
const { syncAuthorizedCampRecords } = require('../services/authorizedCampSyncService');
const {
  escapeRegex,
  parseCoordinate,
  parseRadiusKm,
} = require('../utils/geo');

const PUBLIC_CAMP_FILTER = { verificationStatus: 'verified', operationalStatus: 'open' };
const RESOURCE_NAMES = ['food', 'water', 'medicine', 'shelter'];
const RESOURCE_STATUSES = ['available', 'limited', 'unavailable', 'unknown'];
const conflict = (publicMessage) => Object.assign(new Error(publicMessage), { statusCode: 409, publicMessage });

const resourceChanges = (camp, { resources, power }) => {
  const changes = {};
  const now = new Date();
  if (resources !== undefined) {
    if (!resources || typeof resources !== 'object' || Array.isArray(resources)) throw new TypeError('resources must be an object');
    for (const [name, resource] of Object.entries(resources)) {
      if (name === 'capacity') continue;
      if (!RESOURCE_NAMES.includes(name) || !resource || typeof resource !== 'object' || Array.isArray(resource)) {
        throw new TypeError('Invalid camp resource');
      }
      const previous = camp.resources?.[name];
      const { status, quantity, unit, dailyUse, storageCapacity } = resource;
      const path = `resources.${name}`;
      if (status !== undefined) {
        if (!RESOURCE_STATUSES.includes(status)) throw new TypeError(`${name} status is invalid`);
        changes[`${path}.status`] = status;
      }
      if (quantity !== undefined) {
        if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 0)) throw new RangeError(`${name} quantity must be a non-negative integer`);
        changes[`${path}.quantity`] = quantity;
      }
      if (unit !== undefined) {
        if (unit !== null && (typeof unit !== 'string' || unit.length > 30)) throw new TypeError(`${name} unit must be 30 characters or fewer`);
        changes[`${path}.unit`] = unit?.trim() || null;
      }
      if (dailyUse !== undefined) {
        if (!['food', 'water'].includes(name) || (dailyUse !== null && (!Number.isFinite(dailyUse) || dailyUse <= 0))) {
          throw new RangeError('Daily use must be a positive amount for food or water');
        }
        changes[`${path}.dailyUse`] = dailyUse;
      }
      if (storageCapacity !== undefined) {
        if (name !== 'water' || (storageCapacity !== null && (!Number.isSafeInteger(storageCapacity) || storageCapacity < 0))) {
          throw new RangeError('Water storage capacity must be a non-negative integer');
        }
        changes[`${path}.storageCapacity`] = storageCapacity;
      }
      if (name === 'water') {
        const stock = quantity === undefined ? previous?.quantity : quantity;
        const storage = storageCapacity === undefined ? previous?.storageCapacity : storageCapacity;
        if (stock != null && storage != null && stock > storage) throw new RangeError('Water stock cannot exceed reported storage capacity');
      }
      if ([status, quantity, unit, dailyUse, storageCapacity].some((field) => field !== undefined)) changes[`${path}.updatedAt`] = now;
    }
  }
  if (power !== undefined) {
    if (!power || !RESOURCE_STATUSES.includes(power.status)
      || (power.backupHours !== null && (!Number.isFinite(power.backupHours) || power.backupHours < 0))) {
      throw new RangeError('Choose an electricity status and enter non-negative backup hours or leave them blank');
    }
    changes.power = { status: power.status, backupHours: power.backupHours, updatedAt: now };
  }
  return changes;
};

const addResourceNeeds = (filter, query) => {
  for (const name of RESOURCE_NAMES) {
    const status = query[name];
    if (status === undefined) continue;
    const path = `resources.${name}`;
    if (status === 'in_stock') {
      filter[`${path}.status`] = { $in: ['available', 'limited'] };
      filter[`${path}.quantity`] = { $gt: 0 };
    } else if (RESOURCE_STATUSES.includes(status)) {
      filter[`${path}.status`] = status;
    } else {
      throw new RangeError(`${name} availability filter is invalid`);
    }
  }
  if (query.minBeds !== undefined) {
    const beds = Number(query.minBeds);
    if (!Number.isSafeInteger(beds) || beds < 1) throw new RangeError('Required beds must be a positive whole number');
    filter['capacity.available'] = { $gte: beds };
  }
};

const registeredOccupancy = async (campId) => {
  const [walkIns, stays] = await Promise.all([
    GuestStay.countDocuments({ centerId: campId, centerType: 'camp', checkedOutAt: null }),
    ShelterRequest.aggregate([
      { $match: { camp: campId, status: 'checked_in' } },
      { $group: { _id: null, people: { $sum: '$familySize' } } },
    ]),
  ]);
  return walkIns + (stays[0]?.people || 0);
};

const parsePagination = (query) => {
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 20);
  if (!Number.isInteger(page) || page < 1) throw new RangeError('page must be a positive integer');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('limit must be an integer between 1 and 100');
  }
  return { page, limit, skip: (page - 1) * limit };
};

const parsePoint = (query, latKey = 'lat', lngKey = 'lng') => ({
  latitude: parseCoordinate(query[latKey], -90, 90, latKey),
  longitude: parseCoordinate(query[lngKey], -180, 180, lngKey),
});

const findCamp = (id, filter = {}) => {
  const identifier = mongoose.isValidObjectId(id) ? { _id: id } : { campId: id };
  return ReliefCamp.findOne({ ...identifier, ...filter });
};

const getManagedCamps = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = req.user.role === 'Government' ? scopeFor(req.user) : { manager: req.user._id };
    if (req.query.status === 'operational' || req.query.status === 'available') {
      Object.assign(filter, PUBLIC_CAMP_FILTER);
      if (req.query.status === 'available') filter['capacity.available'] = { $gt: 0 };
    }
    if (typeof req.query.id === 'string') {
      if (!mongoose.isValidObjectId(req.query.id)) throw new TypeError('Invalid camp ID');
      filter._id = req.query.id;
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const match = { $regex: escapeRegex(req.query.q.trim().slice(0, 80)), $options: 'i' };
      filter.$or = [{ name: match }, { address: match }, { campId: match }];
    }
    const [data, total] = await Promise.all([
      ReliefCamp.find(filter).select('-__v').sort({ lastUpdated: -1 }).skip(skip).limit(limit).lean(),
      ReliefCamp.countDocuments(filter),
    ]);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      success: true,
      data,
      meta: { page, limit, total, fetchedAt: new Date().toISOString() },
    });
  } catch (error) {
    next(error);
  }
};

const canManage = (user, camp) => (user.role === 'Government' && inside(user.operationalRegion, camp.location))
  || (user.role === 'Relief_Staff' && camp.manager?.toString() === user._id.toString());

const sendCampUpdate = (camp, action) => publishCampUpdate(camp.campId, action);

const getNearbyCamps = async (req, res, next) => {
  try {
    const { latitude, longitude } = parsePoint(req.query);
    const radiusKm = parseRadiusKm(req.query.radius);
    const { page, limit, skip } = parsePagination(req.query);
    const campFilter = { ...PUBLIC_CAMP_FILTER };

    addResourceNeeds(campFilter, req.query);

    const result = await ReliefCamp.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [longitude, latitude] },
          key: 'location',
          distanceField: 'distanceMeters',
          maxDistance: radiusKm * 1000,
          spherical: true,
          query: campFilter,
        },
      },
      { $sort: { distanceMeters: 1, _id: 1 } },
      {
        $facet: {
          data: [
            { $skip: skip },
            { $limit: limit },
            { $project: { __v: 0, 'verification.notes': 0, governmentAudit: 0 } },
          ],
          total: [{ $count: 'count' }],
        },
      },
    ]);

    const pageData = result[0] || { data: [], total: [] };
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: pageData.data,
      meta: {
        page,
        limit,
        total: pageData.total[0]?.count || 0,
        radiusKm,
        sortedBy: 'distance',
        source: 'verified ResQ-Reach relief camps',
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
};

const searchCamps = async (req, res, next) => {
  try {
    const text = String(req.query.q || '').trim();
    if (!text || text.length > 100) throw new RangeError('q must contain 1 to 100 characters');
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {
      ...PUBLIC_CAMP_FILTER,
      $or: [
        { name: { $regex: escapeRegex(text), $options: 'i' } },
        { address: { $regex: escapeRegex(text), $options: 'i' } },
      ],
    };

    let data;
    let total;
    if (req.query.lat !== undefined || req.query.lng !== undefined) {
      const { latitude, longitude } = parsePoint(req.query);
      const radiusKm = parseRadiusKm(req.query.radius);
      const result = await ReliefCamp.aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [longitude, latitude] },
            key: 'location',
            distanceField: 'distanceMeters',
            maxDistance: radiusKm * 1000,
            spherical: true,
            query: filter,
          },
        },
        { $sort: { distanceMeters: 1, _id: 1 } },
        {
          $facet: {
            data: [
              { $skip: skip },
              { $limit: limit },
              { $project: { __v: 0, 'verification.notes': 0, governmentAudit: 0 } },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ]);
      data = result[0]?.data || [];
      total = result[0]?.total[0]?.count || 0;
    } else {
      [data, total] = await Promise.all([
        ReliefCamp.find(filter).select('-__v -verification.notes').sort({ name: 1 })
          .skip(skip).limit(limit).lean(),
        ReliefCamp.countDocuments(filter),
      ]);
    }

    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data,
      meta: { page, limit, total, fetchedAt: new Date().toISOString() },
    });
  } catch (error) {
    next(error);
  }
};

const getCampsInBounds = async (req, res, next) => {
  try {
    const west = parseCoordinate(req.query.west, -180, 180, 'west');
    const south = parseCoordinate(req.query.south, -90, 90, 'south');
    const east = parseCoordinate(req.query.east, -180, 180, 'east');
    const north = parseCoordinate(req.query.north, -90, 90, 'north');
    if (west >= east || south >= north) throw new RangeError('Bounds must satisfy west < east and south < north');
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {
      ...PUBLIC_CAMP_FILTER,
      location: { $geoWithin: { $box: [[west, south], [east, north]] } },
    };
    addResourceNeeds(filter, req.query);
    const [data, total] = await Promise.all([
      ReliefCamp.find(filter).select('-__v -verification.notes')
        .sort({ lastUpdated: -1 }).skip(skip).limit(limit).lean(),
      ReliefCamp.countDocuments(filter),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data, meta: { page, limit, total, fetchedAt: new Date().toISOString() } });
  } catch (error) {
    next(error);
  }
};

const getCampById = async (req, res, next) => {
  try {
    const camp = await findCamp(req.params.id, PUBLIC_CAMP_FILTER).select('-__v -verification.notes').lean();
    if (!camp) return res.status(404).json({ success: false, error: 'Verified operational camp not found' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: camp });
  } catch (error) {
    next(error);
  }
};

const validateCampInput = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new TypeError('Camp data must be an object');
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const address = typeof body.address === 'string' ? body.address.trim() : '';
  if (!name || name.length > 160) throw new TypeError('name is required and must be 160 characters or fewer');
  if (!address || address.length > 500) throw new TypeError('address is required and must be 500 characters or fewer');
  const coordinates = body.location?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    throw new TypeError('location.coordinates must be [longitude, latitude]');
  }
  const longitude = parseCoordinate(coordinates[0], -180, 180, 'longitude');
  const latitude = parseCoordinate(coordinates[1], -90, 90, 'latitude');
  const total = Number(body.capacity?.total);
  const available = body.capacity?.available === undefined ? total : Number(body.capacity.available);
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(available)
    || available < 0 || available > total) {
    throw new RangeError('capacity must use non-negative integers and available cannot exceed total');
  }
  return {
    name,
    address,
    location: { type: 'Point', coordinates: [longitude, latitude] },
    contact: {
      phone: typeof body.contact?.phone === 'string' ? body.contact.phone.trim().slice(0, 40) : '',
      email: typeof body.contact?.email === 'string' ? body.contact.email.trim().slice(0, 254) : '',
    },
    capacity: { total, available },
    admissionAllocations: Object.fromEntries(allocationNames.map((name) => [name, available])),
  };
};

const createCamp = async (req, res, next) => {
  try {
    const data = validateCampInput(req.body);
    if (!inside(req.user.operationalRegion, data.location)) return res.status(403).json({ success: false, error: 'Outside your operational region.' });
    const duplicate = await ReliefCamp.findOne({
      name: { $regex: `^${escapeRegex(data.name)}$`, $options: 'i' },
      location: {
        $near: {
          $geometry: data.location,
          $maxDistance: 100,
        },
      },
    }).select('_id campId');
    if (duplicate) return res.status(409).json({ success: false, error: 'A camp with this name and location already exists' });

    const camp = await ReliefCamp.create({
      ...data,
      manager: req.user.role === 'Relief_Staff' ? req.user._id : null,
      source: { provider: 'manual' },
      verificationStatus: 'unverified',
      operationalStatus: 'unknown',
      ...(req.user.role === 'Government' ? { governmentAudit: [{ actor: req.user._id, at: new Date(), fields: ['created'] }] } : {}),
    });
    sendCampUpdate(camp, 'created');
    const { governmentAudit, ...result } = camp.toObject();
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const updateCamp = async (req, res, next) => {
  try {
    const camp = await findCamp(req.params.id);
    if (!camp) return res.status(404).json({ success: false, error: 'Camp not found' });
    if (!canManage(req.user, camp)) return res.status(403).json({ success: false, error: 'You cannot manage this camp' });

    const body = req.body || {};
    const update = resourceChanges(camp, body);
    let newlyOccupied = 0;
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 160) {
        throw new TypeError('name must contain 1 to 160 characters');
      }
      update.name = body.name.trim();
    }
    if (body.address !== undefined) {
      if (typeof body.address !== 'string' || !body.address.trim() || body.address.trim().length > 500) {
        throw new TypeError('address must contain 1 to 500 characters');
      }
      update.address = body.address.trim();
    }
    if (body.contact !== undefined) {
      if (!body.contact || typeof body.contact !== 'object' || Array.isArray(body.contact)) {
        throw new TypeError('contact must be an object');
      }
      for (const field of ['phone', 'email']) {
        if (body.contact[field] !== undefined) update[`contact.${field}`] = String(body.contact[field]).trim().slice(0, field === 'phone' ? 40 : 254);
      }
    }
    if (body.location !== undefined) {
      const coordinates = body.location.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length !== 2) {
        throw new TypeError('location.coordinates must be [longitude, latitude]');
      }
      update.location = {
        type: 'Point',
        coordinates: [
          parseCoordinate(coordinates[0], -180, 180, 'longitude'),
          parseCoordinate(coordinates[1], -90, 90, 'latitude'),
        ],
      };
    }
    if (update.location && !inside(req.user.operationalRegion, update.location)) {
      return res.status(403).json({ success: false, error: 'Outside your operational region.' });
    }
    if (body.operationalStatus !== undefined) {
      if (!['open', 'closed', 'unknown'].includes(body.operationalStatus)) {
        throw new TypeError('operationalStatus must be open, closed, or unknown');
      }
      update.operationalStatus = body.operationalStatus;
    }
    if (body.capacity?.total !== undefined || body.capacity?.occupied !== undefined) {
      const total = body.capacity.total === undefined ? camp.capacity.total : Number(body.capacity.total);
      if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('capacity.total must be a non-negative integer');
      const reserved = camp.capacity.reserved || 0;
      const previousOccupied = occupiedBeds(camp.capacity);
      const occupied = body.capacity.occupied === undefined ? previousOccupied : body.capacity.occupied;
      if (!Number.isSafeInteger(occupied) || occupied < 0) throw new RangeError('Occupied beds must be a non-negative integer');
      if (total < occupied + reserved) throw conflict('Total capacity must cover occupied beds and active reservations');
      if (body.capacity.occupied !== undefined && occupied < await registeredOccupancy(camp._id)) {
        throw conflict('Occupied beds cannot be below the number of checked-in guests. Record their departures first.');
      }
      update['capacity.total'] = total;
      update['capacity.available'] = total - occupied - reserved;
      newlyOccupied = occupied - previousOccupied;
    }
    if (body.admissionAllocations !== undefined && (!body.admissionAllocations
      || typeof body.admissionAllocations !== 'object' || Array.isArray(body.admissionAllocations)
      || Object.keys(body.admissionAllocations).some((name) => !allocationNames.includes(name)))) {
      throw new TypeError('Provide food, water or medicine allocations');
    }
    Object.assign(update, allocationChanges(camp, newlyOccupied, body.admissionAllocations));
    if (body.manager !== undefined) {
      if (req.user.role !== 'Government') return res.status(403).json({ success: false, error: 'Only Government users can assign camp managers' });
      if (body.manager !== null && (!mongoose.isValidObjectId(body.manager)
        || !await User.exists({ _id: body.manager, ...rosterFor(req.user) }))) {
        throw new TypeError('manager must identify a relief staff account or be null');
      }
      update.manager = body.manager;
    }
    if (body.verificationStatus !== undefined) {
      if (req.user.role !== 'Government') return res.status(403).json({ success: false, error: 'Only Government users can verify camps' });
      if (!['unverified', 'pending', 'verified', 'rejected'].includes(body.verificationStatus)) {
        throw new TypeError('verificationStatus is invalid');
      }
      update.verificationStatus = body.verificationStatus;
      update['verification.verifiedBy'] = body.verificationStatus === 'verified' ? req.user._id : null;
      update['verification.verifiedAt'] = body.verificationStatus === 'verified' ? new Date() : null;
      update['verification.notes'] = typeof body.verificationNotes === 'string'
        ? body.verificationNotes.trim().slice(0, 1000)
        : '';
    } else if (body.verificationNotes !== undefined) {
      throw new TypeError('verificationNotes can only be updated with verificationStatus');
    }
    if (Object.keys(update).length === 0) throw new TypeError('No supported camp fields were provided');
    update.lastUpdated = new Date();

    const query = { _id: camp._id };
    if (req.user.role !== 'Government') query.manager = req.user._id;
    if (body.expectedLastUpdated !== undefined) {
      const expected = new Date(body.expectedLastUpdated);
      if (!Number.isFinite(expected.getTime())) throw new TypeError('Invalid camp report timestamp');
      query.lastUpdated = expected;
    } else if (body.resources !== undefined || body.power !== undefined || body.admissionAllocations !== undefined || newlyOccupied !== 0) {
      query.lastUpdated = camp.lastUpdated;
    }
    if (update['capacity.total'] !== undefined) {
      query['capacity.total'] = camp.capacity.total;
      query['capacity.available'] = camp.capacity.available;
      query['capacity.reserved'] = camp.capacity.reserved || { $in: [0, null] };
    }
    const writes = { $set: update };
    if (req.user.role === 'Government') {
      writes.$push = { governmentAudit: { actor: req.user._id, at: update.lastUpdated, fields: Object.keys(update).filter((key) => key !== 'lastUpdated') } };
    }
    const updated = await ReliefCamp.findOneAndUpdate(query, writes, {
      returnDocument: 'after',
      runValidators: true,
    });
    if (!updated) return res.status(409).json({ success: false, error: 'Camp changed concurrently or its capacity is now below occupancy' });
    sendCampUpdate(updated, 'updated');
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

const updateCampResources = async (req, res, next) => {
  try {
    const camp = await findCamp(req.params.id);
    if (!camp) return res.status(404).json({ success: false, error: 'Camp not found' });
    if (!canManage(req.user, camp)) return res.status(403).json({ success: false, error: 'You cannot manage this camp' });

    const body = req.body || {};
    const changes = resourceChanges(camp, body);
    const capacity = body.resources?.capacity;
    if (capacity !== undefined) {
      const available = Number(capacity?.available);
      const occupied = camp.capacity.total - (camp.capacity.reserved || 0) - available;
      if (!Number.isInteger(available) || available < 0 || occupied < 0) {
        throw new RangeError('Available beds plus reservations cannot exceed total capacity');
      }
      if (occupied < await registeredOccupancy(camp._id)) throw conflict('Record guest checkouts before lowering occupancy below checked-in guests');
      changes['capacity.available'] = available;
      Object.assign(changes, allocationChanges(camp, occupied - occupiedBeds(camp.capacity)));
    }
    if (Object.keys(changes).length === 0) throw new TypeError('No resource updates were provided');
    changes.lastUpdated = new Date();

    const query = { _id: camp._id, lastUpdated: camp.lastUpdated };
    if (req.user.role !== 'Government') query.manager = req.user._id;
    if (changes['capacity.available'] !== undefined) {
      query['capacity.total'] = camp.capacity.total;
      query['capacity.available'] = camp.capacity.available;
      query['capacity.reserved'] = camp.capacity.reserved || { $in: [0, null] };
    }
    const updated = await ReliefCamp.findOneAndUpdate(query, { $set: changes }, {
      returnDocument: 'after',
      runValidators: true,
    });
    if (!updated) return res.status(409).json({ success: false, error: 'Camp occupancy changed; refresh and try again' });
    sendCampUpdate(updated, 'resources_updated');
    res.json({ success: true, data: updated, meta: { updatedAt: updated.lastUpdated } });
  } catch (error) {
    next(error);
  }
};

const importCamps = async (req, res, next) => {
  try {
    if (req.user.operationalRegion) return res.status(403).json({ success: false, error: 'Bulk imports require cross-region access.' });
    const result = await syncAuthorizedCampRecords(req.body || {});
    publishCampUpdate('all', 'imported');
    res.status(200).json({
      success: true,
      data: {
        matched: result.matchedCount,
        modified: result.modifiedCount,
        upserted: result.upsertedCount,
        verificationRequired: true,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getManagedCamps,
  getNearbyCamps,
  searchCamps,
  getCampsInBounds,
  getCampById,
  createCamp,
  updateCamp,
  updateCampResources,
  importCamps,
};
