const { inside } = require('./operationalScope');
// Push notification service for real-time alerts
const userKey = (user) => String(user?._id ?? user);

class PushService {
  constructor() {
    this.connections = new Map();
  }

  registerConnection(userId, ws) {
    const key = userKey(userId);
    const sockets = this.connections.get(key) || new Set();
    if (sockets.has(ws)) return;
    sockets.add(ws);
    this.connections.set(key, sockets);

    ws.on('close', () => {
      sockets.delete(ws);
      if (sockets.size === 0) this.connections.delete(key);
    });
  }

  async sendToUser(userId, notification) {
    return this.sendEventToUser(userId, 'notification', notification);
  }

  async sendEventToUser(userId, type, data) {
    const sockets = this.connections.get(userKey(userId));
    if (!sockets) return false;

    const message = JSON.stringify({ type, data });
    let sent = false;
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        ws.send(message);
        sent = true;
      }
    }
    return sent;
  }

  async sendEventToRole(role, type, data, location) {
    const message = JSON.stringify({ type, data });
    let sent = 0;
    for (const sockets of this.connections.values()) {
      for (const ws of sockets) {
        if (ws.readyState === 1 && ws.authRole === role && (!location || inside(ws.region, location))) {
          ws.send(message);
          sent++;
        }
      }
    }
    return sent;
  }

  async broadcastUrgentAlert(notification) {
    const message = JSON.stringify({
      type: 'urgent_alert',
      data: notification
    });

    let sentCount = 0;
    
    for (const sockets of this.connections.values()) {
      for (const ws of sockets) {
        if (ws.readyState === 1) {
          ws.send(message);
          sentCount++;
        }
      }
    }

    return sentCount;
  }

  async sendBuzzerCommand(userId, buzzerConfig) {
    const sockets = this.connections.get(userKey(userId));
    let sent = false;
    if (sockets) {
      const message = JSON.stringify({
        type: 'buzzer',
        data: {
          vibration: buzzerConfig.vibration,
          sound: buzzerConfig.sound,
          duration: buzzerConfig.duration,
          pattern: buzzerConfig.pattern
        },
      });
      for (const ws of sockets) {
        if (ws.readyState === 1) {
          ws.send(message);
          sent = true;
        }
      }
    }
    return sent;
  }
}

module.exports = new PushService();
