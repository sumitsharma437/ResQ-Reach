const test = require('node:test');
const assert = require('node:assert/strict');
const EmergencyRequest = require('../models/EmergencyRequest');
const requestRealtime = require('../services/requestRealtime');
const {
  canTransition,
  responderCanHandle,
  urgencyForCategory,
} = require('../services/emergencyRequestPolicy');

test('emergency requests follow the permitted lifecycle and keep closed states terminal', () => {
  assert.equal(canTransition('submitted', 'acknowledged'), true);
  assert.equal(canTransition('assigned', 'accepted'), true);
  assert.equal(canTransition('accepted', 'en_route'), true);
  assert.equal(canTransition('en_route', 'arrived'), true);
  assert.equal(canTransition('arrived', 'resolved'), false);
  assert.equal(canTransition('arrived', 'in_progress'), true);
  assert.equal(canTransition('in_progress', 'resolved'), true);
  assert.equal(canTransition('submitted', 'assigned'), false);
  assert.equal(canTransition('resolved', 'assigned'), false);
  assert.equal(canTransition('cancelled', 'acknowledged'), false);
});

test('responder qualification requirements match request category and urgency is server-derived', () => {
  assert.equal(responderCanHandle('medical', ['medical']), true);
  assert.equal(responderCanHandle('medical', ['relief']), false);
  assert.equal(responderCanHandle('flood', ['rescue']), true);
  assert.equal(urgencyForCategory('trapped'), 'critical');
  assert.equal(urgencyForCategory('medical'), 'high');
  assert.equal(urgencyForCategory('shelter'), 'normal');
});

test('tracking tokens are compared as secret hashes without accepting a different token', () => {
  const token = 'unpredictable-test-tracking-token-value-123456';
  const tokenHash = requestRealtime.hashToken(token);
  assert.equal(requestRealtime.matchesHash(token, tokenHash), true);
  assert.equal(requestRealtime.matchesHash(`${token}x`, tokenHash), false);
});

test('emergency request model rejects invalid coordinates and affected-person counts', async () => {
  const request = new EmergencyRequest({
    trackingTokenHash: 'a'.repeat(64),
    trackingExpiresAt: new Date(Date.now() + 60_000),
    category: 'medical',
    urgency: 'high',
    affectedPeople: 101,
    location: { type: 'Point', coordinates: [200, 95] },
  });
  await assert.rejects(request.validate(), (error) => {
    assert.ok(error.errors.affectedPeople);
    assert.ok(Object.keys(error.errors).some((key) => key.startsWith('location')));
    return true;
  });
});
