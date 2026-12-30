// Run on a local test server only. Never select an existing database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const uri = process.env.RESQ_TEST_MONGO_URI;
assert.match(uri || '', /^mongodb:\/\/127\.0\.0\.1:\d+\/(\?[^/]*)?$/);
process.env.JWT_SECRET = randomUUID();
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
const { server, wss } = require('../app');
const Incident = require('../models/EmergencyRequest');
const User = require('../models/User');
const dbName = 'resq_perf_' + randomUUID();

async function measure() {
  await mongoose.connect(uri, { dbName });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const officer = await User.create({ name: 'TEST Officer', role: 'Government' });
  const staff = await User.create({ name: 'TEST Team', role: 'Relief_Staff',
    responderProfile: { verified: true, active: true, qualifications: ['rescue'] } });
  const now = Date.now();
  await Incident.collection.insertMany(Array.from({ length: 10000 }, (_, i) => ({
    requestId: 'TEST-' + i, status: i < 180 ? 'submitted' : 'resolved',
    category: 'flood', urgency: 'critical', affectedPeople: 1,
    createdAt: new Date(now - i * 3600000), updatedAt: new Date(now - i * 3600000),
    location: { type: 'Point', coordinates: [77 + (i % 100) / 1000, 12 + (i % 50) / 1000] }
  })));
  const active = ['submitted','acknowledged','assigned','accepted','en_route','arrived','in_progress'];
  for (const [name, query] of [
    ['active', Incident.find({ status: { $in: active } }).sort({ urgency: 1, createdAt: 1 }).limit(251)],
    ['recent', Incident.find().sort({ updatedAt: -1 }).limit(7)],
    ['near', Incident.find({ location: { $near: { $geometry: { type: 'Point', coordinates: [77, 12] }, $maxDistance: 500 } } }).limit(5)],
    ['busy', Incident.find({ assignedResponder: staff._id, status: { $in: active.slice(2) } })],
  ]) {
    const { executionStats: stats, queryPlanner: plan } = await query.explain('executionStats');
    console.log(name, stats.nReturned, stats.totalDocsExamined, stats.totalKeysExamined,
      [...new Set(JSON.stringify(plan.winningPlan).match(/"indexName":"[^"]+"/g))], /"stage":"SORT"/.test(JSON.stringify(plan.winningPlan)) ? 'sort' : '');
  }
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const token = jwt.sign({ userId: officer.id, role: officer.role }, process.env.JWT_SECRET, { expiresIn: '5m' });
  for (const path of ['operations/summary?view=overview', 'operations/map', 'emergency-requests?compact=true&status=pending&limit=20']) {
    const samples = [];
    for (let i = 0; i < 23; i++) {
      const start = performance.now();
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(response.status, 200);
      await response.json();
      if (i >= 3) samples.push(performance.now() - start);
    }
    samples.sort((a,b) => a-b);
    console.log(path, 'median ms', ((samples[9]+samples[10])/2).toFixed(2), 'p95 ms', samples[18].toFixed(2));
  }
}
measure().finally(async () => {
  server.close();
  wss.close();
  if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
