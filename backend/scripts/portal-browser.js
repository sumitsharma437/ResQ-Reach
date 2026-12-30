// Self-contained browser test. Never use the configured application database or contact services.
const assert = require('node:assert/strict');
const path = require('node:path');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const uri = process.env.RESQ_TEST_MONGO_URI;
assert.match(uri || '', /^mongodb:\/\/127\.0\.0\.1:\d+\/(\?[^/]*)?$/);
const dbName = process.argv[2] === 'serve' ? process.env.RESQ_BROWSER_DB : 'resq_browser_' + randomUUID();
assert.match(dbName, /^resq_browser_[0-9a-f-]{36}$/);
Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: process.env.RESQ_BROWSER_SECRET || randomUUID(),
  RATE_LIMIT_MAX_REQUESTS: '100', RATE_LIMIT_STAFF_READS: '600',
  OSRM_URL: '', TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '' });

async function serve() {
  const express = require('express');
  const { app, server, wss } = require('../app');
  const bundle = path.resolve(__dirname, '../../frontend/build');
  await mongoose.connect(uri, { dbName });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const local = express();
  local.use('/api/emergency', (_req, res) => res.sendStatus(403));
  local.use('/api/notifications', (req, res, next) => req.method === 'POST' ? res.sendStatus(403) : next());
  local.use('/api/geocode', (_req, res) => res.sendStatus(503));
  local.use((req, res, next) => req.path.startsWith('/api/') ? app(req, res) : next());
  local.use(express.static(bundle));
  local.get('*', (_req, res) => res.sendFile(path.join(bundle, 'index.html')));
  server.removeListener('request', app);
  server.on('request', local);
  server.listen(Number(process.argv[3]) || 0, '127.0.0.1', () => process.send(server.address().port));
  process.on('message', async () => {
    for (const socket of wss.clients) socket.terminate();
    server.close();
    server.closeAllConnections();
    await mongoose.disconnect();
    process.exit(0);
  });
}

async function testPortal() {
  const { chromium } = require('playwright-core');
  const User = require('../models/User');
  const Camp = require('../models/ReliefCamp');
  const Incident = require('../models/EmergencyRequest');
  const password = 'TEST-' + randomUUID();
  const hash = await require('bcryptjs').hash(password, 4);
  const directory = process.env.RESQ_SCREENSHOTS || require('node:os').tmpdir();
  const errors = [];
  let child, browser, port, current;
  const start = async () => {
    child = fork(__filename, ['serve', String(port || 0)], { env: { ...process.env,
      RESQ_BROWSER_DB: dbName, RESQ_BROWSER_SECRET: process.env.JWT_SECRET } });
    [port] = await once(child, 'message');
  };
  const stop = async () => {
    if (child?.connected) { child.send('stop'); await once(child, 'exit'); }
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(directory, 'resq-' + name + '.png') });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow ' + name);
  };
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const visible = async (locator) => locator.first().waitFor({ state: 'visible', timeout: 8500 });
  try {
    await mongoose.connect(uri, { dbName });
    await start();
    const origin = 'http://127.0.0.1:' + port;
    assert.equal(await Incident.countDocuments(), 0);
    const [citizen, officer, staff, manager] = await User.create([
      { name: 'Test Citizen', role: 'Public', email: 'fictional@example.test', password: hash },
      { name: 'Test Officer', role: 'Government', staffId: 'TEST-GOV', password: hash },
      { name: 'Test Rescue', role: 'Relief_Staff', staffId: 'TEST-STAFF', password: hash,
        responderProfile: { active: true, verified: true, qualifications: ['rescue'] } },
      { name: 'Test Manager', role: 'Relief_Staff', staffId: 'TEST-MANAGER', password: hash },
    ]);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const session = async (user, route) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, permissions: [] });
      await context.route('**/*', r => {
        const url = new URL(r.request().url());
        return url.origin === origin || url.hostname === 'tile.openstreetmap.org' ? r.continue() : r.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(7500);
      page.on('dialog', dialog => dialog.accept());
      page.on('pageerror', err => { errors.push(err.message); console.log('browser exception', err.message); });
      const [endpoint, field] = user.role === 'Government' ? ['government-login', 'employeeId']
        : user.role === 'Public' ? ['login', 'email'] : ['rescue-center-login', 'centerId'];
      const result = await context.request.post(origin + '/api/auth/' + endpoint, { data: { [field]: user.staffId || user.email, password } });
      assert.ok(result.ok(), endpoint + ' login');
      const { token } = await result.json();
      await page.addInitScript(token => localStorage.setItem('authToken', token), token);
      await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
      return page;
    };
    const [a,b,c,d] = await Promise.all([session(citizen, '/dashboard/emergency-assistance'), session(officer, '/government/dashboard'),
      session(staff, '/rescue-center/dashboard'), session(manager, '/rescue-center/dashboard')]);
    current = b;
    await visible(b.getByText('No active incidents in this area.'));
    assert.equal(await b.locator('.gov-kpi strong').allTextContents().then(v => v.join()), '0,0,1,0');
    console.log('PASS 4 authenticated sessions, empty incident and camp views');
    await Camp.create([staff, manager].map((user, i) => ({
      name: i ? 'Test Shelter' : 'Test Base', address: 'Fictional training record', location: { coordinates: [77.530 + i * .084, 12.967] },
      capacity: { total: 30, available: 24 }, manager: user._id, verificationStatus: 'verified', operationalStatus: 'open',
      resources: { water: { status: 'limited', quantity: 8, unit: 'L' } },
    })));
    await button(b, 'Operations Map').click();
    await visible(b.locator('.gov-map'));
    current = a;
    await button(a, 'Send SOS').first().click();
    const form = a.getByRole('dialog');
    await form.getByLabel('Emergency category').selectOption('flood');
    await button(form, 'Use my location').click();
    await visible(form.getByText(/permission was denied/));
    await button(form, 'Review request').click();
    assert.equal(await Incident.countDocuments(), 0);
    console.log('PASS GPS denied, missing coordinates prevented');
    await a.context().grantPermissions(['geolocation']);
    await a.context().setGeolocation({ latitude: 12.9716, longitude: 77.5946, accuracy: 10 });
    await button(form, 'Use my location').click();
    await visible(form.getByText(/±10 m/));
    await form.getByLabel(/Short description/).fill('Fictional training incident');
    await button(form, 'Review request').click();
    await button(form, 'Confirm and send to ResQ-Reach').click();
    await form.getByRole('link', { name: 'Track request' }).click();
    const record = await Incident.findOne().lean();
    const id = record.requestId;
    const marker = b.locator('.gov-map-marker[title*="' + id + '"]');
    current = b;
    await visible(marker);
    await visible(b.getByText('12.9716, 77.5946'));
    await marker.click();
    const drawer = b.locator('.gov-selection');
    await visible(drawer.getByText(/km straight line/));
    await visible(drawer.getByText('Test Rescue'));
    console.log('PASS live SOS marker, coordinates, team and distance');
    await shot(b, 'map');
    await button(drawer, 'Acknowledge').first().click();
    await button(drawer.locator('.gov-confirm'), 'Acknowledge').click();
    await visible(a.locator('.phase05-status-summary').getByText('Waiting for government assignment'));
    await drawer.getByRole('radio').check();
    await button(drawer, 'Assign team').click();
    await button(drawer, 'Confirm assignment').click();
    current = c;
    await button(c, 'Verify and accept').click();
    const status = async (citizenText, governmentText) => {
      await visible(a.locator('.phase05-status-summary strong').filter({ hasText: citizenText }));
      await visible(drawer.locator('.gov-badge').filter({ hasText: governmentText }));
    };
    await status('Verified and accepted', 'Accepted');
    await button(c, 'Mark en route').click();
    await status('Responder en route', 'En route');
    await button(c, 'Mark arrived').click();
    await status('Responder arrived', 'Arrived');
    await button(c, 'Start assistance').click();
    await status('Assistance in progress', 'In progress');
    await c.locator('.guest-intake-actions select').selectOption('assistance_provided');
    await button(c, 'Record outcome and close').click();
    await status('Resolved', 'Resolved');
    assert.equal(await marker.count(), 0);
    console.log('PASS acknowledge, assign, accept, travel, arrival, assistance, resolution on three screens');
    current = b;
    await button(b, 'Overview').click();
    await visible(b.locator('.gov-kpi strong').filter({ hasText: /^48$/ }));
    assert.deepEqual(await b.locator('.gov-kpi strong').allTextContents(), ['0','0','1','48']);
    current = d;
    await button(d, 'Manage camps').click();
    await d.locator('.phase04-managed-camp summary').first().click();
    await d.getByLabel(/Occupied beds/).fill('10');
    await button(d, 'Save camp and resource updates').click();
    await visible(b.locator('.gov-kpi strong').filter({ hasText: /^44$/ }));
    const camps = await (await b.request.get(origin + '/api/camps/nearby?lat=12.97&lng=77.59')).json();
    assert.equal(camps.data.find(item => item.name === 'Test Shelter').capacity.available, 20);
    console.log('PASS managed capacity synchronized with overview and public API');
    current = b;
    await stop();
    await visible(b.getByText(/Reconnecting · Polling/));
    await button(b, 'SOS & Incidents').click();
    await visible(b.locator('.gov-error'));
    await b.locator('.gov-toolbar select').first().selectOption('resolved');
    await start();
    await visible(b.locator('.gov-table').getByText(id));
    assert.equal((await Incident.findById(record._id)).status, 'resolved');
    console.log('PASS API process restart, failure warning, reconnect and persistence');
    await Incident.collection.insertMany(['trapped', 'medical', 'food'].map((category, i) => ({
      requestId: 'TEST-TRAINING-00' + (i + 1), status: 'submitted', urgency: ['critical', 'high', 'normal'][i],
      category, affectedPeople: 2, description: 'Fictional training record', createdAt: new Date(Date.now() - (i + 1) * 300000),
      updatedAt: new Date(), location: { type: 'Point', coordinates: [77.55 + .04 * i, 12.97 + .015 * i] },
    })));
    await button(b, 'Overview').click();
    await visible(b.getByText('TEST-TRAINING-001'));
    for (const [width, height, name] of [[1440,960,'desktop'],[820,1080,'tablet'],[390,844,'phone']]) {
      await b.setViewportSize({ width, height });
      await shot(b, name);
      await button(b, 'Open map').click();
      await visible(b.locator('.gov-map'));
      if (width < 768) await b.locator('.gov-list-toggle').click();
      await b.locator('.gov-incident').first().click();
      await visible(b.locator('.gov-selection h2'));
      await visible(b.locator('.gov-selection .gov-candidates'));
      await shot(b, name + '-drawer');
      await b.reload({ waitUntil: 'domcontentloaded' });
      await visible(b.locator('.gov-selection h2'));
      await button(b, 'Close details').click();
      if (width < 768) await button(b, 'Expand navigation').click();
      await button(b, 'Overview').click();
      await visible(b.getByText('TEST-TRAINING-001'));
    }
    await b.setViewportSize({ width: 1440, height: 960 });
    await b.locator('.gov-incident').first().click();
    await visible(b.locator('.gov-map .leaflet-overlay-pane path'));
    await b.locator('.gov-notice-button').click();
    await button(b, 'Mark as read').first().click();
    await visible(b.getByText('0 unread', { exact: true }));
    await b.keyboard.press('Escape');
    for (const [section, text] of [
      ['SOS & Incidents', 'Incident queue'], ['Rescue Teams', 'Rescue team roster'], ['Relief Camps', 'Relief camp directory'],
      ['Alerts', 'Published alerts'], ['Analytics', 'Average time to arrive'], ['Settings', 'Officer profile'],
    ]) {
      await button(b, section).click();
      await visible(b.locator('.gov-main').getByText(text, { exact: true }));
      assert.equal(await b.locator('.gov-nav-group button[aria-current=page]').count(), 1);
      if (section === 'Relief Camps') {
        await button(b, 'Inventory').click();
        await visible(b.getByText('Camp inventory', { exact: true }));
        await button(b, 'Checkout notices').click();
        await visible(b.getByText('No checkout notices yet.'));
      }
    }
    await button(b, 'Operations Map').click();
    await visible(b.locator('.gov-incident'));
    await b.getByLabel('Filter by urgency').selectOption('critical');
    assert.equal(await b.locator('.gov-incident').count(), 1);
    await b.locator('.gov-layers summary').click();
    await b.locator('.gov-layers').getByText('Unassigned SOS').click();
    assert.equal(await b.locator('.gov-incident').count(), 0);
    await b.locator('.gov-layers').getByText('Unassigned SOS').click();
    await b.locator('.gov-layers summary').click();
    await button(b, 'Full screen').click();
    await button(b, 'Fit active incidents').click();
    await button(b, 'Recenter on visible records').click();
    await b.keyboard.press('Escape');
    await visible(button(b, 'Full screen'));
    await b.getByLabel('Find place or coordinates').fill('12.97, 77.55');
    await button(b, 'Find location').click();
    await button(b, 'Search this view').click();
    await visible(button(b, 'Clear bounds'));
    await button(b, 'Clear bounds').click();
    console.log('PASS sections, active nav, inbox, inventory, checkout, urgency, layers, coordinates, viewport and fullscreen');
    assert.deepEqual(errors, []);
    console.log('PASS desktop/tablet/mobile, list selection and refresh-safe details');
  } catch (error) {
    if (current) {
      await current.screenshot({ path: path.join(directory, 'resq-failure.png') }).catch(() => {});
      console.error('Failure on', new URL(current.url()).pathname);
    }
    throw error;
  } finally {
    await browser?.close();
    await stop();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
if (process.argv[2] === 'serve') void serve();
else testPortal().catch(error => { console.error(error.message.split('Call log:')[0], error.stack.split('\n').filter(line => line.includes('portal-browser.js')).at(-1)); process.exitCode = 1; });
