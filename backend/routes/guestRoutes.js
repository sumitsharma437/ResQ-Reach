const { scopeFor } = require('../services/operationalScope');
const express = require('express');
const mongoose = require('mongoose');
const GuestStay = require('../models/GuestStay');
const ReliefCamp = require('../models/ReliefCamp');
const ReliefCenter = require('../models/ReliefCenter');
const EmergencyRequest = require('../models/EmergencyRequest');
const ShelterRequest = require('../models/ShelterRequest');
const User = require('../models/User');
const { authenticateToken, authorize } = require('../middleware/authMiddleware');
const { getCenterFilters } = require('../services/dashboardCenters');
const { STAY_CAMP_FIELDS, shelterStayView } = require('../services/shelterStayView');
const { publishCampUpdate } = require('../services/campEvents');
const { changeCampOccupancy } = require('../services/campAdmissionAllocations');
const pushService = require('../services/pushService');
const { escapeRegex } = require('../utils/geo');

const router = express.Router();
router.use(authenticateToken, authorize(['Government', 'Relief_Staff']));

const fail = (statusCode, publicMessage) => Object.assign(new Error(publicMessage), { statusCode, publicMessage });
const idFilter = (id) => {
  if (!mongoose.isValidObjectId(id)) throw fail(400, 'Invalid center or guest ID.');
  return { _id: id };
};
const view = ({ _id, centerType, __v, ...guest }) => ({ ...guest, id: String(_id), centerId: String(guest.centerId) });
const editable = (body) => {
  const data = {};
  for (const field of GuestStay.editableFields) {
    if (body?.[field] === undefined) continue;
    if (typeof body[field] !== 'string' || body[field].length > 500) throw fail(400, `Invalid ${field}.`);
    data[field] = body[field];
  }
  return data;
};

async function stayFilter(req, conditions = {}) {
  const filters = await getCenterFilters(req.user);
  const [camps, legacy] = await Promise.all([
    ReliefCamp.distinct('_id', filters.camps),
    ReliefCenter.distinct('_id', filters.legacy),
  ]);
  return { ...conditions, $or: [
    { centerType: 'camp', centerId: { $in: camps } },
    { centerType: 'legacy', centerId: { $in: legacy } },
  ] };
}

async function adjustCapacity(centerId, centerType, user, amount, session) {
  const filters = await getCenterFilters(user);
  const id = idFilter(centerId);
  if (centerType === 'camp') {
    const filter = { $and: [id, filters.camps, amount < 0 ? { operationalStatus: 'open' } : {}] };
    const updated = await changeCampOccupancy(filter, -amount, { session });
    if (!updated) throw fail(409, 'Center capacity or access changed. Refresh and try again.');
    return updated.campId;
  }
  const capacity = amount < 0
    ? { status: { $ne: 'Inactive' }, $expr: { $lt: ['$capacity.occupied', '$capacity.total'] } }
    : { 'capacity.occupied': { $gte: 1 } };
  const updated = await ReliefCenter.findOneAndUpdate({ $and: [id, filters.legacy, capacity] }, [
    { $set: { 'capacity.occupied': { $subtract: ['$capacity.occupied', amount] } } },
    { $set: { 'capacity.available': { $subtract: ['$capacity.total', '$capacity.occupied'] } } },
  ], { session, returnDocument: 'after', updatePipeline: true });
  if (!updated) throw fail(409, 'Center capacity or access changed. Refresh and try again.');
  return null;
}

async function notifyGuestStay(centerId, centerType) {
  try {
    const staffIds = centerType === 'camp'
      ? await ReliefCamp.distinct('manager', { _id: centerId, manager: { $ne: null } })
      : await User.distinct('_id', { role: 'Relief_Staff', assignedCenter: centerId });
    await Promise.all([
      pushService.sendEventToRole('Government', 'guest_stay_updated', {}),
      ...staffIds.map((userId) => pushService.sendEventToUser(userId, 'guest_stay_updated', {})),
    ]);
  } catch (error) {
    console.warn('Guest stay saved but a live refresh could not be sent:', error.name);
  }
}

router.get('/summary', async (req, res, next) => {
  try {
    const scope = req.user.role === 'Government' ? scopeFor(req.user) : { assignedResponder: new mongoose.Types.ObjectId(req.user._id) };
    const managed = await stayFilter(req);
    const campIds = managed.$or[0].centerId.$in;
    const day = { $dateTrunc: { date: '$$NOW', unit: 'day', timezone: 'Asia/Kolkata' } };
    const count = (condition) => ({ $cond: [condition, 1, 0] });
    const [totals] = await EmergencyRequest.aggregate([
      { $match: { ...scope, acceptedAt: { $ne: null } } },
      { $project: {
        current: count({ $and: [{ $in: ['$status', ['accepted', 'en_route', 'arrived', 'in_progress']] }, { $eq: [{ $ifNull: ['$shelterStay', null] }, null] }] }),
        addedToday: count({ $gte: ['$acceptedAt', day] }),
      } },
      { $unionWith: { coll: ShelterRequest.collection.name, pipeline: [
        { $match: { camp: { $in: campIds }, approvedAt: { $ne: null } } },
        { $project: {
          current: count({ $in: ['$status', ['approved', 'checked_in']] }),
          addedToday: count({ $and: [{ $gte: ['$approvedAt', day] }, { $eq: [{ $ifNull: ['$assistanceRequest', null] }, null] }] }),
        } },
      ] } },
      { $unionWith: { coll: GuestStay.collection.name, pipeline: [
        { $match: managed },
        { $project: {
          current: count({ $eq: [{ $ifNull: ['$checkedOutAt', null] }, null] }),
          addedToday: count({ $gte: ['$createdAt', day] }),
        } },
      ] } },
      { $group: { _id: null, current: { $sum: '$current' }, addedToday: { $sum: '$addedToday' } } },
      { $project: { _id: 0, current: 1, addedToday: 1 } },
    ]);
    res.json({ success: true, data: totals || { current: 0, addedToday: 0 } });
  } catch (error) {
    next(error);
  }
});

router.get('/checkout-notices', authorize(['Government']), async (req, res, next) => {
  try {
    const filter = { checkoutNotifiedAt: { $ne: null } };
    const managed = await stayFilter(req);
    const [shelter, walkIns] = await Promise.all([
      ShelterRequest.find({ ...filter, camp: { $in: managed.$or[0].centerId.$in } }).select('requestId camp familySize checkoutNotifiedAt checkedOutAt')
        .populate('camp', 'name').sort({ checkoutNotifiedAt: -1 }).limit(100).lean(),
      GuestStay.find({ ...filter, ...managed }).select('centerId centerType checkoutNotifiedAt checkedOutAt')
        .sort({ checkoutNotifiedAt: -1 }).limit(100).lean(),
    ]);
    const [camps, centers] = await Promise.all([
      ReliefCamp.find({ _id: { $in: walkIns.filter((guest) => guest.centerType === 'camp').map((guest) => guest.centerId) } }).select('name').lean(),
      ReliefCenter.find({ _id: { $in: walkIns.filter((guest) => guest.centerType === 'legacy').map((guest) => guest.centerId) } }).select('name').lean(),
    ]);
    const names = new Map([...camps, ...centers].map((center) => [String(center._id), center.name]));
    const data = [
      ...shelter.map((stay) => ({ reference: stay.requestId, center: stay.camp?.name, people: stay.familySize,
        notifiedAt: stay.checkoutNotifiedAt, departedAt: stay.checkedOutAt })),
      ...walkIns.map((guest) => ({ reference: String(guest._id), center: names.get(String(guest.centerId)), people: 1,
        notifiedAt: guest.checkoutNotifiedAt, departedAt: guest.checkedOutAt })),
    ].sort((a, b) => Number(Boolean(a.departedAt)) - Number(Boolean(b.departedAt)) || b.notifiedAt - a.notifiedAt);
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

router.get('/request-intake', async (req, res, next) => {
  try {
    const filters = await getCenterFilters(req.user);
    const camps = await ReliefCamp.find(filters.camps).select('name capacity.available operationalStatus verificationStatus').sort({ name: 1 }).lean();
    const campIds = camps.map((camp) => camp._id);
    const scope = req.user.role === 'Government' ? scopeFor(req.user) : { assignedResponder: req.user._id };
    const [assistance, shelter] = await Promise.all([
      EmergencyRequest.find({ ...scope, acceptedAt: { $ne: null } })
        .select('requestId status category affectedPeople acceptedAt arrivedAt resolvedAt receivingCenter shelterStay resolution.outcome resolution.note +contactName +contactPhone')
        .populate('shelterStay', 'requestId status')
        .sort({ updatedAt: -1, _id: -1 }).limit(200).lean(),
      ShelterRequest.find({ camp: { $in: campIds }, approvedAt: { $ne: null } })
        .select('requestId status camp familySize approvedAt checkedInAt plannedDepartureAt checkoutNotifiedAt checkedOutAt reservationExpiresAt assistanceRequest +contactName +contactPhone +supplyIssues')
        .populate('camp', STAY_CAMP_FIELDS)
        .populate('assistanceRequest', 'requestId')
        .sort({ updatedAt: -1, _id: -1 }).limit(200).lean(),
    ]);
    res.json({
      success: true,
      data: {
        admissionCamps: camps.filter((camp) => camp.operationalStatus === 'open' && camp.verificationStatus === 'verified')
          .map((camp) => ({ id: camp._id, name: camp.name, available: camp.capacity.available })),
        assistance: assistance.map(({ _id, receivingCenter, resolution, shelterStay, ...request }) => ({
          ...request,
          centerName: receivingCenter?.name || null,
          resolutionOutcome: resolution?.outcome || null,
          resolutionNote: resolution?.note || '',
          shelterStay: shelterStay || null,
        })),
        shelter: shelter.map((request) => {
          const issue = request.supplyIssues?.at(-1);
          return {
            ...shelterStayView(request),
            assistanceRequestId: request.assistanceRequest?.requestId || null,
            approvedAt: request.approvedAt,
            reservationExpiresAt: request.reservationExpiresAt,
            centerName: request.camp?.name || null,
            contactName: request.contactName,
            contactPhone: request.contactPhone,
            latestSupplyIssue: issue ? { resource: issue.resource, quantity: issue.quantity, unit: issue.unit, issuedAt: issue.issuedAt } : null,
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.centerId) filter.centerId = idFilter(req.query.centerId)._id;
    const query = GuestStay.find(await stayFilter(req, filter));
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const pattern = new RegExp(escapeRegex(req.query.search.trim().slice(0, 100)), 'i');
      query.and([{ $or: ['firstName', 'lastName', 'mobilePhone', 'email'].map((key) => ({ [key]: pattern })) }]);
    }
    res.json((await query.sort({ createdAt: -1 }).lean()).map(view));
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const id = idFilter(req.body?.centerId);
    const filters = await getCenterFilters(req.user);
    const camp = await ReliefCamp.exists({ $and: [id, filters.camps] });
    if (!camp && !await ReliefCenter.exists({ $and: [id, filters.legacy] })) throw fail(404, 'Managed center not found.');
    const centerType = camp ? 'camp' : 'legacy';
    const entry = { ...editable(req.body), centerId: id._id, centerType };
    const result = await mongoose.connection.transaction(async (session) => {
      const campId = await adjustCapacity(id._id, centerType, req.user, -1, session);
      const [guest] = await GuestStay.create([entry], { session });
      return { guest, campId };
    });
    if (result.campId) publishCampUpdate(result.campId, 'guest_checked_in');
    await notifyGuestStay(id._id, centerType);
    res.status(201).json(view(result.guest.toObject()));
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const guest = await GuestStay.findOne(await stayFilter(req, idFilter(req.params.id))).lean();
    if (!guest) throw fail(404, 'Guest not found.');
    res.json(view(guest));
  } catch (error) {
    next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const guest = await GuestStay.findOne(await stayFilter(req, idFilter(req.params.id)));
    if (!guest) throw fail(404, 'Guest not found.');
    guest.set(editable(req.body));
    await guest.save();
    await notifyGuestStay(guest.centerId, guest.centerType);
    res.json(view(guest.toObject()));
  } catch (error) {
    next(error);
  }
});

router.post('/:id/checkout-notice', async (req, res, next) => {
  try {
    const filter = await stayFilter(req, idFilter(req.params.id));
    const guest = await GuestStay.findOneAndUpdate({ ...filter, checkedOutAt: null, checkoutNotifiedAt: null }, {
      $set: { checkoutNotifiedAt: new Date(), checkoutNotifiedBy: req.user._id },
    }, { returnDocument: 'after' });
    if (guest) {
      await notifyGuestStay(guest.centerId, guest.centerType);
      return res.json(view(guest.toObject()));
    }
    const existing = await GuestStay.findOne(filter).lean();
    if (!existing) throw fail(404, 'Guest not found.');
    if (existing.checkedOutAt) throw fail(409, 'This guest already departed.');
    return res.json(view(existing));
  } catch (error) {
    next(error);
  }
});

router.post('/:id/checkout', async (req, res, next) => {
  try {
    const filter = await stayFilter(req, idFilter(req.params.id));
    const result = await mongoose.connection.transaction(async (session) => {
      const guest = await GuestStay.findOne(filter).session(session);
      if (!guest) throw fail(404, 'Guest not found.');
      if (guest.checkedOutAt) return { guest, changed: false };
      if (!guest.checkoutNotifiedAt) throw fail(409, 'Send the government checkout notice before recording departure.');
      const campId = await adjustCapacity(guest.centerId, guest.centerType, req.user, 1, session);
      guest.checkedOutAt = new Date();
      await guest.save({ session });
      return { guest, campId, changed: true };
    });
    if (result.campId) publishCampUpdate(result.campId, 'guest_checked_out');
    if (result.changed) await notifyGuestStay(result.guest.centerId, result.guest.centerType);
    return res.json(view(result.guest.toObject()));
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const removed = await mongoose.connection.transaction(async (session) => {
      const guest = await GuestStay.findOne(await stayFilter(req, idFilter(req.params.id))).session(session);
      if (!guest) throw fail(404, 'Guest not found.');
      if (!guest.checkedOutAt) throw fail(409, 'Record the guest’s departure before deleting their record.');
      await guest.deleteOne({ session });
      return { centerId: guest.centerId, centerType: guest.centerType };
    });
    await notifyGuestStay(removed.centerId, removed.centerType);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;
