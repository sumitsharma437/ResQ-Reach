const express = require('express');
const cors = require('cors');
const http = require('http');
const WebSocket = require('ws');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
const errorHandler = require('./middleware/errorHandler');
const { handleOfflineSync, addSyncMetadata } = require('./middleware/offlineSyncMiddleware');
const pushService = require('./services/pushService');
const mongoose = require('mongoose');

// Import routes
const authRoutes = require('./routes/authRoutes');
const reliefRoutes = require('./routes/reliefRoutes');
const emergencyRoutes = require('./routes/emergencyRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const languageRoutes = require('./routes/languageRoutes');
const videoRoutes = require('./routes/videoRoutes');
const syncRoutes = require('./routes/syncRoutes');
const campRoutes = require('./routes/campRoutes');
const mapDataRoutes = require('./routes/mapDataRoutes');
const emergencyRequestRoutes = require('./routes/emergencyRequestRoutes');
const shelterRequestRoutes = require('./routes/shelterRequestRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const operationsRoutes = require('./routes/operationsRoutes');
const guestRoutes = require('./routes/guestRoutes');
const { setWebSocketServer } = require('./services/campEvents');
const requestRealtime = require('./services/requestRealtime');
const { authenticateToken, getDecodedUser, verifySession } = require('./middleware/authMiddleware');

const app = express();
const server = http.createServer(app);

// WebSocket server for real-time notifications
const wss = new WebSocket.Server({ server, path: '/ws', maxPayload: 16384 });
setWebSocketServer(wss);

// SECURE WEBSOCKET CONNECTION HANDLING WITH JWT AUTHENTICATION
wss.on('connection', (ws, req) => {
  ws.on('error', () => ws.terminate());
  ws.on('message', async (message) => {
    try {
      const data = JSON.parse(message);
      if (data.type === 'auth' && data.token) {
        try {
          const decoded = await getDecodedUser(data.token, req);
          const userId = decoded._id;

          if (ws.authUserId && ws.authUserId !== String(userId)) {
            throw new Error('Socket identity cannot be changed.');
          }

          ws.authUserId = String(userId);
          if (ws.readyState !== WebSocket.OPEN) return;
          ws.authRole = decoded.role;
          ws.region = decoded.operationalRegion;
          clearTimeout(ws.expiry);
          ws.expiry = setTimeout(() => ws.close(1008, 'Session expired'),
            Math.min(2147483647, Math.max(0, (decoded.exp || 0) * 1000 - Date.now())));
          pushService.registerConnection(userId, ws);
          ws.send(JSON.stringify({
            type: 'auth_success',
            message: 'Connection registered for notifications'
          }));
        } catch (err) {
          ws.send(JSON.stringify({ type: 'auth_failed', message: 'Invalid or expired token.' }));
          ws.close();
        }
        return;
      }
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }

      if (data.type === 'subscribe_tracking') {
        if (mongoose.connection.readyState !== 1) {
          ws.send(JSON.stringify({ type: 'tracking_subscription_failed' }));
          return;
        }
        const type = data.requestType === 'shelter' ? 'shelter' : 'emergency';
        const subscribed = await requestRealtime.subscribeTracking(
          ws,
          type,
          String(data.requestId || ''),
          String(data.trackingToken || ''),
          ws.authUserId,
        );
        if (!subscribed) {
          ws.send(JSON.stringify({ type: 'tracking_subscription_failed' }));
          return;
        }
        ws.send(JSON.stringify({ type: 'tracking_subscribed', data: { requestId: data.requestId } }));
      }
    } catch (error) {
      console.error('WebSocket message processing failed:', error.name);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'tracking_subscription_failed' }));
      }
    }
  });
  
  ws.on('close', () => {
    clearTimeout(ws.expiry);
    requestRealtime.removeSocket(ws);
  });
});

// Middleware
app.use(cors({
  origin: config.corsOrigin,
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));

server.requestTimeout = 30000;
server.headersTimeout = 15000;
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// Give signed staff dashboard reads a separate budget so reconciling live
// updates cannot exhaust the allowance for assignments or progress changes.
const staffRead = Symbol('staffRead');
const staffReadsPerWindow = Number.parseInt(process.env.RATE_LIMIT_STAFF_READS, 10);
const limiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: req => req[staffRead] ? (staffReadsPerWindow > 0 ? staffReadsPerWindow : 600) : config.rateLimitMaxRequests,
  keyGenerator: (req) => {
    // Keep independent staff sessions behind one shared IP from exhausting each other.
    try {
      const token = req.header('Authorization')?.replace(/^Bearer /, '');
      if (token) {
        const { userId, role } = verifySession(token, req);
        if (userId && req.method === 'GET' && ['Government', 'Relief_Staff'].includes(role)
          && /^\/(operations|emergency-requests|camps|shelter-requests|guests|notifications|centers|stats)(\/|$)/.test(req.path)) {
          req[staffRead] = true;
          return 'staff-read:' + userId;
        }
        return userId || req.ip;
      }
    } catch { /* Invalid tokens share the anonymous limit. */ }
    return req.ip;
  },
  skip: (req) => {
    // Skip rate limiting for emergency endpoints
    return req.path.includes('/emergency/');
  }
});
app.use('/api', limiter);
app.use('/api/emergency-services', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
}));
app.use('/api/geocode', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
}));
app.use('/api/routes', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
}));

// Keep liveness and external map lookups available while returning a fast,
// explicit 503 for API operations that persist or query MongoDB.
app.get('/api/health', (req, res) => {
  const databaseConnected = mongoose.connection.readyState === 1;
  res.json({
    status: databaseConnected ? 'healthy' : 'degraded',
    ready: databaseConnected,
    timestamp: new Date().toISOString(),
    services: {
      database: databaseConnected ? 'connected' : 'disconnected',
      websocket: `${wss.clients.size} connections`,
    },
  });
});

const databaseRequiredPrefixes = [
  '/auth',
  '/users',
  '/guests',
  '/centers',
  '/relief',
  '/camps',
  '/notifications',
  '/emergency',
  '/emergency-requests',
  '/shelter-requests',
  '/stats',
  '/operations',
  '/languages',
  '/videos',
  '/sync',
];
app.use('/api', (req, res, next) => {
  const databaseRequired = databaseRequiredPrefixes.some((prefix) => (
    req.path === prefix || req.path.startsWith(`${prefix}/`)
  )) && req.path !== '/emergency/services';
  if (!databaseRequired || mongoose.connection.readyState === 1) return next();

  return res.status(503).json({
    success: false,
    error: 'MongoDB is unavailable. This operation was not completed; retry after the database reconnects.',
  });
});

// Offline sync middleware
app.use('/api', (req, res, next) => {
  if (req.header('X-Offline-Sync') !== 'true') return next();
  return authenticateToken(req, res, () => {
    // The legacy offline queue can write center records. Keep it Government-only.
    if (req.user.role !== 'Government' || req.user.operationalRegion) return res.status(403).json({ error: 'Access denied.' });
    return handleOfflineSync(req, res, next);
  });
});
app.use('/api', addSyncMetadata);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', authRoutes.legacyProfileRouter);
app.use('/api/guests', guestRoutes);
app.use('/api', dashboardRoutes);
app.use('/api/operations', operationsRoutes);
app.use('/api/centers', reliefRoutes);
app.use('/api/relief', reliefRoutes);
app.use('/api/camps', campRoutes);
app.use('/api', mapDataRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/emergency-requests', emergencyRequestRoutes);
app.use('/api/shelter-requests', shelterRequestRoutes);
app.use('/api/languages', languageRoutes);
app.use('/api/videos', videoRoutes);
app.use('/api/sync', syncRoutes);

// Error handling
app.use(errorHandler);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

module.exports = { app, server, wss };
