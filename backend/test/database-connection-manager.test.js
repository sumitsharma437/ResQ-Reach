const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabaseConnectionManager } = require('../services/databaseConnectionManager');

test('database manager retries after failure and runs the connected callback after recovery', async () => {
  let attempts = 0;
  let timerCallback;
  let retryDelay;
  let connectedCallbacks = 0;
  const errors = [];
  const manager = createDatabaseConnectionManager({
    connect: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('database unavailable');
    },
    onConnected: async () => { connectedCallbacks += 1; },
    onError: (error) => errors.push(error.message),
    setTimer: (callback, delay) => {
      timerCallback = callback;
      retryDelay = delay;
      return 1;
    },
    clearTimer: () => {},
  });

  manager.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(retryDelay, 5000);
  assert.deepEqual(errors, ['database unavailable']);

  timerCallback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(connectedCallbacks, 1);
  manager.stop();
});

test('database manager cancels a pending retry on shutdown', async () => {
  let timerCallback;
  let timerCleared = false;
  let attempts = 0;
  const manager = createDatabaseConnectionManager({
    connect: async () => {
      attempts += 1;
      throw new Error('database unavailable');
    },
    onError: () => {},
    setTimer: (callback) => {
      timerCallback = callback;
      return 2;
    },
    clearTimer: (timerId) => { timerCleared = timerId === 2; },
  });

  manager.start();
  await new Promise((resolve) => setImmediate(resolve));
  manager.stop();
  timerCallback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timerCleared, true);
  assert.equal(attempts, 1);
});
