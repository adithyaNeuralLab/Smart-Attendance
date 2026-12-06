const EventEmitter = require('events');

class RealtimeEventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(200);
    this.clients = new Map(); // clientId -> { res, userId, role, department }
  }

  registerClient(clientId, info) {
    this.clients.set(clientId, info);
  }

  unregisterClient(clientId) {
    this.clients.delete(clientId);
  }

  broadcast(eventName, payload, filterFn = null) {
    const dataStr = JSON.stringify({
      type: eventName,
      timestamp: new Date().toISOString(),
      payload
    });

    for (const [id, client] of this.clients.entries()) {
      if (filterFn && !filterFn(client)) continue;
      try {
        client.res.write(`event: ${eventName}\ndata: ${dataStr}\n\n`);
      } catch (err) {
        this.clients.delete(id);
      }
    }
  }
}

module.exports = new RealtimeEventBus();
