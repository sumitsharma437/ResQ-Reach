const Notification = require('../models/Notification');
const mongoose = require('mongoose');
const pushService = require('../services/pushService');
const notifyRecipients = async ({ roles = [], userIds = [] } = {}) => {
  const recipients = roles.length || userIds.length ? roles : ['Public', 'Government', 'Relief_Staff'];
  await Promise.all([
    ...recipients.map((role) => pushService.sendEventToRole(role, 'notifications_updated', {})),
    ...userIds.map((id) => pushService.sendEventToUser(id, 'notifications_updated', {})),
  ]);
};

const notificationAccess = (user) => ({
  isActive: true,
  $and: [
    { $or: [{ expiresAt: { $gt: new Date() } }, { expiresAt: null }] },
    { $or: [
      { 'targetAudience.roles': user.role },
      { 'targetAudience.userIds': user._id },
      { 'targetAudience.roles.0': { $exists: false }, 'targetAudience.userIds.0': { $exists: false } },
    ] },
  ],
});

// Get notifications for user (with offline support)
const getNotifications = async (req, res) => {
  try {
    const { lastSync, lat, lng, limit = 20, view } = req.query;
    
    const dashboardAlerts = view === 'government-alerts';
    if (dashboardAlerts && req.user.role !== 'Government') return res.status(403).json({ error: 'Access denied.' });
    const query = dashboardAlerts ? { governmentAlert: true } : notificationAccess(req.user);
    if (view === 'unread') {
      const unreadCount = await Notification.countDocuments({ ...query, 'readBy.userId': { $ne: req.user._id } });
      return res.json({ unreadCount });
    }
    const count = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
    const page = Math.min(1000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));

    // Add location filter if provided
    if (lat && lng) {
      query['location.coordinates'] = {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(lng), parseFloat(lat)]
          },
          $maxDistance: 50000 // 50km default radius
        }
      };
    }

    // Add sync filter
    if (lastSync) {
      query.updatedAt = { $gt: new Date(lastSync) };
    }

    const [notifications, unreadCount, total] = await Promise.all([
      Notification.find(query).populate('createdBy', 'name role').sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * count).limit(count).lean(),
      dashboardAlerts ? 0 : Notification.countDocuments({ ...notificationAccess(req.user), 'readBy.userId': { $ne: req.user._id } }),
      query['location.coordinates'] ? null : Notification.countDocuments(query),
    ]);

    res.set('Cache-Control', 'private, no-store');
    res.json({
      ...(dashboardAlerts ? { canManageAlerts: !req.user.operationalRegion } : {}),
      notifications: notifications.map(({ readBy, targetAudience, ...notification }) => ({
        ...notification,
        ...(dashboardAlerts ? { audiences: targetAudience?.roles || [] } : {}),
        isRead: (readBy ?? []).some((read) => String(read.userId) === String(req.user._id)),
      })),
      syncTimestamp: new Date().toISOString(),
      unreadCount,
      total,
      hasMore: total === null ? notifications.length === count : page * count < total,
    });

  } catch (error) {
    console.error('Get notifications error:', error.name);
    res.status(500).json({ error: 'Server error fetching notifications' });
  }
};

// Create new notification (Government/Relief Staff only)
const createNotification = async (req, res) => {
  try {
    // Role audiences span the whole deployment. Regions cannot be inferred from a profile address.
    if (req.user.operationalRegion) return res.status(403).json({ error: 'Regional accounts cannot publish platform-wide notices.' });
    const { governmentAlert, retractedBy, retractedAt, readBy, deliveryStatus, ...body } = req.body || {};
    const notificationData = {
      ...body,
      createdBy: req.user._id
    };
    if (governmentAlert === true) {
      if (req.user.role !== 'Government') return res.status(403).json({ error: 'Only Government officers can publish disaster alerts.' });
      const { title, message, type, priority, expiresAt, targetAudience } = body;
      const audiences = targetAudience?.roles;
      if (typeof title !== 'string' || !title.trim() || title.length > 120 || typeof message !== 'string' || !message.trim()
        || message.length > 2000 || !['Emergency', 'Warning', 'Info'].includes(type) || !['Low', 'Medium', 'High', 'Critical'].includes(priority)
        || !Array.isArray(audiences) || !audiences.length || audiences.some((role) => !['Government', 'Public', 'Relief_Staff'].includes(role))) {
        return res.status(400).json({ error: 'Enter a title, message, alert type, priority and audience.' });
      }
      if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt) <= new Date()) {
        return res.status(400).json({ error: 'Choose a future expiry date.' });
      }
      if (req.user.localTest && audiences.some((role) => role !== 'Government')) {
        return res.status(403).json({ error: 'Local test accounts can publish alerts only to Government.' });
      }
      for (const key of Object.keys(notificationData)) delete notificationData[key];
      Object.assign(notificationData, {
        title: title.trim(), message: message.trim(), type, priority, expiresAt,
        targetAudience: { roles: [...new Set(audiences)] }, governmentAlert: true, createdBy: req.user._id,
        buzzer: { enabled: false, sound: false, vibration: false },
      });
    }

    const notification = new Notification(notificationData);
    await notification.save();

    await notifyRecipients(notification.targetAudience);
    if (notification.governmentAlert) await pushService.sendEventToRole('Government', 'government_alert_updated', {});

    res.status(201).json(notification);
  } catch (error) {
    console.error('Create notification error:', error.name);
    res.status(500).json({ error: 'Server error creating notification' });
  }
};

// Mark notification as read
const markAsRead = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Notification not found' });
    const filter = { _id: req.params.id, ...notificationAccess(req.user) };
    const result = await Notification.updateOne({ ...filter, 'readBy.userId': { $ne: req.user._id } }, {
      $push: { readBy: { userId: req.user._id, readAt: new Date() } },
      $inc: { 'deliveryStatus.read': 1 },
    });
    if (!result.matchedCount && !await Notification.exists(filter)) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    if (result.modifiedCount) await pushService.sendEventToUser(req.user._id, 'notifications_updated', {});

    res.json({ message: 'Notification marked as read' });
  } catch (error) {
    console.error('Mark as read error:', error.name);
    res.status(500).json({ error: 'Server error marking notification as read' });
  }
};

const retractGovernmentAlert = async (req, res, next) => {
  try {
    if (req.user.operationalRegion) return res.status(403).json({ error: 'Regional accounts cannot retract platform-wide notices.' });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Alert not found.' });
    const alert = await Notification.findOneAndUpdate({ _id: req.params.id, governmentAlert: true, isActive: true }, {
      $set: { isActive: false, retractedBy: req.user._id, retractedAt: new Date() },
    }, { returnDocument: 'after' });
    if (!alert) return res.status(409).json({ error: 'This alert is already inactive or unavailable.' });
    await notifyRecipients(alert.targetAudience);
    await pushService.sendEventToRole('Government', 'government_alert_updated', {});
    return res.json({ success: true, data: { id: alert.id } });
  } catch (error) { return next(error); }
};

// Get urgent alerts for offline caching
const getUrgentAlerts = async (req, res) => {
  try {
    const { lat, lng } = req.query;
    
    const query = { ...notificationAccess(req.user), priority: { $in: ['High', 'Critical'] } };

    // Add location filter if provided
    if (lat && lng) {
      query['location.coordinates'] = {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(lng), parseFloat(lat)]
          },
          $maxDistance: 100000 // 100km for urgent alerts
        }
      };
    }

    const alerts = await Notification.find(query)
      .select('title message type priority buzzer location createdAt')
      .sort({ priority: -1, createdAt: -1 })
      .limit(10);

    res.json({
      alerts,
      cacheTimestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Get urgent alerts error:', error.name);
    res.status(500).json({ error: 'Server error fetching urgent alerts' });
  }
};

module.exports = {
  getNotifications,
  createNotification,
  markAsRead,
  retractGovernmentAlert,
  getUrgentAlerts
};
