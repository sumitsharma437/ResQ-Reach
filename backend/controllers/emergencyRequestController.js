const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const ReliefCamp = require('../models/ReliefCamp');
const EmergencyRequest = require('../models/EmergencyRequest');
const { STAY_CAMP_FIELDS, shelterStayView } = require('../services/shelterStayView');
const requestRealtime = require('../services/requestRealtime');
const pushService = require('../services/pushService');
const { escapeRegex } = require('../utils/geo');
const { eligibleResponderFilter, recommendations, receivingCamp, validPoint } = require('../services/emergencyRouting');
const {
  active, pending, working, incidentState, CATEGORY_QUALIFICATIONS,
  canAssign,
  canTransition,
  RESOLUTION_OUTCOMES,
  responderCanHandle,
  urgencyForCategory,
} = require('../services/emergencyRequestPolicy');

const categories = new Set(['medical', 'trapped', 'flood', 'food', 'shelter', 'other']);
const statusGroups = { active, pending, operations: working };
const { scopeFor, inside, verifiedFor, rosterFor: responderRosterFilter } = require('../services/operationalScope');
const trackingLifetimeMs = 30 * 24 * 60 * 60 * 1000;

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const makeToken = () => crypto.randomBytes(32).toString('base64url');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const actorRole = (req) => req.user?.role || 'Guest';
const actorId = (req) => req.user?._id || null;
const safeEqual = (value, storedHash) => requestRealtime.matchesHash(value, storedHash);
const sendError = (next, error) => next(error);


const parseLocation = (input) => {
  if (![input?.latitude, input?.longitude].every(value => typeof value === 'number'
    || (typeof value === 'string' && value.trim()))) {
    throw httpError(400, 'A valid latitude and longitude are required.');
  }
  const latitude = Number(input?.latitude);
  const longitude = Number(input?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw httpError(400, 'A valid latitude and longitude are required.');
  }
  const accuracy = input?.accuracyMeters === undefined || input?.accuracyMeters === null
    ? null
    : Number(input.accuracyMeters);
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000)) {
    throw httpError(400, 'Location accuracy must be between 0 and 100000 meters.');
  }
  return {
    point: { type: 'Point', coordinates: [longitude, latitude] },
    accuracy,
  };
};

const validateTrackingCredentials = (req) => {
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

const requestView = (request) => ({
  requestId: request.requestId,
  category: request.category,
  urgency: request.urgency,
  affectedPeople: request.affectedPeople,
  description: request.description,
  location: request.location,
  locationAccuracyMeters: request.locationAccuracyMeters,
  selectedCamp: request.selectedCamp,
  receivingCenter: request.receivingCenter || null,
  acceptedAt: request.acceptedAt || null,
  arrivedAt: request.arrivedAt || null,
  resolvedAt: request.resolvedAt || null,
  resolutionOutcome: request.resolution?.outcome || null,
  state: incidentState(request.status), status: request.status,
  escalatedAt: request.escalatedAt,
  assignedResponder: request.assignedResponder
    ? { id: request.assignedResponder._id, name: request.assignedResponder.name }
    : null,
  statusHistory: (request.statusHistory || []).map((entry) => ({
    status: entry.status,
    action: entry.action,
    actorRole: entry.actorRole,
    note: entry.note,
    at: entry.at,
  })),
  requesterMarkedSafeAt: request.requesterMarkedSafeAt,
  createdAt: request.createdAt,
  updatedAt: request.updatedAt,
});

const findOwnedRequest = async (requestId, req, { includeLocation = false } = {}) => {
  const query = EmergencyRequest.findOne({ requestId })
    .select('+trackingTokenHash')
    .populate('assignedResponder', 'name');
  if (includeLocation) query.select('+locationSharing.tokenHash +locationSharing.currentCoordinates');
  const request = await query;
  if (!request) throw httpError(404, 'Emergency request was not found.');

  const isOwner = req.user && request.requester && String(request.requester) === String(req.user._id);
  const token = req.header('X-Tracking-Token');
  const hasGuestToken = token && safeEqual(token, request.trackingTokenHash)
    && request.trackingExpiresAt > new Date();
  if (!isOwner && !hasGuestToken) throw httpError(403, 'A valid request tracking token is required.');
  return request;
};

const submitEmergencyRequest = async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!categories.has(body.category)) throw httpError(400, 'Choose a valid emergency category.');
    const affectedPeople = Number(body.affectedPeople);
    if (!Number.isInteger(affectedPeople) || affectedPeople < 1 || affectedPeople > 100) {
      throw httpError(400, 'Affected people must be an integer from 1 to 100.');
    }
    if (typeof body.description !== 'undefined'
      && (typeof body.description !== 'string' || body.description.length > 1000)) {
      throw httpError(400, 'Description must be 1000 characters or fewer.');
    }
    if (typeof body.contactName !== 'undefined'
      && (typeof body.contactName !== 'string' || body.contactName.length > 100)) {
      throw httpError(400, 'Contact name must be 100 characters or fewer.');
    }
    if (typeof body.contactPhone !== 'undefined'
      && (typeof body.contactPhone !== 'string' || body.contactPhone.length > 40)) {
      throw httpError(400, 'Contact phone must be 40 characters or fewer.');
    }
    const location = parseLocation(body.location);
    const credentials = validateTrackingCredentials(req);

    if (body.selectedCamp && !mongoose.isValidObjectId(body.selectedCamp)) {
      throw httpError(400, 'Selected camp ID is invalid.');
    }
    const findDuplicate = () => EmergencyRequest.findOne({ idempotencyKey: credentials.idempotencyKey })
      .select('requestId status receivingCenter createdAt trackingExpiresAt +trackingTokenHash').lean();
    const sendDuplicate = (duplicate) => {
      if (!safeEqual(credentials.token, duplicate.trackingTokenHash)) {
        throw httpError(409, 'This submission key was already used. Use a new request form.');
      }
      return res.status(200).json({
        success: true,
        data: {
          requestId: duplicate.requestId,
          state: incidentState(duplicate.status), status: duplicate.status,
          receivingCenter: duplicate.receivingCenter || null,
          createdAt: duplicate.createdAt,
          trackingExpiresAt: duplicate.trackingExpiresAt,
          duplicate: true,
        },
      });
    };
    const duplicate = await findDuplicate();
    if (duplicate) return sendDuplicate(duplicate);

    const selectedCamp = body.selectedCamp
      ? await ReliefCamp.findOne({ _id: body.selectedCamp, verificationStatus: 'verified', operationalStatus: 'open' }).select('_id').lean()
      : null;
    if (body.selectedCamp && !selectedCamp) throw httpError(404, 'Selected relief camp was not found.');

    const request = new EmergencyRequest({
      idempotencyKey: credentials.idempotencyKey,
      requester: actorId(req),
      trackingTokenHash: credentials.tokenHash,
      trackingExpiresAt: new Date(Date.now() + trackingLifetimeMs),
      category: body.category,
      urgency: urgencyForCategory(body.category),
      affectedPeople,
      description: (body.description || '').trim(),
      contactName: (body.contactName || '').trim(),
      contactPhone: (body.contactPhone || '').trim(),
      location: location.point,
      locationAccuracyMeters: location.accuracy,
      selectedCamp: selectedCamp?._id || null,
      statusHistory: [{ status: 'submitted', actor: actorId(req), actorRole: actorRole(req), note: 'Request received by the government assistance queue.' }],
    });
    try {
      await request.save();
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.idempotencyKey) throw error;
      const concurrentDuplicate = await findDuplicate();
      if (!concurrentDuplicate) throw error;
      return sendDuplicate(concurrentDuplicate);
    }

    await requestRealtime.notifyEmergencyRequest(request, { isNew: true });
    return res.status(201).json({
      success: true,
      message: 'Request queued for government review and assignment.',
      data: {
        requestId: request.requestId,
        trackingToken: credentials.token,
        state: incidentState(request.status), status: request.status,
        receivingCenter: request.receivingCenter,
        createdAt: request.createdAt,
        trackingExpiresAt: request.trackingExpiresAt,
      },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const trackEmergencyRequest = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req);
    const stay = request.shelterStay ? await EmergencyRequest.populate(request, {
      path: 'shelterStay',
      select: 'requestId status familySize camp checkedInAt plannedDepartureAt checkoutNotifiedAt checkedOutAt',
      populate: { path: 'camp', select: STAY_CAMP_FIELDS },
    }) : null;
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, data: { ...requestView(request), shelterStay: stay?.shelterStay ? shelterStayView(stay.shelterStay) : null } });
  } catch (error) {
    return sendError(next, error);
  }
};

const listMyEmergencyRequests = async (req, res, next) => {
  try {
    const requests = await EmergencyRequest.find({ requester: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('assignedResponder', 'name')
      .populate('shelterStay', 'checkedInAt checkedOutAt')
      .lean();
    return res.json({ success: true, data: requests.map((request) => ({
      ...requestView(request),
      shelterCheckedInAt: request.shelterStay?.checkedInAt || null,
      shelterCheckedOutAt: request.shelterStay?.checkedOutAt || null,
    })) });
  } catch (error) {
    return sendError(next, error);
  }
};

const listEmergencyRequests = async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const filter = scopeFor(req.user);
    for (const field of ['status', 'category', 'urgency']) {
      if (req.query[field]) filter[field] = req.query[field];
    }
    if (filter.category && !categories.has(filter.category)) throw httpError(400, 'Invalid category filter.');
    if (typeof filter.status === 'string' && Object.hasOwn(statusGroups, filter.status)) {
      filter.status = { $in: statusGroups[filter.status] };
    } else if (filter.status && ![...statusGroups.active, 'resolved', 'cancelled', 'rejected'].includes(filter.status)) {
      throw httpError(400, 'Invalid status filter.');
    }
    if (filter.urgency && !['critical', 'high', 'normal'].includes(filter.urgency)) {
      throw httpError(400, 'Invalid urgency filter.');
    }
    if (typeof req.query.requestId === 'string') filter.requestId = req.query.requestId.slice(0, 80);
    if (req.query.responder !== undefined) {
      if (typeof req.query.responder !== 'string' || !mongoose.isValidObjectId(req.query.responder)) {
        throw httpError(400, 'Invalid responder filter.');
      }
      filter.assignedResponder = new mongoose.Types.ObjectId(req.query.responder);
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const match = { $regex: escapeRegex(req.query.q.trim().slice(0, 80)), $options: 'i' };
      filter.$or = [{ requestId: match }, { 'receivingCenter.name': match }];
    }

    const hasCoords = req.query.latitude !== undefined || req.query.longitude !== undefined;
    let geoNear = null;
    if (hasCoords) {
      const location = parseLocation({ latitude: req.query.latitude, longitude: req.query.longitude });
      const radiusKm = Number(req.query.radiusKm || 25);
      if (![1, 5, 10, 25, 50, 100].includes(radiusKm)) throw httpError(400, 'Radius must be 1, 5, 10, 25, 50, or 100 km.');
      geoNear = {
        $geoNear: {
          near: location.point,
          key: 'location',
          distanceField: 'distanceMeters',
          maxDistance: radiusKm * 1000,
          spherical: true,
          query: filter,
        },
      };
    }
    const pipeline = geoNear ? [geoNear] : [{ $match: filter }];
    if (req.query.sort === 'newest' || req.query.sort === 'oldest') {
      const order = req.query.sort === 'oldest' ? 1 : -1;
      pipeline.push({ $sort: { createdAt: order, _id: order } });
    } else if (!geoNear) {
      if (['active', 'pending', 'operations', ...active].includes(req.query.status)) {
        pipeline.push({ $sort: { urgency: 1, createdAt: 1, _id: 1 } });
      } else {
        pipeline.push({ $addFields: { needsAssignment: { $in: ['$status', pending] } } },
          { $sort: { needsAssignment: -1, urgency: 1, createdAt: 1, _id: 1 } });
      }
    }
    pipeline.push(
      { $skip: (page - 1) * limit },
      { $limit: limit },
      {
        $lookup: {
          from: 'users',
          localField: 'assignedResponder',
          foreignField: '_id',
          pipeline: [{ $project: { name: 1 } }],
          as: 'responder',
        },
      },
      { $unwind: { path: '$responder', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          requestId: 1,
          category: 1,
          urgency: 1,
          affectedPeople: 1,
          ...(req.query.compact === 'true' ? {} : { description: 1, contactName: 1, contactPhone: 1, statusHistory: 1 }),
          location: 1,
          locationAccuracyMeters: 1,
          status: 1,
          escalatedAt: 1, acknowledgedAt: 1, inProgressAt: 1, assignedAt: 1, enRouteAt: 1,
          assignedResponder: { id: '$responder._id', name: '$responder.name' },
          receivingCenter: 1,
          acceptedAt: 1,
          arrivedAt: 1,
          resolvedAt: 1,
          resolutionOutcome: '$resolution.outcome',
          ...(req.query.compact === 'true' ? {} : { resolutionNote: '$resolution.note' }),
          requesterMarkedSafeAt: 1,
          selectedCamp: 1,
          createdAt: 1,
          updatedAt: 1,
          distanceMeters: 1,
        },
      },
    );
    const countPipeline = geoNear
      ? [geoNear, { $count: 'total' }]
      : [{ $match: filter }, { $count: 'total' }];
    const [data, count] = await Promise.all([
      EmergencyRequest.aggregate(pipeline),
      filter.requestId ? null : EmergencyRequest.aggregate(countPipeline),
    ]);
    for (const record of data) {
      record.state = incidentState(record.status);
      if (record.statusHistory) record.statusHistory = record.statusHistory.map(({ status, note, actorRole, at, action, team }) =>
        ({ status, note, actorRole, at, action, team }));
    }
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      data,
      ...(filter.requestId && data[0] && active.includes(data[0].status) && req.query.recommendations === 'true'
        ? { recommendations: await recommendations(req.user, data[0]).catch(() => null) } : {}),
      pagination: { page, limit, total: count ? count[0]?.total || 0 : data.length },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const operationInfo = req => {
  const key = req.header('Idempotency-Key');
  if (!key) return {};
  if (key.length < 16 || key.length > 200) throw httpError(400, 'Invalid operation key.');
  return { operation: hash(String(actorId(req)) + ':' + key), fingerprint: hash(req.path + JSON.stringify(req.body || {})) };
};

const loadForAction = async (req, res) => {
  const request = await EmergencyRequest.findOne({ requestId: req.params.requestId, ...scopeFor(req.user) });
  if (!request) throw httpError(404, 'Emergency request was not found.');
  const { operation, fingerprint } = operationInfo(req);
  const saved = operation && request.statusHistory.find(entry => entry.operation === operation);
  if (saved) {
    if (saved.fingerprint !== fingerprint) throw httpError(409, 'Operation key already used.');
    res.json({ success: true, data: { requestId: request.requestId, state: incidentState(saved.status), status: saved.status, duplicate: true } });
    return null;
  }
  return request;
};

const appendHistory = (request, req, status, note, action = status) => {
  if (typeof note !== 'string' || note.length > 500) throw httpError(400, 'Use a note of at most 500 characters.');
  if (!working.includes(status)) {
    request.set('assignmentSlot', undefined);
    request.markModified('assignmentSlot');
    request.set('teamFix', undefined);
    request.markModified('teamFix');
  }
  request.$locals.transition = true;
  request.status = status;
  request.statusHistory.push({ status, action, team: request.assignedResponder?._id || undefined,
    actor: actorId(req), actorRole: actorRole(req), note: note.trim(), ...operationInfo(req) });
};

const getRecommendations = async (req, res, next) => {
  try {
    const request = await EmergencyRequest.findOne({ requestId: req.params.requestId, ...scopeFor(req.user) })
      .select('category location status').lean();
    if (!request || !active.includes(request.status)) throw httpError(404, 'Active incident not found.');
    res.json({ success: true, data: await recommendations(req.user, request) });
  } catch (error) { next(error); }
};

const escalateIncident = async (req, res, next) => {
  try {
    const request = await loadForAction(req, res);
    if (!request) return;
    const reason = req.body?.reason;
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 400) throw httpError(400, 'Give a reason of up to 400 characters.');
    if (!active.includes(request.status) || request.escalatedAt) throw httpError(409, 'Only open, un-escalated incidents can be escalated.');
    request.escalatedAt = new Date();
    request.urgency = 'critical';
    appendHistory(request, req, request.status, 'Escalated to critical priority. ' + reason.trim(), 'escalated');
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) { next(error); }
};

const updateTeamFix = async (req, res, next) => {
  try {
    const revoke = req.method === 'DELETE';
    const at = new Date();
    let change = { $unset: { teamFix: 1 } };
    if (!revoke) {
      if (!await User.exists({ ...verifiedFor(req.user), _id: actorId(req) })) {
        throw httpError(403, 'Active verification required to share a team position.');
      }
      if (req.body?.consent !== true) throw httpError(400, 'Location sharing requires consent.');
      const { point, accuracy } = parseLocation(req.body?.location);
      change = { $set: { teamFix: { coordinates: point.coordinates, accuracy, actor: actorId(req), at,
        expiresAt: new Date(+at + 15 * 60000) } } };
    }
    const result = await EmergencyRequest.findOneAndUpdate({
      ...scopeFor(req.user), requestId: req.params.requestId, assignedResponder: actorId(req), status: { $in: working.slice(1) },
    }, change, { returnDocument: 'after', timestamps: false }).select('location');
    if (!result) throw httpError(403, 'Only the accepted team can share a position on an active operation.');
    await pushService.sendEventToRole('Government', 'operations_map_updated', {}, result.location);
    res.json({ success: true, data: { shared: !revoke, at } });
  } catch (error) { next(error); }
};

const cancelEmergencyRequest = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req);
    if (!canTransition(request.status, 'cancelled')) throw httpError(409, 'This request can no longer be cancelled.');
    appendHistory(request, req, 'cancelled', req.body?.reason || 'Cancelled by requester.');
    request.cancelledAt = new Date();
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) {
    return sendError(next, error);
  }
};

const markRequesterSafe = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req);
    if (['resolved', 'cancelled'].includes(request.status)) throw httpError(409, 'This request is already closed.');
    request.requesterMarkedSafeAt = new Date();
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    return res.json({
      success: true,
      message: 'Your safety confirmation was recorded. It does not mark the assistance request as resolved.',
      data: { requestId: request.requestId, requesterMarkedSafeAt: request.requesterMarkedSafeAt },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const assignResponder = async (req, res, next) => {
  try {
    const { responderId, expectedUpdatedAt } = req.body || {};
    if (!mongoose.isValidObjectId(responderId)) throw httpError(400, 'A valid responder ID is required.');
    const request = await loadForAction(req, res);
    if (!request) return;
    if (!canAssign(request.status)) throw httpError(409, 'This request can no longer be reassigned.');
    if (request.status === 'assigned' && String(request.assignedResponder) === responderId) {
      return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
    }
    if (!validPoint(request.location)) throw httpError(409, 'Confirm the incident location first.');
    if ((request.status === 'assigned' || expectedUpdatedAt !== undefined) && expectedUpdatedAt !== request.updatedAt?.toISOString()) {
      throw httpError(409, 'This request changed. Refresh it before assigning a responder.');
    }

    const responder = await User.findOne({
      ...responderRosterFilter(req.user),
      _id: responderId,
      'responderProfile.verified': true,
      'responderProfile.active': true,
    }).select('name assignedCenter responderProfile operationalRegion').populate('assignedCenter', 'name');
    if (!responder) throw httpError(403, 'Only active, verified relief responders can be assigned.');
    if (!responderCanHandle(request.category, responder.responderProfile.qualifications || [])) {
      throw httpError(403, 'This responder is not verified for the request category.');
    }

    if (!inside(responder.operationalRegion, request.location)) throw httpError(403, 'Outside the team jurisdiction.');
    if (await EmergencyRequest.exists({ assignedResponder: responderId, status: { $in: working } })) {
      throw httpError(409, 'This team already has an active assignment.');
    }
    const previousResponder = request.assignedResponder;
    const camp = await receivingCamp(req.user, responder._id, request);
    request.assignmentSlot = responder._id;
    request.assignedResponder = responder._id;
    request.receivingCenter = camp ? { camp: camp._id, name: camp.name } : { name: responder.assignedCenter?.name || responder.name };
    request.assignedAt = new Date();
    request.acceptedAt = null;
    request.enRouteAt = null;
    request.arrivedAt = null;
    appendHistory(request, req, 'assigned', `Sent to ${request.receivingCenter.name} for verification by government assignment.`, previousResponder ? 'reassigned' : 'assigned');
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request, { previousResponder });
    return res.json({
      success: true,
      message: 'Request assigned to a verified responder. Assignment does not confirm dispatch or acceptance.',
      data: { requestId: request.requestId, state: incidentState(request.status), status: request.status, responder: { id: responder.id, name: responder.name } },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const updateResponderVerification = async (req, res, next) => {
  try {
    const { verified, active, qualifications, expectedUpdatedAt } = req.body || {};
    if (!mongoose.isValidObjectId(req.params.userId)) throw httpError(400, 'A valid responder ID is required.');
    if (typeof verified !== 'boolean') throw httpError(400, 'verified must be a boolean.');
    if (typeof active !== 'undefined' && typeof active !== 'boolean') throw httpError(400, 'active must be a boolean.');
    if (!Array.isArray(qualifications) || qualifications.some((item) => !['medical', 'rescue', 'relief'].includes(item))) {
      throw httpError(400, 'Qualifications must contain only medical, rescue, or relief.');
    }
    const responder = await User.findOne({ ...responderRosterFilter(req.user), _id: req.params.userId });
    if (!responder) throw httpError(404, 'Relief responder was not found.');
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== responder.updatedAt?.toISOString()) {
      throw httpError(409, 'Responder details have changed. Reopen the profile before saving.');
    }
    if (verified && !qualifications.length) throw httpError(400, 'Record a qualification to verify this team.');
    if (await EmergencyRequest.exists({ assignedResponder: responder._id, status: { $in: working } })) {
      throw httpError(409, 'Finish or reassign the active operation before changing eligibility.');
    }
    const profile = {
      verified,
      active: active ?? responder.responderProfile?.active ?? true,
      qualifications: [...new Set(qualifications)],
      verifiedBy: verified ? actorId(req) : null,
      verifiedAt: verified ? new Date() : null,
    };
    const updated = await User.findOneAndUpdate({ _id: responder._id, updatedAt: responder.updatedAt }, {
      $set: { responderProfile: profile },
      $push: { responderAudit: { actor: actorId(req), at: new Date(), verified, active: profile.active, qualifications: profile.qualifications } },
    }, { returnDocument: 'after', runValidators: true });
    if (!updated) throw httpError(409, 'Responder details have changed. Reopen the profile before saving.');
    await pushService.sendEventToRole('Government', 'responder_roster_updated', { id: updated.id });
    return res.json({
      success: true,
      data: {
        id: responder.id,
        name: responder.name,
        responderProfile: updated.responderProfile,
        updatedAt: updated.updatedAt,
      },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const listVerifiedResponders = async (req, res, next) => {
  try {
    const category = req.query.category;
    if (category && !categories.has(category)) throw httpError(400, 'Invalid request category.');
    const includeUnverified = req.query.includeUnverified === 'true';
    const query = responderRosterFilter(req.user);
    if (!includeUnverified) {
      query['responderProfile.verified'] = true;
      query['responderProfile.active'] = true;
    }
    if (req.query.details === 'true' && typeof req.query.q === 'string' && req.query.q.trim()) {
      query.name = { $regex: escapeRegex(req.query.q.trim().slice(0, 80)), $options: 'i' };
    }
    if (category && !includeUnverified) query['responderProfile.qualifications'] = { $in: CATEGORY_QUALIFICATIONS[category] };
    const { availability, id } = req.query;
    if (id) {
      if (!mongoose.isObjectIdOrHexString(id)) throw httpError(400, 'Invalid team ID.');
      query._id = id;
    }
    if (availability === 'unverified') query['responderProfile.verified'] = { $ne: true };
    if (availability === 'inactive') query['responderProfile.active'] = false;
    if (availability === 'active' || availability === 'available') {
      query['responderProfile.verified'] = true;
      query['responderProfile.active'] = true;
      if (availability === 'available') {
        query['responderProfile.qualifications.0'] = { $exists: true };
        const busy = await EmergencyRequest.distinct('assignedResponder', { status: { $in: working } });
        query._id = { $nin: busy, ...(id ? { $eq: id } : {}) };
      }
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const roster = User.find(query).select('name responderProfile updatedAt').sort({ name: 1, _id: 1 }).lean();
    const paged = req.query.page !== undefined;
    if (paged) roster.skip((page - 1) * limit).limit(limit);
    const [responders, total] = await Promise.all([roster, paged ? User.countDocuments(query) : null]);
    const onAssignment = req.query.details === 'true' && responders.length
      ? new Set((await EmergencyRequest.distinct('assignedResponder', {
        assignedResponder: { $in: responders.map(({ _id }) => _id) }, status: { $in: statusGroups.operations },
      })).map(String))
      : null;
    const data = responders.map(({ _id, name, responderProfile, updatedAt }) => ({
      id: _id,
      name,
      qualifications: responderProfile?.qualifications ?? [],
      verified: responderProfile?.verified ?? false,
      active: responderProfile?.active ?? true,
      ...(req.query.details === 'true' ? { updatedAt, onAssignment: onAssignment?.has(String(_id)) ?? false } : {}),
    }));
    return res.json({
      success: true,
      data,
      ...(paged ? { pagination: { page, limit, total } } : {}),
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const respondToAssignment = async (req, res, next) => {
  try {
    const { decision } = req.body || {};
    if (!['accept', 'decline'].includes(decision)) throw httpError(400, 'Decision must be accept or decline.');
    const request = await loadForAction(req, res);
    if (!request) return;
    if (String(request.assignedResponder || '') !== String(req.user._id)) {
      throw httpError(403, 'Only the currently assigned responder can respond to this assignment.');
    }
    if (request.status !== 'assigned') throw httpError(409, 'This assignment is no longer awaiting a response.');
    const previousResponder = request.assignedResponder;
    if (decision === 'accept') {
      if (!await User.exists({ ...eligibleResponderFilter(request.category, req.user), _id: req.user._id })) {
        throw httpError(403, 'Only an active responder qualified for this request can verify it.');
      }
      appendHistory(request, req, 'accepted', 'Request verified and accepted by the assigned responder.');
      request.acceptedAt = new Date();
    } else {
      appendHistory(request, req, 'acknowledged', 'The assigned rescue center declined. Returned to government for reassignment.', 'declined');
      request.assignedResponder = null;
      request.assignedAt = null;
      request.receivingCenter = null;
    }
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request, { previousResponder });
    return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) {
    return sendError(next, error);
  }
};

const updateEmergencyProgress = async (req, res, next) => {
  try {
    const { status, note, outcome } = req.body || {};
    if (!['en_route', 'arrived', 'in_progress', 'resolved'].includes(status)) {
      throw httpError(400, 'Responder status must be en_route, arrived, in_progress, or resolved.');
    }
    const request = await loadForAction(req, res);
    if (!request) return;
    const assignedToActor = String(request.assignedResponder || '') === String(req.user._id);
    if (!assignedToActor) throw httpError(403, 'Only the assigned responder can update progress.');
    if (!canTransition(request.status, status)) throw httpError(409, `Cannot move a request from ${request.status} to ${status}.`);
    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
      throw httpError(400, 'The note must be 500 characters or fewer.');
    }
    if (status === 'resolved' && !RESOLUTION_OUTCOMES.includes(outcome)) {
      throw httpError(400, 'Select what happened before closing the request.');
    }
    if (status === 'resolved' && outcome === 'handoff_completed' && !note?.trim()) {
      throw httpError(400, 'Record who took over before closing a handoff.');
    }

    const now = new Date();
    if (status === 'en_route') request.enRouteAt = now;
    if (status === 'arrived') request.arrivedAt = now;
    if (status === 'in_progress') request.inProgressAt = now;
    if (status === 'resolved') {
      request.resolvedAt = now;
      request.resolution = { outcome, note: note?.trim() || '', recordedBy: actorId(req) };
    }
    appendHistory(request, req, status, status === 'resolved' ? 'The responder recorded the outcome and closed the request.' : note || '');
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) {
    return sendError(next, error);
  }
};

const acknowledgeEmergencyRequest = async (req, res, next) => {
  try {
    const request = await loadForAction(req, res);
    if (!request) return;
    if (!['submitted', 'rejected'].includes(request.status)) throw httpError(409, 'This request cannot be acknowledged in its current state.');
    request.acknowledgedAt = new Date();
    appendHistory(request, req, 'acknowledged', 'Request acknowledged by an administrator. This is not a dispatch confirmation.');
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) {
    return sendError(next, error);
  }
};

const rejectEmergencyRequest = async (req, res, next) => {
  try {
    const request = await loadForAction(req, res);
    if (!request) return;
    if (!canTransition(request.status, 'rejected')) throw httpError(409, 'This request cannot be rejected in its current state.');
    const previousResponder = request.assignedResponder;
    appendHistory(request, req, 'rejected', String(req.body?.reason || 'Rejected by an administrator.').trim().slice(0, 500));
    request.assignedResponder = null;
    request.receivingCenter = null;
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request, { previousResponder });
    return res.json({ success: true, data: { requestId: request.requestId, state: incidentState(request.status), status: request.status } });
  } catch (error) {
    return sendError(next, error);
  }
};

const createLocationShare = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req);
    if (['resolved', 'cancelled'].includes(request.status)) throw httpError(409, 'Location sharing is unavailable for a closed request.');
    const token = makeToken();
    const expiresInHours = Math.min(8, Math.max(1, Number(req.body?.expiresInHours) || 8));
    request.locationSharing = {
      tokenHash: hash(token),
      expiresAt: new Date(Date.now() + expiresInHours * 60 * 60 * 1000),
      revokedAt: null,
      lastUpdatedAt: null,
    };
    await request.save();
    return res.status(201).json({
      success: true,
      data: { requestId: request.requestId, shareToken: token, expiresAt: request.locationSharing.expiresAt },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const updateSharedLocation = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req, { includeLocation: true });
    if (!request.locationSharing?.tokenHash
      || ['resolved', 'cancelled'].includes(request.status)
      || request.locationSharing.revokedAt
      || request.locationSharing.expiresAt <= new Date()) {
      throw httpError(409, 'Location sharing is not active.');
    }
    const location = parseLocation(req.body?.location);
    request.locationSharing.currentCoordinates = location.point.coordinates;
    request.locationSharing.lastUpdatedAt = new Date();
    await request.save();

    const sharedLocation = {
      requestId: request.requestId,
      coordinates: request.locationSharing.currentCoordinates,
      updatedAt: request.locationSharing.lastUpdatedAt,
    };
    if (request.assignedResponder) {
      await pushService.sendEventToUser(request.assignedResponder, 'emergency_location_update', sharedLocation);
    }
    await pushService.sendEventToRole('Government', 'emergency_location_update', { requestId: request.requestId }, request.location);
    return res.json({ success: true, data: { requestId: request.requestId, updatedAt: request.locationSharing.lastUpdatedAt } });
  } catch (error) {
    return sendError(next, error);
  }
};

const readSharedLocation = async (req, res, next) => {
  try {
    const request = await EmergencyRequest.findOne({ requestId: req.params.requestId })
      .select('+locationSharing.tokenHash +locationSharing.currentCoordinates')
      .lean();
    const token = req.header('X-Share-Token');
    if (!request || !token || !safeEqual(token, request.locationSharing?.tokenHash)) {
      throw httpError(404, 'Location sharing link is invalid or unavailable.');
    }
    if (['resolved', 'cancelled'].includes(request.status)
      || request.locationSharing.revokedAt || request.locationSharing.expiresAt <= new Date()) {
      throw httpError(410, 'Location sharing link has expired or was revoked.');
    }
    return res.json({
      success: true,
      data: {
        requestId: request.requestId,
        coordinates: request.locationSharing.currentCoordinates || null,
        updatedAt: request.locationSharing.lastUpdatedAt,
        expiresAt: request.locationSharing.expiresAt,
      },
    });
  } catch (error) {
    return sendError(next, error);
  }
};

const revokeLocationShare = async (req, res, next) => {
  try {
    const request = await findOwnedRequest(req.params.requestId, req, { includeLocation: true });
    if (!request.locationSharing?.tokenHash || request.locationSharing.revokedAt) {
      throw httpError(404, 'No active location share was found.');
    }
    request.locationSharing.revokedAt = new Date();
    request.locationSharing.tokenHash = null;
    request.locationSharing.currentCoordinates = undefined;
    await request.save();
    await requestRealtime.notifyEmergencyRequest(request);
    return res.json({ success: true, data: { requestId: request.requestId, revoked: true } });
  } catch (error) {
    return sendError(next, error);
  }
};

const assignedResponderRequests = async (req, res, next) => {
  try {
    const showHistory = req.query.view === 'history';
    const requests = await EmergencyRequest.find({
      ...scopeFor(req.user), assignedResponder: req.user._id,
      status: { $in: showHistory ? ['resolved', 'cancelled'] : working },
    })
      .select(showHistory
        ? 'requestId category urgency affectedPeople status receivingCenter acceptedAt arrivedAt resolvedAt resolution.outcome resolution.note updatedAt'
        : 'requestId category urgency affectedPeople description location status receivingCenter acceptedAt requesterMarkedSafeAt updatedAt locationSharing.expiresAt locationSharing.revokedAt +locationSharing.currentCoordinates +contactName +contactPhone')
      .sort(showHistory ? { updatedAt: -1 } : { urgency: 1, createdAt: 1 })
      .limit(showHistory ? 50 : 100)
      .lean();
    const data = requests.map(({ locationSharing, resolution, ...request }) => ({
      ...request,
      state: incidentState(request.status),
      resolutionOutcome: resolution?.outcome || null,
      resolutionNote: resolution?.note || '',
      liveCoordinates: locationSharing?.expiresAt > new Date() && !locationSharing.revokedAt
        ? locationSharing.currentCoordinates || null
        : null,
    }));
    return res.json({ success: true, data });
  } catch (error) {
    return sendError(next, error);
  }
};

module.exports = {
  escalateIncident, getRecommendations, updateTeamFix,
  acknowledgeEmergencyRequest,
  assignResponder,
  assignedResponderRequests,
  cancelEmergencyRequest,
  createLocationShare,
  listEmergencyRequests,
  listMyEmergencyRequests,
  listVerifiedResponders,
  markRequesterSafe,
  readSharedLocation,
  rejectEmergencyRequest,
  respondToAssignment,
  revokeLocationShare,
  submitEmergencyRequest,
  trackEmergencyRequest,
  updateEmergencyProgress,
  updateResponderVerification,
  updateSharedLocation,
};
