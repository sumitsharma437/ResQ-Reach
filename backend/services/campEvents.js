let websocketServer = null;

const setWebSocketServer = (server) => {
  websocketServer = server;
};

const publishCampUpdate = (campId, action) => {
  if (!websocketServer) return;
  const message = JSON.stringify({
    type: 'camp_updated',
    data: { campId, action, updatedAt: new Date().toISOString() },
  });
  for (const client of websocketServer.clients) {
    if (client.readyState === 1) client.send(message);
  }
};

module.exports = { setWebSocketServer, publishCampUpdate };
