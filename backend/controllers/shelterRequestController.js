const { scopeFor, inside } = require('../services/operationalScope');
const crypto = require('crypto');
const mongoose = require('mongoose');
const EmergencyCamp = require('../models/ReliefCamp');
const ShelterRequest = require('../models/ShelterRequest');
const EmergencyRequest = require('../models/EmergencyRequest');
const Notification = require('../models/Notification');
const requestRealtime = require('../services/requestRealtime');
const pushService = require('../services/pushService');
const { publishCampUpdate } = require('../services/campEvents');
const { changeCampOccupancy } = require('../services/campAdmissionAllocations');
const { STAY_CAMP_FIELDS, shelterStayView } = require('../services/shelterStayView');

const reservationLifetimeMs = 2 * 60 * 60 * 1000;
const trackingLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode, publicMessage: message });
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const actorRole = (req) => req.user?.role || 'Guest';
const actorId = (req) => req.user?._id || null;
const dayMs = 24 * 60 * 60 * 1000;
const dischargeDateFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});

const readStayDays = (days) => {
  if (days === undefined || days === null) return null;
  if (!Number.isInteger(days) || days < 1 || days > 365) throw httpError(400, 'Planned stay must be from 1 to 365 days.');
  return days;
};

const trackingCredentials = (req) => {
  const token = req.header('X-Tracking-Token');
  const idempotencyKey = req.header('Idempotency-Key');
  if (!token || token.length < 32 || token.length > 200) {
    throw httpError(400, 'A secure tracking token is required.');
  }
  if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 200) {
    throw httpError(400, 'A valid Idempotency-Key header is required.');
  }
  return { token, tokenHash: hash(token), idempotencyKey };
};

const beginTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } catch (error) {
    if (/Transaction numbers are only allowed|replica set|mongos/i.test(error.message || '')) {
      throw httpError(503, 'Shelter capacity changes require MongoDB transactions (a replica-set or sharded deployment). No reservation was confirmed.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
};

const canManageCamp = (req, camp) => (req.user.role === 'Government' && inside(req.user.operationalRegion, camp.location))
  || (req.user.role === 'Relief_Staff' && String(camp.manager || '') === String(req.user._id));

const admitAssistanceGuest = async (req, res, next) => {
  try {
    const { campId, people } = req.body || {};
    if (!mongoose.isValidObjectId(campId)) throw httpError(400, 'Choose a managed camp.');
    if (!Number.isInteger(people) || people < 1 || people > 100) throw httpError(400, 'Enter the number of people checking in.');
    const days = readStayDays(req.body?.stayDays);
    let stay;
    let camp;
    let created = false;
    await beginTransaction(async (session) => {
      created = false;
      const assistance = await EmergencyRequest.findOne({ ...scopeFor(req.user), requestId: req.params.requestId })
        .select('+contactName +contactPhone').session(session);
      if (!assistance) throw httpError(404, 'Assistance request was not found.');
      if (req.user.role !== 'Government' && String(assistance.assignedResponder || '') !== String(req.user._id)) {
        throw httpError(403, 'Only the assigned responder or government team can register this stay.');
      }
      if (!assistance.acceptedAt || ['cancelled', 'rejected'].includes(assistance.status)) {
        throw httpError(409, 'Verify and accept the assistance request before registering a stay.');
      }
      if (people > assistance.affectedPeople) throw httpError(400, 'Check-in cannot exceed the number of people on the assistance request.');
      camp = await EmergencyCamp.findById(campId).session(session);
      if (!camp || !canManageCamp(req, camp)) throw httpError(403, 'Choose a camp you manage.');
      if (assistance.shelterStay) {
        stay = await ShelterRequest.findById(assistance.shelterStay).session(session);
        if (!stay || String(stay.camp) !== String(camp._id) || stay.familySize !== people || stay.status !== 'checked_in') {
          throw httpError(409, 'This request already has a stay. Open the existing stay in Guest Information.');
        }
        return;
      }
      const admitted = await changeCampOccupancy({
        _id: camp._id,
        verificationStatus: 'verified',
        operationalStatus: 'open',
      }, people, { session });
      if (!admitted) throw httpError(409, 'The camp must be verified and open with enough free beds.');

      const now = new Date();
      const plannedDepartureAt = days ? new Date(now.getTime() + days * dayMs) : null;
      const trackingExpiresAt = new Date((plannedDepartureAt?.getTime() ?? now.getTime()) + trackingLifetimeMs);
      [stay] = await ShelterRequest.create([{
        requester: assistance.requester,
        assistanceRequest: assistance._id,
        camp: camp._id,
        familySize: people,
        contactName: assistance.contactName,
        contactPhone: assistance.contactPhone,
        trackingTokenHash: hash(crypto.randomBytes(32).toString('base64url')),
        trackingExpiresAt,
        status: 'checked_in',
        approvedAt: now,
        checkedInAt: now,
        plannedDepartureAt,
        statusHistory: [{ status: 'checked_in', actor: actorId(req), actorRole: actorRole(req), note: 'Staff confirmed physical check-in from the assistance request.', at: now }],
      }], { session });
      assistance.shelterStay = stay._id;
      if (assistance.trackingExpiresAt < trackingExpiresAt) assistance.trackingExpiresAt = trackingExpiresAt;
      await assistance.save({ session });
      created = true;
    });
    if (created) {
      await requestRealtime.notifyShelterRequest(stay, camp);
      publishCampUpdate(camp.campId, 'shelter_capacity_updated');
    }
    return res.status(created ? 201 : 200).json({ success: true, data: { requestId: stay.requestId, status: stay.status } });
  } catch (error) {
    return next(error);
  }
};

const createShelterRequest = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.campId)) throw httpError(400, 'Camp ID is invalid.');
    const familySize = Number(req.body?.familySize);
    if (!Number.isInteger(familySize) || familySize < 1 || familySize > 30) {
      throw httpError(400, 'Family size must be an integer from 1 to 30.');
    }
    const contactName = req.body?.contactName || '';
    const contactPhone = req.body?.contactPhone || '';
    if (typeof contactName !== 'string' || contactName.length > 100) throw httpError(400, 'Contact name must be 100 characters or fewer.');
    if (typeof contactPhone !== 'string' || contactPhone.length > 40) throw httpError(400, 'Contact phone must be 40 characters or fewer.');
    const credentials = trackingCredentials(req);
    const camp = await EmergencyCamp.findById(req.params.campId).select('name campId manager verificationStatus operationalStatus location');
    if (!camp) throw httpError(404, 'Relief camp was not found.');
    if (camp.verificationStatus !== 'verified' || camp.operationalStatus !== 'open') {
      throw httpError(409, 'Shelter requests are only available for verified, open relief camps.');
    }

    const duplicate = await ShelterRequest.findOne({ idempotencyKey: credentials.idempotencyKey })
      .select('+trackingTokenHash');
    if (duplicate) {
      if (!requestRealtime.matchesHash(credentials.token, duplicate.trackingTokenHash)) {
        throw httpError(409, 'This submission key was already used. Use a new request form.');
      }
      return res.status(200).json({
        success: true,
        data: { requestId: duplicate.requestId, status: duplicate.status, createdAt: duplicate.createdAt, duplicate: true },
      });
    }

    const request = await ShelterRequest.create({
      idempotencyKey: credentials.idempotencyKey,
      trackingTokenHash: credentials.tokenHash,
      trackingExpiresAt: new Date(Date.now() + trackingLifetimeMs),
      requester: actorId(req),
      camp: camp._id,
      familySize,
      contactName: contactName.trim(),
      contactPhone: contactPhone.trim(),
      statusHistory: [{ status: 'requested', actor: actorId(req), actorRole: actorRole(req), note: 'Shelter request received.' }],
    });
    await requestRealtime.notifyShelterRequest(request, camp, { isNew: true });
    return res.status(201).json({
      success: true,
      message: 'Shelter request received. Space is not reserved until the camp confirms approval.',
      data: {
        requestId: request.requestId,
        trackingToken: credentials.token,
        status: request.status,
        camp: { id: camp.id, campId: camp.campId, name: camp.name },
        createdAt: request.createdAt,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const shelterRequestView = (request) => ({
  ...shelterStayView(request),
  reservationExpiresAt: request.reservationExpiresAt,
  approvedAt: request.approvedAt,
  statusHistory: (request.statusHistory ?? []).map(({ status, actorRole, note, at }) => ({ status, actorRole, note, at })),
  createdAt: request.createdAt,
  updatedAt: request.updatedAt,
});

const listMyShelterRequests = async (req, res, next) => {
  try {
    const requests = await ShelterRequest.find({ requester: req.user._id })
      .sort({ createdAt: -1 }).limit(50)
      .populate('camp', STAY_CAMP_FIELDS).lean();
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: requests.map(shelterRequestView) });
  } catch (error) {
    next(error);
  }
};

const trackShelterRequest = async (req, res, next) => {
  try {
    const request = await ShelterRequest.findOne({ requestId: req.params.requestId })
      .select('+trackingTokenHash')
      .populate('camp', STAY_CAMP_FIELDS)
      .lean();
    if (!request) throw httpError(404, 'Shelter request was not found.');
    const isOwner = req.user && request.requester && String(req.user._id) === String(request.requester);
    const token = req.header('X-Tracking-Token');
    if (!isOwner && (
      !token
      || !requestRealtime.matchesHash(token, request.trackingTokenHash)
      || request.trackingExpiresAt <= new Date()
    )) {
      throw httpError(403, 'A valid request tracking token is required.');
    }
    return res.json({
      success: true,
      data: shelterRequestView(request),
    });
  } catch (error) {
    return next(error);
  }
};

const listManagedShelterRequests = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) {
      const allowed = ['requested', 'approving', 'approved', 'waitlisted', 'rejected', 'cancelled', 'checked_in', 'checked_out', 'expired'];
      if (!allowed.includes(req.query.status)) throw httpError(400, 'Invalid shelter request status.');
      filter.status = req.query.status;
    }
    if (req.query.campId && !mongoose.isValidObjectId(req.query.campId)) throw httpError(400, 'Camp ID is invalid.');
    const camps = await EmergencyCamp.find(req.user.role === 'Government'
      ? { ...scopeFor(req.user), ...(req.query.campId ? { _id: req.query.campId } : {}) }
      : { manager: req.user._id })
      .select('_id campId manager name');
    if (req.user.role === 'Relief_Staff' && req.query.campId
      && !camps.some((camp) => String(camp._id) === String(req.query.campId))) {
      throw httpError(403, 'You may only manage shelter requests for your assigned camp.');
    }
    const campIds = camps.map((camp) => camp._id);
    filter.camp = { $in: campIds };
    const requests = await ShelterRequest.find(filter)
      .select('+contactName +contactPhone')
      .sort({ createdAt: -1 })
      .limit(200)
      .populate('camp', STAY_CAMP_FIELDS)
      .lean();
    return res.json({
      success: true,
      data: requests.map((request) => ({
        requestId: request.requestId,
        status: request.status,
        familySize: request.familySize,
        contactName: request.contactName,
        contactPhone: request.contactPhone,
        camp: request.camp,
        reservationExpiresAt: request.reservationExpiresAt,
        checkedInAt: request.checkedInAt,
        plannedDepartureAt: request.plannedDepartureAt,
        checkoutNotifiedAt: request.checkoutNotifiedAt,
        checkedOutAt: request.checkedOutAt,
        statusHistory: request.statusHistory,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
};

const updateShelterRequest = async (req, res, next) => {
  try {
    const { action, note } = req.body || {};
    const validActions = ['approve', 'waitlist', 'reject', 'check_in', 'plan_stay', 'issue_supplies', 'notify_checkout', 'check_out', 'cancel'];
    if (!validActions.includes(action)) throw httpError(400, 'Unsupported shelter request action.');
    const days = ['check_in', 'plan_stay'].includes(action) ? readStayDays(req.body?.stayDays) : null;
    if (action === 'plan_stay' && !days) throw httpError(400, 'Enter the planned number of days.');
    const { resource, quantity, operationId } = req.body || {};
    if (action === 'issue_supplies' && (!['food', 'water', 'medicine'].includes(resource)
      || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000000
      || typeof operationId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(operationId))) {
      throw httpError(400, 'Enter a supply type and a positive whole quantity in the camp’s recorded unit.');
    }
    const initialRequest = await ShelterRequest.findOne({ requestId: req.params.requestId })
      .select('+trackingTokenHash +contactName +contactPhone');
    if (!initialRequest) throw httpError(404, 'Shelter request was not found.');
    const camp = await EmergencyCamp.findById(initialRequest.camp);
    if (!camp) throw httpError(404, 'Relief camp was not found.');

    const requesterAction = action === 'cancel';
    if (requesterAction) {
      const isOwner = req.user && initialRequest.requester
        && String(req.user._id) === String(initialRequest.requester);
      const token = req.header('X-Tracking-Token');
      const hasGuestToken = token
        && requestRealtime.matchesHash(token, initialRequest.trackingTokenHash)
        && initialRequest.trackingExpiresAt > new Date();
      if (!isOwner && !hasGuestToken) throw httpError(403, 'A valid request tracking token is required.');
    } else if (!req.user || !canManageCamp(req, camp)) {
      throw httpError(403, 'Only the assigned camp manager or government administrator can manage this request.');
    }

    let updatedRequest;
    let updatedCamp;
    let capacityChanged;
    let stockChanged;
    await beginTransaction(async (session) => {
      stockChanged = false;
      const query = ShelterRequest.findById(initialRequest._id).session(session);
      if (action === 'issue_supplies') query.select('+supplyIssues');
      const request = await query;
      const currentCamp = await EmergencyCamp.findById(camp._id).session(session);
      if (!request || !currentCamp) throw httpError(404, 'Shelter request or camp was not found.');
      if (!requesterAction && !canManageCamp(req, currentCamp)) {
        throw httpError(403, 'Only the assigned camp manager or government administrator can manage this request.');
      }

      capacityChanged = ['approve', 'check_in', 'check_out'].includes(action)
        || (action === 'cancel' && request.status === 'approved');
      const now = new Date();
      if (action === 'approve') {
        if (!['requested', 'waitlisted'].includes(request.status)) {
          throw httpError(409, 'Only requested or waitlisted shelter requests can be approved.');
        }
        const capacityUpdate = await EmergencyCamp.updateOne({
          _id: currentCamp._id,
          verificationStatus: 'verified',
          operationalStatus: 'open',
          'capacity.available': { $gte: request.familySize },
        }, {
          $inc: {
            'capacity.available': -request.familySize,
            'capacity.reserved': request.familySize,
          },
          $set: { lastUpdated: now },
        }, { session });
        if (!capacityUpdate.modifiedCount) throw httpError(409, 'There is not enough verified available capacity for this request.');
        request.status = 'approved';
        request.approvedAt = now;
        request.reservationExpiresAt = new Date(now.getTime() + reservationLifetimeMs);
      } else if (action === 'waitlist' || action === 'reject') {
        if (!['requested', 'waitlisted'].includes(request.status)) {
          throw httpError(409, 'Only new or waitlisted shelter requests can be changed this way.');
        }
        request.status = action === 'waitlist' ? 'waitlisted' : 'rejected';
      } else if (action === 'check_in') {
        if (request.status !== 'approved' || !request.reservationExpiresAt || request.reservationExpiresAt <= now) {
          throw httpError(409, 'Only an unexpired approved request can check in.');
        }
        const admitted = await changeCampOccupancy({ _id: currentCamp._id }, request.familySize, { session, reserved: true, now });
        if (!admitted) throw httpError(409, 'Reserved capacity no longer matches this request.');
        request.status = 'checked_in';
        request.checkedInAt = now;
        request.plannedDepartureAt = days ? new Date(now.getTime() + days * dayMs) : null;
        request.reservationExpiresAt = null;
      } else if (action === 'plan_stay') {
        if (request.status !== 'checked_in' || !request.checkedInAt) throw httpError(409, 'Only a checked-in stay can be planned.');
        const departure = new Date(request.checkedInAt.getTime() + days * dayMs);
        if (departure <= now) throw httpError(400, 'The planned departure must be in the future.');
        request.plannedDepartureAt = departure;
      } else if (action === 'issue_supplies') {
        const previous = request.supplyIssues.find((entry) => entry.operationId === operationId);
        if (previous) {
          if (previous.resource !== resource || previous.quantity !== quantity) throw httpError(409, 'This supply entry was already used.');
          updatedRequest = request;
          updatedCamp = currentCamp;
          return;
        }
        if (request.status !== 'checked_in') throw httpError(409, 'Supplies can only be recorded for a checked-in stay.');
        const stock = currentCamp.resources?.[resource];
        if (!Number.isFinite(stock?.quantity) || stock.quantity < quantity) {
          throw httpError(409, 'The camp has insufficient recorded stock. Check the inventory first.');
        }
        const path = `resources.${resource}`;
        const remaining = stock.quantity - quantity;
        await EmergencyCamp.updateOne({ _id: currentCamp._id }, { $set: {
          [`${path}.quantity`]: remaining,
          [`${path}.status`]: remaining === 0 ? 'unavailable' : stock.status === 'limited' ? 'limited' : 'available',
          [`${path}.updatedAt`]: now,
          lastUpdated: now,
        } }, { session });
        request.supplyIssues.push({ resource, quantity, unit: stock.unit, issuedAt: now, issuedBy: actorId(req), operationId });
        stockChanged = true;
      } else if (action === 'notify_checkout') {
        if (request.status !== 'checked_in') throw httpError(409, 'A checkout notice requires an active stay.');
        if (request.checkoutNotifiedAt) {
          updatedRequest = request;
          updatedCamp = currentCamp;
          return;
        }
        request.checkoutNotifiedAt = now;
        request.checkoutNotifiedBy = actorId(req);
      } else if (action === 'check_out') {
        if (request.status !== 'checked_in') throw httpError(409, 'Only checked-in guests can check out.');
        if (!request.checkoutNotifiedAt) throw httpError(409, 'Send the government checkout notice before recording departure.');
        const departed = await changeCampOccupancy({ _id: currentCamp._id }, -request.familySize, { session, now });
        if (!departed) throw httpError(409, 'Camp occupancy no longer matches this stay. Check the camp’s bed records before checkout.');
        request.status = 'checked_out';
        request.checkedOutAt = now;
        if (request.requester) {
          await Notification.create([{
            title: 'Shelter departure recorded',
            message: `Your stay at ${currentCamp.name} ended on ${dischargeDateFormat.format(now)} IST. Shelter reference ${request.requestId}.`,
            type: 'Info', priority: 'Low', buzzer: { enabled: false, vibration: false, sound: false },
            targetAudience: { userIds: [request.requester] }, createdBy: actorId(req),
          }], { session });
        }
      } else if (action === 'cancel') {
        if (!['requested', 'waitlisted', 'approved'].includes(request.status)) {
          throw httpError(409, 'This shelter request can no longer be cancelled.');
        }
        if (request.status === 'approved') {
          const capacityUpdate = await EmergencyCamp.updateOne({
            _id: currentCamp._id,
            'capacity.reserved': { $gte: request.familySize },
          }, {
            $inc: {
              'capacity.available': request.familySize,
              'capacity.reserved': -request.familySize,
            },
            $set: { lastUpdated: now },
          }, { session });
          if (!capacityUpdate.modifiedCount) throw httpError(409, 'Reserved capacity no longer matches this request.');
        }
        request.status = 'cancelled';
        request.reservationExpiresAt = null;
      }

      if (action !== 'issue_supplies') request.statusHistory.push({
        status: request.status,
        actor: actorId(req),
        actorRole: actorRole(req),
        note: action === 'plan_stay' ? 'Camp staff updated the planned departure.'
          : action === 'check_out' ? 'Camp staff confirmed the guests departed and released their beds.'
            : action === 'notify_checkout' ? 'Camp staff sent the government team a checkout notice.'
              : typeof note === 'string' ? note.trim().slice(0, 500) : '',
        at: now,
      });
      if (['check_in', 'plan_stay', 'check_out'].includes(action)) {
        const end = action === 'check_out' ? now : request.plannedDepartureAt || now;
        const expiry = new Date(end.getTime() + trackingLifetimeMs);
        if (request.trackingExpiresAt < expiry) request.trackingExpiresAt = expiry;
        if (request.assistanceRequest) {
          await EmergencyRequest.updateOne({ _id: request.assistanceRequest }, { $max: { trackingExpiresAt: expiry } }, { session });
        }
      }
      await request.save({ session });
      updatedRequest = request;
      updatedCamp = currentCamp;
    });

    await requestRealtime.notifyShelterRequest(updatedRequest, updatedCamp);
    if (action === 'check_out' && updatedRequest.requester) {
      await pushService.sendEventToUser(updatedRequest.requester, 'notifications_updated', {});
    }
    if (capacityChanged) {
      publishCampUpdate(updatedCamp.campId, 'shelter_capacity_updated');
    }
    if (stockChanged) publishCampUpdate(updatedCamp.campId, 'resources_updated');
    return res.json({
      success: true,
      data: {
        requestId: updatedRequest.requestId,
        status: updatedRequest.status,
        reservationExpiresAt: updatedRequest.reservationExpiresAt,
        checkedOutAt: updatedRequest.checkedOutAt,
        checkoutNotifiedAt: updatedRequest.checkoutNotifiedAt,
        plannedDepartureAt: updatedRequest.plannedDepartureAt,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const expireShelterReservations = async () => {
  const expired = await ShelterRequest.find({
    status: 'approved',
    reservationExpiresAt: { $lte: new Date() },
  }).select('_id camp familySize requestId').limit(100);

  for (const candidate of expired) {
    try {
      let updatedRequest;
      await beginTransaction(async (session) => {
        const request = await ShelterRequest.findOne({
          _id: candidate._id,
          status: 'approved',
          reservationExpiresAt: { $lte: new Date() },
        }).session(session);
        if (!request) return;
        const campUpdate = await EmergencyCamp.updateOne({
          _id: request.camp,
          'capacity.reserved': { $gte: request.familySize },
        }, {
          $inc: {
            'capacity.available': request.familySize,
            'capacity.reserved': -request.familySize,
          },
          $set: { lastUpdated: new Date() },
        }, { session });
        if (!campUpdate.modifiedCount) throw new Error(`Reserved capacity reconciliation failed for ${request.requestId}`);
        request.status = 'expired';
        request.reservationExpiresAt = null;
        request.statusHistory.push({
          status: 'expired',
          actorRole: 'System',
          note: 'Reservation expired and capacity was released.',
        });
        await request.save({ session });
        updatedRequest = request;
      });
      if (updatedRequest) {
        const camp = await EmergencyCamp.findById(updatedRequest.camp).select('campId manager location');
        if (camp) {
          await requestRealtime.notifyShelterRequest(updatedRequest, camp);
          publishCampUpdate(camp.campId, 'shelter_reservation_expired');
        }
      }
    } catch (error) {
      console.error(`Shelter reservation expiry failed for ${candidate.requestId}:`, error.message);
    }
  }
};

module.exports = {
  admitAssistanceGuest,
  createShelterRequest,
  expireShelterReservations,
  listManagedShelterRequests,
  listMyShelterRequests,
  trackShelterRequest,
  updateShelterRequest,
};
