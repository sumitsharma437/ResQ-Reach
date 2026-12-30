const bcrypt = require('bcryptjs');
const config = require('../config/env');
const User = require('../models/User');

const accounts = {
  citizen: { name: 'Test Citizen', role: 'Public', email: 'citizen@resq.test' },
  government: { name: 'Test Government Admin', role: 'Government', staffId: 'RESQ-ADMIN' },
  'rescue-center': {
    name: 'Test Rescue Center',
    role: 'Relief_Staff',
    staffId: 'RESQ-CENTER',
    responderProfile: { verified: true, active: true, qualifications: ['medical', 'rescue', 'relief'] },
  },
};

const isLoopbackHost = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

function localTestEnabled() {
  if (config.nodeEnv !== 'development' || !config.localTestPassword || config.localTestPassword.length < 12
    || Buffer.byteLength(config.localTestPassword) > 72) return false;
  try {
    const uri = new URL(config.mongoUri);
    return uri.protocol === 'mongodb:' && isLoopbackHost(uri.hostname);
  } catch {
    return false;
  }
}

function isLocalTestRequest(req) {
  if (!localTestEnabled() || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  try {
    const { host, origin } = req.headers;
    return Boolean(host) && isLoopbackHost(new URL(`http://${host}`).hostname)
      && (!origin || isLoopbackHost(new URL(origin).hostname));
  } catch {
    return false;
  }
}

let ready = false;

async function prepareLocalTestAccounts() {
  ready = false;
  if (!localTestEnabled()) return;

  await User.init();
  for (const [portal, account] of Object.entries(accounts)) {
    const user = await User.findOne({ localTestAccount: portal });
    if (user && user.role === account.role && user.email === account.email && user.staffId === account.staffId
      && user.password && await bcrypt.compare(config.localTestPassword, user.password)) continue;

    const password = await bcrypt.hash(config.localTestPassword, 12);
    const testUser = user || new User({ localTestAccount: portal });
    testUser.set({ ...account, password, isGuest: false });
    await testUser.save();
  }
  ready = true;
}

function describeLocalTestAccount(req, res) {
  const portal = req.params.portal;
  if (!isLocalTestRequest(req) || !Object.hasOwn(accounts, portal)) return res.sendStatus(404);
  res.set('Cache-Control', 'no-store');
  if (!ready) return res.status(503).json({ message: 'Local test accounts are not ready.' });
  const { email, staffId } = accounts[portal];
  return res.json({ identifier: email || staffId, password: config.localTestPassword });
}

module.exports = { describeLocalTestAccount, isLocalTestRequest, localTestEnabled, prepareLocalTestAccounts };
