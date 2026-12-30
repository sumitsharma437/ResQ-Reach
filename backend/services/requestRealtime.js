const crypto = require('crypto');
const EmergencyRequest = require('../models/EmergencyRequest');
const ShelterRequest = require('../models/ShelterRequest');
const pushService = require('./pushService');

const Notification = require('../models/Notification');
const User = require('../models/User');
const { inside } = require('./operationalScope');
const { incidentState } = require('./emergencyRequestPolicy');
const events = Object.freeze({
  incident: 'emergency_request_update', created: 'emergency_request_new',
  shelter: 'shelter_request_update', shelterCreated: 'shelter_request_new', notice: 'notifications_updated',
});
const guestSockets = new Map();
const socketRooms = new WeakMap();

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const matchesHash = (token, storedHash) => {
  if (typeof token !== 'string' || typeof storedHash !== 'string') return false;
  const actual = Buffer.from(hashToken(token), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};

const subscribeTracking = async (ws, type, requestId, token, userId) => {
  const Model = type === 'emergency' ? EmergencyRequest : ShelterRequest;
  const record = await Model.findOne({ requestId })
    .select('requester trackingExpiresAt +trackingTokenHash')
    .lean();
  if (!record) return false;

  const ownerId = String(record.requester || '');
  const authorizedOwner = Boolean(userId && ownerId === String(userId));
  const storedHash = record.trackingTokenHash;
  if (!authorizedOwner && (
    !matchesHash(token, storedHash)
    || !record.trackingExpiresAt
    || record.trackingExpiresAt <= new Date()
  )) {
    return false;
  }

  if (ws.readyState !== 1) return false;
  // An authenticated owner already receives the user-room event.
  if (authorizedOwner) return true;
  const key = `${type}:${requestId}`;
  if ((socketRooms.get(ws)?.size || 0) >= 10) return false;
  ws.trackingExpiry = Math.min(ws.trackingExpiry || Infinity, +record.trackingExpiresAt);
  const sockets = guestSockets.get(key) || new Set();
  sockets.add(ws);
  guestSockets.set(key, sockets);
  const rooms = socketRooms.get(ws) || new Set();
  rooms.add(key);
  socketRooms.set(ws, rooms);
  return true;
};

const removeSocket = (ws) => {
  const rooms = socketRooms.get(ws);
  if (!rooms) return;
  for (const key of rooms) {
    const sockets = guestSockets.get(key);
    if (!sockets) continue;
    sockets.delete(ws);
    if (sockets.size === 0) guestSockets.delete(key);
  }
  socketRooms.delete(ws);
};

const notifyRoom = (type, requestId, event) => {
  const sockets = guestSockets.get(`${type}:${requestId}`);
  if (!sockets) return;
  const message = JSON.stringify({ type: `${type}_request_update`, data: event });
  for (const ws of sockets) {
    if (ws.readyState === 1 && ws.trackingExpiry > Date.now()) ws.send(message);
  }
};

async function persistIncidentNotice(request, isNew) {
  const entry = request.statusHistory?.at(-1);
  // GPS, safety checks and linked shelter activity don't create duplicate transition notices.
  if (!entry || (!isNew && !request.$locals?.transition)) return;
  const action = entry.action || entry.status;
  const userIds = [request.requester, request.assignedResponder].filter(Boolean).map(id => id._id || id);
  const governmentNotice = isNew || ['escalated', 'declined'].includes(action);
  if (!governmentNotice && !userIds.length) return;
  const label = action.replaceAll('_', ' ');
  try {
    const common = { type: 'Info', priority: 'Medium',
      buzzer: { enabled: false, sound: false, vibration: false },
      expiresAt: new Date(Date.now() + 30 * 86400000) };
    if (governmentNotice) {
      const officers = await User.find({ role: 'Government', isGuest: { $ne: true } }).select('operationalRegion').lean();
      const recipients = officers.filter(officer => inside(officer.operationalRegion, request.location)).map(officer => officer._id);
      if (recipients.length) {
        await Notification.create({ ...common, title: 'SOS ' + label, message: request.requestId + ' · Review the incident queue.',
          targetAudience: { userIds: recipients } });
        await pushService.sendEventToRole('Government', events.notice, {}, request.location);
      }
    }
    if (userIds.length) {
      await Notification.create({ ...common, title: 'Assistance ' + label, message: request.requestId + ' · ' + label,
        targetAudience: { userIds } });
      await Promise.all(userIds.map(id => pushService.sendEventToUser(id, events.notice, {})));
    }
  } catch (error) {
    console.warn('Incident saved. Inbox update failed.', error.name);
  }
}

const notifyEmergencyRequest = async (request, { isNew = false, previousResponder = null } = {}) => {
  await persistIncidentNotice(request, isNew);
  const event = {
    state: incidentState(request.status),
    requestId: request.requestId,
    status: request.status,
    updatedAt: request.updatedAt || new Date(),
    requesterMarkedSafe: Boolean(request.requesterMarkedSafeAt),
  };
  notifyRoom('emergency', request.requestId, event);

  if (request.requester) {
    await pushService.sendEventToUser(request.requester, events.incident, event);
  }
  if (request.assignedResponder) {
    await pushService.sendEventToUser(request.assignedResponder, events.incident, event);
  }
  if (previousResponder && String(previousResponder) !== String(request.assignedResponder)) {
    await pushService.sendEventToUser(previousResponder, events.incident, event);
  }
  await pushService.sendEventToRole('Government', events.incident, event, request.location);
  if (isNew) {
    await pushService.sendEventToRole('Government', events.created, {
      requestId: request.requestId,
      urgency: request.urgency,
      category: request.category,
      createdAt: request.createdAt,
    }, request.location);
  }
};

const notifyShelterRequest = async (request, camp, { isNew = false } = {}) => {
  const event = {
    requestId: request.requestId,
    status: request.status,
    campId: camp.campId,
    updatedAt: request.updatedAt || new Date(),
    reservationExpiresAt: request.reservationExpiresAt || null,
    checkoutNotifiedAt: request.checkoutNotifiedAt || null,
    checkedOutAt: request.checkedOutAt || null,
  };
  notifyRoom('shelter', request.requestId, event);

  if (request.requester) {
    await pushService.sendEventToUser(request.requester, events.shelter, event);
  }
  if (camp.manager) {
    await pushService.sendEventToUser(camp.manager, events.shelter, event);
  }
  if (isNew && camp.manager) {
    await pushService.sendEventToUser(camp.manager, events.shelterCreated, event);
  }
  if (isNew) {
    await pushService.sendEventToRole('Government', events.shelterCreated, event, camp.location || {});
  } else {
    await pushService.sendEventToRole('Government', events.shelter, event, camp.location || {});
  }
  if (request.assistanceRequest) {
    const assistance = await EmergencyRequest.findById(request.assistanceRequest).select('requestId status requester assignedResponder requesterMarkedSafeAt location').lean();
    if (assistance) await notifyEmergencyRequest(assistance);
  }
};

module.exports = {
  hashToken,
  matchesHash,
  notifyEmergencyRequest,
  notifyShelterRequest,
  removeSocket,
  subscribeTracking,
};
