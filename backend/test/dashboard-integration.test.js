const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');

const mongoUri = process.env.RESQ_TEST_MONGO_URI;

test('dashboard APIs and sockets share emergency and shelter state through MongoDB', { skip: !mongoUri }, async (t) => {
  const mongoUrl = new URL(mongoUri);
  assert.equal(mongoUrl.protocol, 'mongodb:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(mongoUrl.hostname));

  // Only a loopback fixture may receive training coordinates, including on the failure path.
  let routeAvailable = true;
  const routes = require('node:http').createServer((req, res) => {
    const path = req.url.split('?')[0];
    const coordinates = path.split('/').at(-1).split(';').map(pair => pair.split(',').map(Number));
    const ok = routeAvailable && path.startsWith('/route/v1/driving/') && coordinates.length === 2;
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ok ? { code: 'Ok', routes: [{
      distance: 600, duration: 125, geometry: { type: 'LineString', coordinates },
    }] } : { code: 'Unavailable' }));
  });
  await new Promise((resolve, reject) => routes.listen(0, '127.0.0.1', resolve).once('error', reject));
  process.env.OSRM_URL = 'http://127.0.0.1:' + routes.address().port + '/route/v1';
  t.after(() => new Promise(resolve => routes.close(resolve)));
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.RATE_LIMIT_STAFF_READS = '600';
  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  const WebSocket = require('ws');
  const User = require('../models/User');
  const EmergencyRequest = require('../models/EmergencyRequest');
  const ReliefCamp = require('../models/ReliefCamp');
  const config = require('../config/env');
  // This single localhost client exercises all roles in rapid succession.
  const originalRateLimit = config.rateLimitMaxRequests;
  config.rateLimitMaxRequests = Math.max(250, originalRateLimit);
  const { server, wss } = require('../app');
  config.rateLimitMaxRequests = originalRateLimit;
  const { prepareLocalTestAccounts } = require('../services/localTestAccounts');
  const databaseName = `resq_test_${randomUUID().replaceAll('-', '')}`;
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    if (server.listening) {
      await Promise.all([
        new Promise((resolve) => wss.close(resolve)),
        new Promise((resolve) => server.close(resolve)),
      ]);
    }
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
    }
  });

  await mongoose.connect(mongoUri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const address = `127.0.0.1:${server.address().port}`;

  const http = async (pathname, { method = 'GET', token, body, headers, status = 200 } = {}) => {
    const response = await fetch(`http://${address}/api${pathname}`, {
      method,
      signal: AbortSignal.timeout(5000),
      headers: {
        ...headers,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
    assert.equal(response.status, status, `${method} ${pathname}: ${data.error || data.message || ''}`);
    return data;
  };

  const socketFor = async (token) => {
    const socket = new WebSocket(`ws://${address}/ws`, { handshakeTimeout: 5000 });
    sockets.push(socket);
    const messages = [];
    socket.on('message', (data) => messages.push(JSON.parse(data)));
    await once(socket, 'open');
    if (token) socket.send(JSON.stringify({ type: 'auth', token }));
    return { socket, messages };
  };

  const waitFor = async ({ socket, messages }, type, match = () => true) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const message = messages.find((entry) => entry.type === type && match(entry.data));
      if (message) return message;
      const abort = AbortSignal.timeout(250);
      await once(socket, 'message', { signal: abort }).catch((error) => {
        if (error.name !== 'AbortError') throw error;
      });
    }
    assert.fail(`Missing ${type} event`);
  };

  const password = `Resq1${randomBytes(16).toString('hex')}`;
  const originalTestConfig = { nodeEnv: config.nodeEnv, mongoUri: config.mongoUri, localTestPassword: config.localTestPassword };
  t.after(() => Object.assign(config, originalTestConfig));
  Object.assign(config, { nodeEnv: 'development', mongoUri, localTestPassword: password });
  await prepareLocalTestAccounts();
  await prepareLocalTestAccounts();
  const testPortals = [
    ['citizen', '/auth/login', 'email', 'Public'],
    ['government', '/auth/government-login', 'employeeId', 'Government'],
    ['rescue-center', '/auth/rescue-center-login', 'centerId', 'Relief_Staff'],
  ];
  for (const [portal, path, field, role] of testPortals) {
    const credentials = await http(`/auth/local-test-account/${portal}`);
    assert.equal(credentials.password === password, true);
    const body = { [field]: credentials.identifier, password };
    const local = await http(path, { method: 'POST', body });
    assert.equal(local.user.role, role);
    assert.equal((await http('/auth/profile', { token: local.token })).user.role, role);
    await http(`/auth/local-test-account/${portal}`, { headers: { Origin: 'https://remote.example.test' }, status: 404 });
    config.nodeEnv = 'production';
    try {
      await http('/auth/profile', { token: local.token, status: 401 });
      await http(path, { method: 'POST', body, status: role === 'Public' ? 400 : 401 });
    } finally {
      config.nodeEnv = 'development';
    }
  }
  const passwordHash = await bcrypt.hash(password, 4);
  await User.create({ name: 'Test Government', role: 'Government', staffId: 'test-government', password: passwordHash });
  const staff = await User.create({ name: 'Test Staff', role: 'Relief_Staff', staffId: 'test-staff', password: passwordHash });
  assert.equal(staff.permissions.canUpdateCamps, true);

  const { token: citizen } = await http('/auth/register', {
    method: 'POST', body: { name: 'Test Citizen', email: 'citizen@example.test', password }, status: 201,
  });
  await http('/auth/login', { method: 'POST', body: { email: ' CITIZEN@example.test ', password } });
  const { token: government } = await http('/auth/government-login', {
    method: 'POST', body: { employeeId: 'test-government', password },
  });
  const { token: responder } = await http('/auth/rescue-center-login', {
    method: 'POST', body: { centerId: 'test-staff', password },
  });
  await t.test('staff dashboard refreshes have an independent limit from actions', async () => {
    const remaining = async path => {
      const response = await fetch('http://' + address + '/api' + path, { headers: { Authorization: 'Bearer ' + government } });
      assert.equal(response.status, 200);
      await response.json();
      return Number(response.headers.get('x-ratelimit-remaining'));
    };
    const before = await remaining('/auth/profile');
    assert.equal(await remaining('/operations/map'), 599);
    assert.equal(await remaining('/operations/summary?view=overview'), 598);
    assert.equal(await remaining('/auth/profile'), before - 1);
  });
  await http('/users/profile', { method: 'PUT', token: citizen, body: { name: 'Updated Citizen' } });
  assert.equal((await http('/auth/profile', { token: citizen })).user.name, 'Updated Citizen');
  await http('/users/profile', {
    method: 'PUT', token: citizen, body: {
      location: { street: 'Test Street', village_city: 'Testville' },
      medicalInfo: { disabilities: { visualImpairment: true } },
    },
  });
  const updatedCitizen = (await http('/auth/profile', { token: citizen })).user;
  assert.equal(updatedCitizen.location.street, 'Test Street');
  assert.equal(updatedCitizen.location.village_city, 'Testville');
  assert.equal(updatedCitizen.medicalInfo.disabilities.visualImpairment, true);

  const [governmentFeed, responderFeed, citizenFeed, mapFeed] = await Promise.all([
    socketFor(government), socketFor(responder), socketFor(citizen), socketFor(),
  ]);
  await Promise.all([governmentFeed, responderFeed, citizenFeed].map((feed) => waitFor(feed, 'auth_success')));
  await User.collection.updateOne({ _id: staff._id }, { $unset: { responderProfile: '' } });
  const rosterPath = '/emergency-requests/responders?includeUnverified=true';
  const { data: originalRoster } = await http(rosterPath, { token: government });
  assert.deepEqual(originalRoster.find(({ id }) => id === staff.id), {
    id: staff.id, name: staff.name, verified: false, active: true, qualifications: [],
  });
  const { data: verifiedStaff } = await http(`/emergency-requests/responders/${staff.id}/verification`, {
    method: 'PATCH', token: government, body: { verified: true, active: true, qualifications: ['medical'] },
  });
  assert.equal(verifiedStaff.responderProfile.verified, true);
  assert.deepEqual((await http(rosterPath, { token: government })).data.find(({ id }) => id === staff.id), {
    id: staff.id, name: staff.name, verified: true, active: true, qualifications: ['medical'],
  });

  const submissionHeaders = () => ({
    'Idempotency-Key': randomUUID(),
    'X-Tracking-Token': randomBytes(32).toString('base64url'),
  });
  const location = { latitude: 12.9716, longitude: 77.5946 };
  const intakePath = '/guests/request-intake';
  const readIntake = async (token = responder) => (await http(intakePath, { token })).data;
  const readCounts = async (token = responder) => (await http('/guests/summary', { token })).data;
  await http(intakePath, { token: citizen, status: 403 });
  await http(intakePath, { status: 401 });
  const { data: emergency } = await http('/emergency-requests', {
    method: 'POST', token: citizen, headers: submissionHeaders(),
    body: { category: 'medical', affectedPeople: 1, location }, status: 201,
  });
  const emergencyPath = `/emergency-requests/${emergency.requestId}`;
  assert.equal(emergency.status, 'submitted');
  assert.equal(emergency.receivingCenter, null);
  assert.deepEqual((await http('/emergency-requests/assigned', { token: responder })).data, []);
  await waitFor(governmentFeed, 'emergency_request_new', (data) => data.requestId === emergency.requestId);
  await http(`${emergencyPath}/acknowledge`, { method: 'POST', token: government });
  await http(`${emergencyPath}/assign`, { method: 'POST', token: government, body: { responderId: staff.id } });
  await waitFor(responderFeed, 'emergency_request_update', (data) => data.status === 'assigned');
  assert.equal((await http('/emergency-requests/assigned', { token: responder })).data[0].requestId, emergency.requestId);
  assert.deepEqual(await readIntake(), { assistance: [], shelter: [], admissionCamps: [] });
  assert.deepEqual(await readCounts(), { current: 0, addedToday: 0 });
  await http(`${emergencyPath}/respond`, { method: 'POST', token: responder, body: { decision: 'accept' } });
  assert.deepEqual(await readCounts(), { current: 1, addedToday: 1 });
  const [verifiedCase] = (await readIntake()).assistance;
  assert.equal(verifiedCase.requestId, emergency.requestId);
  assert.equal(verifiedCase.status, 'accepted');
  assert.ok(verifiedCase.acceptedAt);
  assert.ok(!('location' in verifiedCase));
  assert.deepEqual(await http('/guests', { token: responder }), []);
  const { data: share } = await http(`${emergencyPath}/location-share`, { method: 'POST', token: citizen, status: 201 });
  await http(`${emergencyPath}/location`, { method: 'PATCH', token: citizen, body: { location } });
  await waitFor(responderFeed, 'emergency_location_update', (data) => data.requestId === emergency.requestId);
  const active = (await http('/emergency-requests/assigned', { token: responder })).data[0];
  assert.deepEqual(active.liveCoordinates, [location.longitude, location.latitude]);
  assert.ok(!('locationSharing' in active));
  const shareUrl = `/emergency-requests/share/${emergency.requestId}`;
  const shareHeaders = { 'X-Share-Token': share.shareToken };
  assert.deepEqual((await http(shareUrl, { headers: shareHeaders })).data.coordinates, [location.longitude, location.latitude]);
  await http(`${emergencyPath}/location-share`, { method: 'DELETE', token: citizen });
  assert.equal((await http('/emergency-requests/assigned', { token: responder })).data[0].liveCoordinates, null);
  await http(`${emergencyPath}/safe`, { method: 'POST', token: citizen });
  await waitFor(citizenFeed, 'emergency_request_update', (data) => data.requesterMarkedSafe);
  await http(`${emergencyPath}/progress`, {
    method: 'PATCH', token: responder, body: { status: 'resolved', outcome: 'assistance_provided' }, status: 409,
  });
  for (const status of ['en_route', 'arrived']) {
    await http(`${emergencyPath}/progress`, { method: 'PATCH', token: responder, body: { status } });
  }
  const [arrived] = (await readIntake()).assistance;
  assert.equal(arrived.status, 'arrived');
  assert.ok(arrived.arrivedAt);
  assert.equal(arrived.resolvedAt, null);
  await http(`${emergencyPath}/progress`, { method: 'PATCH', token: responder, body: { status: 'in_progress' } });
  for (const body of [{ status: 'resolved' }, { status: 'resolved', outcome: 'handoff_completed', note: '   ' }]) {
    await http(`${emergencyPath}/progress`, { method: 'PATCH', token: responder, body, status: 400 });
  }
  const resolution = { status: 'resolved', outcome: 'handoff_completed', note: 'Test receiving responder confirmed the handoff.' };
  await http(`${emergencyPath}/progress`, { method: 'PATCH', token: government, body: resolution, status: 403 });
  await http(`${emergencyPath}/progress`, { method: 'PATCH', token: responder, body: resolution });
  const [closed] = (await readIntake()).assistance;
  assert.equal(closed.status, 'resolved');
  assert.ok(closed.resolvedAt);
  assert.equal(closed.resolutionNote, resolution.note);
  assert.equal((await EmergencyRequest.findOne({ requestId: emergency.requestId })).resolution.recordedBy.toString(), staff.id);
  const [mine, triage] = await Promise.all([
    http('/emergency-requests/mine', { token: citizen }), http('/emergency-requests', { token: government }),
  ]);
  assert.equal(mine.data[0].status, 'resolved');
  assert.equal(triage.data[0].status, 'resolved');
  assert.equal(mine.data[0].resolutionOutcome, 'handoff_completed');
  assert.ok(!JSON.stringify(mine).includes(resolution.note));
  assert.equal(triage.data[0].resolutionNote, resolution.note);
  const history = (await http('/emergency-requests/assigned?view=history', { token: responder })).data[0];
  assert.equal(history.requestId, emergency.requestId);
  assert.equal(history.status, 'resolved');
  assert.ok(history.acceptedAt);
  assert.ok(!('location' in history) && !('contactPhone' in history));

  const anonymousHeaders = submissionHeaders();
  const anonymousBody = { category: 'food', affectedPeople: 1, location };
  const { data: anonymous } = await http('/emergency-requests', {
    method: 'POST', body: anonymousBody, headers: anonymousHeaders, status: 201,
  });
  const repeated = await http('/emergency-requests', { method: 'POST', body: anonymousBody, headers: anonymousHeaders });
  assert.equal(repeated.data.requestId, anonymous.requestId);
  const anonymousPath = `/emergency-requests/${anonymous.requestId}`;
  const tracker = await socketFor();
  tracker.socket.send(JSON.stringify({
    type: 'subscribe_tracking', requestType: 'emergency', requestId: anonymous.requestId,
    trackingToken: anonymousHeaders['X-Tracking-Token'],
  }));
  await waitFor(tracker, 'tracking_subscribed', (data) => data.requestId === anonymous.requestId);
  await http(`${anonymousPath}/cancel`, { method: 'POST', headers: anonymousHeaders });
  await waitFor(tracker, 'emergency_request_update', (data) => data.status === 'cancelled');
  assert.equal((await http(`${anonymousPath}/track`, { headers: anonymousHeaders })).data.status, 'cancelled');

  const { data: camp } = await http('/camps', {
    method: 'POST', token: responder, status: 201,
    body: {
      name: 'Test Relief Camp', address: 'Test Address',
      location: { coordinates: [location.longitude, location.latitude] }, capacity: { total: 5 },
      resources: { food: { status: 'available', quantity: 30, unit: 'meals' } },
    },
  });
  const campPath = `/camps/${camp._id}`;
  const allocations = (count) => ({ food: count, water: count, medicine: count });
  assert.deepEqual(camp.capacity, { total: 5, available: 5, reserved: 0 });
  assert.deepEqual(camp.admissionAllocations, allocations(5));
  await http(campPath, {
    method: 'PATCH', token: government, body: { verificationStatus: 'verified', operationalStatus: 'open' },
  });
  await http(`${campPath}/resources`, {
    method: 'PATCH', token: responder, body: {
      resources: {
        food: { status: 'available', quantity: 30, unit: 'meals', dailyUse: 10 },
        water: { status: 'available', quantity: 120, unit: 'liters', storageCapacity: 200, dailyUse: 60 },
        medicine: { status: 'available', quantity: 15, unit: 'kits' },
      },
      power: { status: 'limited', backupHours: 8 },
    },
  });
  const { data: report } = await http(campPath);
  assert.equal(report.resources.food.dailyUse, 10);
  assert.deepEqual([report.resources.water.quantity, report.resources.water.storageCapacity], [120, 200]);
  assert.equal(report.resources.medicine.quantity, 15);
  assert.equal(report.power.backupHours, 8);
  await http(`${campPath}/resources`, {
    method: 'PATCH', token: responder, body: { resources: { water: { storageCapacity: 50 } } }, status: 400,
  });
  assert.equal((await http(`/camps/nearby?lat=${location.latitude}&lng=${location.longitude}`)).data[0].campId, camp.campId);
  assert.equal((await http('/camps/bounds?south=12&west=77&north=13&east=78')).data[0].campId, camp.campId);
  await http('/centers/medical-facilities');
  const { data: shelter } = await http(`${campPath}/shelter-requests`, {
    method: 'POST', token: citizen, body: { familySize: 2 }, headers: submissionHeaders(), status: 201,
  });
  const shelterPath = `/shelter-requests/${shelter.requestId}`;
  await waitFor(responderFeed, 'shelter_request_new', (data) => data.requestId === shelter.requestId);
  assert.deepEqual((await readIntake()).shelter, []);
  await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'approve' } });
  await http(campPath, {
    method: 'PATCH', token: responder, body: { expectedLastUpdated: report.lastUpdated, capacity: { occupied: 0 } }, status: 409,
  });
  const [approvedIntake] = (await readIntake()).shelter;
  assert.equal(approvedIntake.requestId, shelter.requestId);
  assert.equal(approvedIntake.status, 'approved');
  assert.equal(approvedIntake.checkedInAt, null);
  assert.deepEqual((await http(campPath)).data.admissionAllocations, allocations(5));
  await waitFor(mapFeed, 'camp_updated', (data) => data.campId === camp.campId && data.action === 'shelter_capacity_updated');
  await waitFor(citizenFeed, 'shelter_request_update', (data) => data.status === 'approved');
  assert.equal((await http(`${shelterPath}/track`, { token: citizen })).data.status, 'approved');
  assert.equal((await http('/shelter-requests/managed', { token: government })).data[0].status, 'approved');
  const [center, stats] = await Promise.all([
    http(`/centers/${camp._id}`, { token: citizen }), http('/stats/disaster', { token: government }),
  ]);
  assert.equal(center.available_capacity, 3);
  assert.equal(center.capacity - center.current_occupancy, 3);
  assert.equal(center.checked_in_occupancy, 0);
  assert.equal(stats.availableSpace, 3);
  const citizenShelters = await http('/shelter-requests/mine', { token: citizen });
  assert.equal(citizenShelters.data[0].requestId, shelter.requestId);
  assert.equal(citizenShelters.data[0].camp.capacity.available, 3);
  assert.ok(!('contactPhone' in citizenShelters.data[0]));
  assert.deepEqual((await http('/shelter-requests/mine', { token: responder })).data, []);
  await http('/shelter-requests/mine', { status: 401 });

  const otherStaff = await User.create({
    name: 'Other Center Staff', role: 'Relief_Staff', staffId: 'other-staff', password: passwordHash,
    responderProfile: { verified: true, active: true, qualifications: ['relief'] },
  });
  const { token: otherResponder } = await http('/auth/rescue-center-login', {
    method: 'POST', body: { centerId: 'other-staff', password },
  });
  const otherFeed = await socketFor(otherResponder);
  await waitFor(otherFeed, 'auth_success');
  const otherCamp = await ReliefCamp.create({
    name: 'Other Center', address: 'Test Address', location: { coordinates: [location.longitude + 0.002, location.latitude] },
    capacity: { total: 50, available: 50 }, manager: otherStaff._id, verificationStatus: 'verified', operationalStatus: 'open',
    resources: { food: { status: 'available', quantity: 0 } },
  });
  const closerLocation = { latitude: location.latitude, longitude: location.longitude + 0.0018 };
  const nearby = `/camps/nearby?lat=${closerLocation.latitude}&lng=${closerLocation.longitude}`;
  assert.equal((await http(nearby)).data[0].campId, otherCamp.campId);
  assert.deepEqual((await http(`${nearby}&food=in_stock&water=in_stock&minBeds=3`)).data.map((entry) => entry.campId), [camp.campId]);
  assert.deepEqual((await http(`${nearby}&food=in_stock&minBeds=4`)).data, []);
  assert.deepEqual((await http('/camps/bounds?south=12&west=77&north=13&east=78&food=in_stock')).data.map((entry) => entry.campId), [camp.campId]);
  await http(`/camps/${otherCamp.id}`, { method: 'PATCH', token: otherResponder, body: { capacity: { occupied: 1 } } });
  assert.equal((await http(`/centers/${otherCamp.id}`)).checked_in_occupancy, 1);
  assert.deepEqual((await http(`/camps/${otherCamp.id}`)).data.admissionAllocations, allocations(49));
  const routedCredentials = submissionHeaders();
  const { data: routed } = await http('/emergency-requests', {
    method: 'POST', token: citizen, status: 201, headers: routedCredentials,
    body: { category: 'medical', affectedPeople: 2, location: closerLocation, contactPhone: '555-0100' },
  });
  assert.equal(routed.status, 'submitted');
  assert.equal(routed.receivingCenter, null);
  const routedPath = `/emergency-requests/${routed.requestId}`;
  await waitFor(governmentFeed, 'emergency_request_new', (data) => data.requestId === routed.requestId);
  const nearbyTeams = (await http(`${routedPath}/recommendations`, { token: government })).data;
  assert.equal(nearbyTeams.teams[0].id, staff.id);
  assert.ok(nearbyTeams.teams[0].distanceMeters > 0);
  await t.test('route estimate is separate from base distance and optional on provider failure', async () => {
    assert.equal(nearbyTeams.teams[0].travelMinutes, 3);
    assert.ok(nearbyTeams.teams[0].distanceMeters < 300);
    routeAvailable = false;
    const fallback = (await http(`${routedPath}/recommendations`, { token: government })).data.teams[0];
    assert.equal(fallback.id, staff.id);
    assert.equal(fallback.distanceMeters, nearbyTeams.teams[0].distanceMeters);
    assert.equal(fallback.travelMinutes, undefined);
    routeAvailable = true;
  });
  await http(`${routedPath}/acknowledge`, { method: 'POST', token: government });
  await http(`${routedPath}/assign`, { method: 'POST', token: government, body: { responderId: staff.id } });
  const centerUpdate = await waitFor(responderFeed, 'emergency_request_update', (data) => data.requestId === routed.requestId);
  assert.equal(centerUpdate.data.status, 'assigned');
  assert.ok(!('location' in centerUpdate.data) && !('contactPhone' in centerUpdate.data));
  await waitFor(citizenFeed, 'emergency_request_update', (data) => data.requestId === routed.requestId);
  assert.equal((await http('/emergency-requests/assigned', { token: responder })).data[0].contactPhone, '555-0100');
  assert.deepEqual((await http('/emergency-requests/assigned', { token: otherResponder })).data, []);
  await http('/emergency-requests/assigned', { token: citizen, status: 403 });
  await http(`${routedPath}/respond`, { method: 'POST', token: otherResponder, body: { decision: 'accept' }, status: 403 });
  await http(`${routedPath}/respond`, { method: 'POST', token: responder, body: { decision: 'accept' } });
  for (const feed of [governmentFeed, responderFeed, citizenFeed]) {
    await waitFor(feed, 'emergency_request_update', (data) => data.requestId === routed.requestId && data.status === 'accepted');
  }
  assert.equal(otherFeed.messages.some((entry) => entry.data?.requestId === routed.requestId), false);
  const stored = await EmergencyRequest.findOne({ requestId: routed.requestId }).lean();
  assert.equal(stored.status, 'accepted');
  assert.equal(String(stored.statusHistory.at(-1).actor), staff.id);
  assert.ok(stored.acceptedAt);
  assert.equal((await http(`${routedPath}/track`, { token: citizen })).data.acceptedAt, stored.acceptedAt.toISOString());
  assert.equal((await readIntake()).assistance.find(({ requestId }) => requestId === routed.requestId).contactPhone, '555-0100');
  const otherIntake = await readIntake(otherResponder);
  assert.deepEqual(otherIntake.assistance, []);
  assert.deepEqual(otherIntake.shelter, []);
  assert.equal((await readIntake(government)).shelter[0].requestId, shelter.requestId);
  assert.equal((await http(campPath)).data.capacity.available, 3);

  const { data: selected } = await http('/emergency-requests', {
    method: 'POST', token: citizen, status: 201, headers: submissionHeaders(),
    body: { category: 'food', affectedPeople: 1, location, selectedCamp: otherCamp.id },
  });
  assert.equal(selected.receivingCenter, null);
  await http(`/emergency-requests/${selected.requestId}/acknowledge`, { method: 'POST', token: government });
  await http(`/emergency-requests/${selected.requestId}/assign`, { method: 'POST', token: government, body: { responderId: otherStaff.id } });
  await waitFor(otherFeed, 'emergency_request_update', (data) => data.requestId === selected.requestId && data.status === 'assigned');
  await http(`/emergency-requests/${selected.requestId}/respond`, { method: 'POST', token: otherResponder, body: { decision: 'decline' } });
  for (const feed of [governmentFeed, otherFeed, citizenFeed]) {
    await waitFor(feed, 'emergency_request_update', (data) => data.requestId === selected.requestId && data.status === 'acknowledged');
  }
  assert.deepEqual((await http('/emergency-requests/assigned', { token: otherResponder })).data, []);
  const returned = (await http('/emergency-requests?status=acknowledged', { token: government })).data[0];
  assert.equal(returned.requestId, selected.requestId);
  assert.equal(returned.receivingCenter, null);

  const citizenProfile = await http('/auth/profile', { token: citizen });
  const notification = await http('/notifications', {
    method: 'POST', token: government, status: 201,
    body: { title: 'Private citizen notice', message: 'Test notification', priority: 'High', targetAudience: { userIds: [citizenProfile.user._id] } },
  });
  await waitFor(citizenFeed, 'notifications_updated');
  assert.equal((await http('/notifications', { token: citizen })).notifications[0].isRead, false);
  assert.deepEqual((await http('/notifications/urgent', { token: responder })).alerts, []);
  await http(`/notifications/${notification._id}/read`, { method: 'PUT', token: responder, status: 404 });
  await http(`/notifications/${notification._id}/read`, { method: 'PUT', token: citizen });
  assert.equal((await http('/notifications', { token: citizen })).notifications[0].isRead, true);
  await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'check_in' } });
  assert.equal((await readIntake()).shelter[0].status, 'checked_in');
  assert.equal((await http(`/centers/${camp._id}`, { token: responder })).checked_in_occupancy, 2);
  await http(campPath, { method: 'PATCH', token: responder, body: { capacity: { occupied: 1 } }, status: 409 });
  await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'check_in' }, status: 409 });
  assert.deepEqual((await http(campPath)).data.admissionAllocations, allocations(3));
  await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'check_out' }, status: 409 });
  const noticesPath = '/guests/checkout-notices';
  const readNotice = async (reference) => (await http(noticesPath, { token: government })).data.find((entry) => entry.reference === reference);
  await http(noticesPath, { token: citizen, status: 403 });
  await http(noticesPath, { token: responder, status: 403 });
  const { data: checkoutNotice } = await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'notify_checkout' } });
  await waitFor(governmentFeed, 'shelter_request_update', (data) => data.requestId === shelter.requestId && data.checkoutNotifiedAt);
  assert.equal((await readNotice(shelter.requestId)).notifiedAt, checkoutNotice.checkoutNotifiedAt);
  assert.equal((await readNotice(shelter.requestId)).departedAt, null);
  assert.equal((await http(`/centers/${camp._id}`)).checked_in_occupancy, 2);
  assert.equal((await http(campPath)).data.capacity.available, 3);
  await http(shelterPath, { method: 'PATCH', token: responder, body: { action: 'check_out' } });
  assert.ok((await readNotice(shelter.requestId)).departedAt);
  assert.equal((await readIntake()).shelter[0].status, 'checked_out');
  assert.equal((await http(campPath)).data.capacity.available, 5);
  assert.deepEqual((await http(campPath)).data.admissionAllocations, allocations(3));

  const beforeAdmission = await readCounts();
  assert.deepEqual(beforeAdmission, { current: 1, addedToday: 3 });
  const admission = { campId: camp._id, people: 2, stayDays: 10 };
  await http(`${routedPath}/stay`, { method: 'POST', token: otherResponder, body: admission, status: 403 });
  const { data: stay } = await http(`${routedPath}/stay`, { method: 'POST', token: responder, body: admission, status: 201 });
  const repeatAdmission = await http(`${routedPath}/stay`, { method: 'POST', token: responder, body: admission });
  assert.equal(repeatAdmission.data.requestId, stay.requestId);
  assert.deepEqual(await readCounts(), beforeAdmission);
  assert.equal((await http(campPath)).data.capacity.available, 3);
  const linkedTracking = async () => (await http(`${routedPath}/track`, { headers: routedCredentials })).data.shelterStay;
  let trackedStay = await linkedTracking();
  assert.equal(trackedStay.status, 'checked_in');
  assert.deepEqual(trackedStay.camp.admissionAllocations, allocations(1));
  assert.equal(new Date(trackedStay.plannedDepartureAt) - new Date(trackedStay.checkedInAt), 10 * 86400000);
  const stayPath = `/shelter-requests/${stay.requestId}`;
  await http(stayPath, { method: 'PATCH', token: responder, body: { action: 'plan_stay', stayDays: 12 } });
  const supplies = { action: 'issue_supplies', resource: 'food', quantity: 4, operationId: randomUUID() };
  await http(stayPath, { method: 'PATCH', token: responder, body: supplies });
  await http(stayPath, { method: 'PATCH', token: responder, body: supplies });
  await http(stayPath, { method: 'PATCH', token: responder, body: { ...supplies, quantity: 100, operationId: randomUUID() }, status: 409 });
  trackedStay = await linkedTracking();
  assert.equal(new Date(trackedStay.plannedDepartureAt) - new Date(trackedStay.checkedInAt), 12 * 86400000);
  assert.equal(trackedStay.camp.resources.food.quantity, 26);
  assert.equal((await readIntake()).shelter.find(({ requestId }) => requestId === stay.requestId).latestSupplyIssue.quantity, 4);
  await http(stayPath, { method: 'PATCH', token: responder, body: { action: 'notify_checkout' } });
  assert.ok((await linkedTracking()).checkoutNotifiedAt);
  await http(stayPath, { method: 'PATCH', token: responder, body: { action: 'check_out' } });
  await waitFor(citizenFeed, 'shelter_request_update', (data) => data.requestId === stay.requestId && data.status === 'checked_out' && data.checkedOutAt);
  trackedStay = await linkedTracking();
  assert.equal(trackedStay.status, 'checked_out');
  assert.ok(trackedStay.checkedOutAt);
  assert.equal((await http(campPath)).data.capacity.available, 5);
  assert.deepEqual(await readCounts(), { ...beforeAdmission, current: 0 });
  const departures = (await http('/notifications', { token: citizen })).notifications.filter(({ message }) => message.includes(stay.requestId));
  assert.equal(departures.length, 1);
  assert.equal(departures[0].title, 'Shelter departure recorded');
  assert.equal((await http('/notifications', { token: otherResponder })).notifications.some(({ message }) => message.includes(stay.requestId)), false);

  const guest = await http('/guests', {
    method: 'POST', token: responder, status: 201,
    body: { centerId: camp._id, firstName: 'Test', lastName: 'Guest', gender: 'other', mobilePhone: '0000000000' },
  });
  await waitFor(responderFeed, 'guest_stay_updated');
  await waitFor(governmentFeed, 'guest_stay_updated');
  assert.equal(otherFeed.messages.some(({ type }) => type === 'guest_stay_updated'), false);
  await http('/guests', { token: citizen, status: 403 });
  assert.equal((await http('/guests?search=Guest', { token: government }))[0].id, guest.id);
  assert.equal((await http(campPath)).data.capacity.available, 4);
  assert.deepEqual((await http(campPath)).data.admissionAllocations, allocations(0));
  await http(`/guests/${guest.id}`, { method: 'PUT', token: responder, body: { firstName: 'Updated' } });
  assert.equal((await http(`/guests/${guest.id}`, { token: government })).firstName, 'Updated');
  assert.equal((await readCounts()).current, 1);
  await http(`/guests/${guest.id}/checkout`, { method: 'POST', token: responder, body: {}, status: 409 });
  await http(`/guests/${guest.id}`, { method: 'DELETE', token: responder, status: 409 });
  const walkInNotice = await http(`/guests/${guest.id}/checkout-notice`, { method: 'POST', token: responder, body: {} });
  assert.equal((await readNotice(guest.id)).notifiedAt, walkInNotice.checkoutNotifiedAt);
  const departed = await http(`/guests/${guest.id}/checkout`, { method: 'POST', token: responder, body: {} });
  assert.ok(departed.checkedOutAt);
  assert.equal((await readCounts()).current, 0);
  assert.equal((await http(`/guests/${guest.id}/checkout`, { method: 'POST', token: responder, body: {} })).checkedOutAt, departed.checkedOutAt);
  assert.equal((await readNotice(guest.id)).departedAt, departed.checkedOutAt);
  await http(`/guests/${guest.id}`, { method: 'DELETE', token: responder, status: 204 });
  assert.equal((await http(campPath)).data.capacity.available, 5);
  assert.deepEqual((await http(campPath)).data.admissionAllocations, allocations(0));
  await http(campPath, { method: 'PATCH', token: citizen, body: { admissionAllocations: { food: 50 } }, status: 403 });
  await http(campPath, { method: 'PATCH', token: responder, body: { admissionAllocations: { food: -1 } }, status: 400 });
  await http(campPath, { method: 'PATCH', token: responder, body: { admissionAllocations: { food: 50 } } });
  assert.deepEqual((await http(campPath)).data.admissionAllocations, { food: 50, water: 0, medicine: 0 });

  await http('/operations/summary', { status: 401 });
  await http('/operations/summary', { token: citizen, status: 403 });
  await http('/operations/map', { token: responder, status: 403 });
  await http('/operations/search?q=Test', { token: citizen, status: 403 });
  const { data: operationSummary } = await http(`/operations/summary?camp=${camp._id}`, { token: government });
  assert.equal(operationSummary.kpis.operationalCamps, 1);
  assert.equal(operationSummary.kpis.availableBeds, 5);
  assert.equal(operationSummary.occupancy.occupied, 0);
  assert.ok(operationSummary.categories.every(({ total }) => total > 0));
  await http('/operations/summary?from=2026-02-31', { token: government, status: 400 });
  const { data: matches } = await http(`/operations/search?q=${emergency.requestId}`, { token: government });
  assert.equal(matches[0].id, emergency.requestId);
  const { data: [listedIncident] } = await http(`/emergency-requests?requestId=${emergency.requestId}&compact=true&sort=newest`, { token: government });
  assert.equal(listedIncident.requestId, emergency.requestId);
  assert.equal('contactPhone' in listedIncident || 'description' in listedIncident || 'statusHistory' in listedIncident, false);

  const area = { kind: 'area', title: 'Test reported flood area', latitude: 12.97, longitude: 77.59, radiusKm: 3, source: 'Isolated integration test' };
  await http('/operations/map/reports', { method: 'POST', token: responder, body: area, status: 403 });
  const { data: mapReport } = await http('/operations/map/reports', { method: 'POST', token: government, body: area, status: 201 });
  await waitFor(governmentFeed, 'operations_map_updated');
  const { data: responseMap } = await http('/operations/map', { token: government });
  assert.ok(responseMap.reports.some((item) => String(item._id) === mapReport.id));
  assert.ok(responseMap.camps.some((item) => String(item._id) === String(camp._id)));
  assert.ok(responseMap.incidents.every((item) => !item.contactPhone && !item.description));
  assert.equal(citizenFeed.messages.some(({ type }) => type === 'operations_map_updated'), false);
  await http(`/operations/map/reports/${mapReport.id}/close`, { method: 'PATCH', token: government });
  const { data: afterClosure } = await http('/operations/map', { token: government });
  assert.equal(afterClosure.reports.some((item) => String(item._id) === mapReport.id), false);
  const auditReport = await require('../models/OperationsReport').findById(mapReport.id).select('+audit').lean();
  assert.deepEqual(auditReport.audit.map(({ action }) => action), ['reported', 'closed']);

  const draftAlert = {
    governmentAlert: true, title: 'Isolated test notice', message: 'Test fixture only.',
    type: 'Info', priority: 'Medium', expiresAt: new Date(Date.now() + 3600000).toISOString(), targetAudience: { roles: ['Government'] },
  };
  await http('/notifications', { method: 'POST', token: responder, body: draftAlert, status: 403 });
  const published = await http('/notifications', { method: 'POST', token: government, body: draftAlert, status: 201 });
  const alertInbox = await http('/notifications?view=government-alerts', { token: government });
  assert.equal(alertInbox.notifications[0]._id, published._id);
  assert.equal(alertInbox.canManageAlerts, true);
  assert.equal((await http('/notifications', { token: citizen })).notifications.some(({ _id }) => _id === published._id), false);
  const previousUnread = (await http('/notifications?view=inbox', { token: government })).unreadCount;
  await http(`/notifications/${published._id}/read`, { method: 'PUT', token: government });
  assert.equal((await http('/notifications?view=inbox', { token: government })).unreadCount, previousUnread - 1);
  await http(`/notifications/${published._id}/retract`, { method: 'PATCH', token: government });
  assert.ok((await http('/notifications?view=government-alerts', { token: government })).notifications[0].retractedAt);
  assert.equal((await http(`/camps/nearby?lat=${location.latitude}&lng=${location.longitude}`)).data.some((item) => 'governmentAudit' in item), false);

  await t.test('jurisdiction, failures, escalation, competing officers and double-booking', async (incidentTest) => {
    const region = { code: 'TEST', west: 77, south: 12, east: 78, north: 13 };
    const regional = await User.create({ name: 'Test regional officer', role: 'Government',
      operationalRegion: region, staffId: 'test-region', password: passwordHash });
    const login = async (user) => (await http('/auth/' + (user.role === 'Government' ? 'government-login' : 'rescue-center-login'), {
      method: 'POST', body: { [user.role === 'Government' ? 'employeeId' : 'centerId']: user.staffId, password },
    })).token;
    const officer2 = await login(regional);
    assert.equal((await http('/notifications?view=government-alerts', { token: officer2 })).canManageAlerts, false);
    await http('/notifications', { method: 'POST', token: officer2, body: draftAlert, status: 403 });
    await http(`/notifications/${published._id}/retract`, { method: 'PATCH', token: officer2, status: 403 });
    const teams = await User.create([1, 2].map(index => ({
      name: 'Test crew ' + index, role: 'Relief_Staff', operationalRegion: region,
      staffId: 'test-crew-' + index, password: passwordHash,
      responderProfile: { active: true, verified: true, qualifications: ['rescue'] },
    })));
    const tokens = await Promise.all(teams.map(login));
    await ReliefCamp.create({ name: 'Test stale base', address: 'Test only', location: { coordinates: [77.53, 12.93] },
      capacity: { total: 3, available: 3 }, manager: teams[0]._id, operationalStatus: 'open', verificationStatus: 'verified',
      lastUpdated: new Date(Date.now() - 2 * 86400000) });
    const [one, two, three, outside] = await EmergencyRequest.create([1, 2, 3, 4].map(i => ({
      requestId: 'TEST-INCIDENT-' + i, requester: citizenProfile.user._id, category: 'flood', affectedPeople: 2,
      urgency: 'critical', location: { type: 'Point', coordinates: [77.59, i === 4 ? 14 : 12.96] },
      trackingTokenHash: 'a'.repeat(64), trackingExpiresAt: new Date(Date.now() + 60000), status: 'acknowledged',
    })));
    const path = item => '/emergency-requests/' + item.requestId;
    const readMap = async () => (await http('/operations/map', { token: officer2 })).data;
    const scoped = await readMap();
    assert.equal(scoped.incidents.some(item => item.requestId === outside.requestId), false);
    assert.ok(scoped.incidents.some(item => item.requestId === one.requestId));
    const localMap = await http('/operations/map?west=77.5&east=77.6&north=13&south=12.9', { token: officer2 });
    assert.ok(localMap.data.incidents.some(item => item.requestId === one.requestId));
    await http(path(outside) + '/recommendations', { token: officer2, status: 404 });
    await http(path(outside) + '/assign', { token: officer2, method: 'POST', body: { responderId: teams[0].id }, status: 404 });
    await http(path(one) + '/recommendations', { token: citizen, status: 403 });
    await http(path(one) + '/track', { token: otherResponder, status: 403 });
    await http(path(one) + '/assign', { token: responder, method: 'POST', status: 403 });
    const suggestions = (await http(path(one) + '/recommendations', { token: officer2 })).data;
    assert.ok(suggestions.teams.find(team => team.id === teams[0].id).stale);
    assert.equal(suggestions.teams.find(team => team.id === teams[0].id).travelMinutes, undefined);
    assert.equal(suggestions.teams.length, 2);
    const roster = await http('/emergency-requests/responders?page=1&limit=1&availability=available&details=true', { token: officer2 });
    assert.equal(roster.data.length, 1);
    assert.equal(roster.pagination.total, 2);
    assert.equal((await http('/notifications?view=unread', { token: officer2 })).unreadCount, 0);
    const escalation = { method: 'POST', token: officer2, headers: { 'Idempotency-Key': randomUUID() }, body: { reason: 'Fictional training' } };
    await http(path(one) + '/escalate', escalation);
    assert.ok((await http(path(one) + '/escalate', escalation)).data.duplicate);
    const assign = async (item, team, token) => {
      const response = await fetch('http://' + address + '/api' + path(item) + '/assign', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ responderId: team.id, expectedUpdatedAt: item.updatedAt }),
      });
      await response.json();
      return response.status;
    };
    const latest = await EmergencyRequest.findById(one._id);
    const firstRace = await Promise.all([assign(latest, teams[0], government), assign(latest, teams[1], officer2)]);
    assert.deepEqual(firstRace.slice().sort(), [200, 409]);
    const winner = firstRace.indexOf(200);
    const assigned = await EmergencyRequest.findById(one._id);
    assert.deepEqual(assigned.statusHistory.map(entry => entry.action), ['escalated', 'assigned']);
    await assert.rejects(EmergencyRequest.updateOne({ _id: one._id }, { $set: { 'statusHistory.0.note': 'changed' } }), /append-only/);
    assert.equal(await assign(assigned, teams[1 - winner], officer2), 200);
    await http(path(one) + '/respond', { method: 'POST', token: tokens[winner], body: { decision: 'accept' }, status: 403 });
    await http(path(one) + '/respond', { method: 'POST', token: tokens[1 - winner], body: { decision: 'decline' } });
    const secondRace = await Promise.all([assign(two, teams[0], government), assign(three, teams[0], officer2)]);
    assert.deepEqual(secondRace.slice().sort(), [200, 409]);
    const activePath = path(secondRace[0] === 200 ? two : three);
    const locationURL = activePath + '/team-location';
    const fix = { method: 'PUT', token: tokens[0], body: { consent: true, location } };
    await http(locationURL, { ...fix, status: 403 });
    await http(activePath + '/respond', { method: 'POST', token: tokens[0], body: { decision: 'accept' } });
    await http(locationURL, { ...fix, body: { location }, status: 400 });
    await http(locationURL, { ...fix, token: tokens[1], status: 403 });
    await http(locationURL, fix);
    assert.ok((await readMap()).teams.some(team => team.source === 'Shared GPS'));
    assert.equal('teamFix' in (await http(activePath + '/track', { token: citizen })).data, false);
    await incidentTest.test('expired team positions disappear and cleanup preserves the incident', async () => {
      const filter = { requestId: activePath.split('/').at(-1) };
      assert.equal((await EmergencyRequest.clearExpiredPositions()).modifiedCount, 0);
      await EmergencyRequest.updateOne(filter, { $set: { 'teamFix.expiresAt': new Date(Date.now() - 1000) } });
      assert.ok(!(await readMap()).teams.some(team => team.source === 'Shared GPS'));
      assert.equal((await EmergencyRequest.clearExpiredPositions()).modifiedCount, 1);
      const retained = await EmergencyRequest.findOne(filter).select('+teamFix').lean();
      assert.equal(retained.status, 'accepted');
      assert.equal(retained.teamFix, undefined);
    });
    await http(locationURL, fix);
    await http(locationURL, { token: tokens[0], method: 'DELETE' });
    assert.ok(!(await readMap()).teams.some(team => team.source === 'Shared GPS'));
    await http(locationURL, fix);
    await http(activePath + '/cancel', { method: 'POST', token: citizen });
    assert.ok(!(await readMap()).teams.some(team => team.source === 'Shared GPS'));
    assert.equal(await EmergencyRequest.countDocuments({ assignmentSlot: { $in: teams.map(team => team._id) } }), 0);
  });

  await t.test('two concurrent reservations cannot consume the same last bed', async () => {
    const lastBed = await ReliefCamp.create({ name: 'Test last bed', address: 'Test record', location: { coordinates: [77.54, 12.94] },
      capacity: { total: 1, available: 1 }, manager: staff._id, operationalStatus: 'open', verificationStatus: 'verified' });
    const stays = await require('../models/ShelterRequest').create([1, 2].map(() => ({
      trackingTokenHash: 'a'.repeat(64), trackingExpiresAt: new Date(Date.now() + 60000), familySize: 1, camp: lastBed._id,
    })));
    const statuses = await Promise.all(stays.map(async stay => {
      const result = await fetch('http://' + address + '/api/shelter-requests/' + stay.requestId, {
        method: 'PATCH', headers: { Authorization: 'Bearer ' + responder, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
      await result.json();
      return result.status;
    }));
    assert.deepEqual(statuses.sort(), [200, 409]);
    assert.deepEqual((await ReliefCamp.findById(lastBed._id).lean()).capacity, { total: 1, available: 0, reserved: 1 });
  });
});
