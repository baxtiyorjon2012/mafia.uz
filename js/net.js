/* Xona aloqasi: MQTT relay orqali (GitHub Pages uchun ishonchli). */
'use strict';

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

class RelayConn {
  constructor(net, code, playerId) {
    this.net = net;
    this.code = code;
    this.open = true;
    this.closed = false;
    this.meta = { playerId };
    this.handlers = {};
  }

  on(event, fn) {
    (this.handlers[event] || (this.handlers[event] = [])).push(fn);
    return this;
  }

  emit(event, ...args) {
    (this.handlers[event] || []).forEach((fn) => fn(...args));
  }

  send(payload) {
    if (!this.open) return false;
    return this.net.publish(GameNet.topic(this.code, 'player/' + this.meta.playerId), payload);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.emit('close');
  }
}

class GameNet {
  constructor(handlers) {
    this.handlers = handlers || {};
    this.client = null;
    this.isHost = false;
    this.roomCode = null;
    this.playerId = null;
    this.conns = new Map();
    this.lastSeen = new Map();
    this.pingTimer = null;
    this.heartbeatTimer = null;
    this.sweepTimer = null;
    this.monitorTimer = null;
    this.joinTimer = null;
    this.lastPing = Date.now();
  }

  static clean(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  static hostId(code) {
    return 'mh-' + GameNet.clean(code).slice(0, 12);
  }

  static playerId(code, id) {
    return 'mp-' + GameNet.clean(code).slice(0, 6) + '-' + GameNet.clean(id).slice(0, 10);
  }

  static uid() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  static code() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
  }

  static topic(code, suffix) {
    return 'mafiya-uz/v1/' + GameNet.clean(code) + '/' + suffix;
  }

  tryBroker(url, clientId) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const client = mqtt.connect(url, {
        clientId,
        clean: true,
        reconnectPeriod: 2000,
        connectTimeout: 8000,
        keepalive: 25,
      });
      const timer = setTimeout(() => finish(new Error('vaqt tugadi')), 9500);
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          try { client.end(true); } catch {}
          reject(err);
        } else {
          resolve(client);
        }
      };
      client.once('connect', () => finish(null));
      client.once('error', (err) => finish(err));
    });
  }

  async connectClient(clientId) {
    if (typeof mqtt === 'undefined' || typeof mqtt.connect !== 'function') {
      throw new Error('Aloqa kutubxonasi yuklanmadi. Sahifani qayta yuklang.');
    }
    let lastError = null;
    for (const url of MQTT_BROKERS) {
      try {
        this.client = await this.tryBroker(url, clientId);
        return this.client;
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error('Aloqa serveriga ulanib bo\'lmadi: ' + (lastError && lastError.message ? lastError.message : 'xato'));
  }

  subscribe(topics) {
    return new Promise((resolve, reject) => {
      if (!this.client) return reject(new Error('Aloqa o\'rnatilmadi.'));
      this.client.subscribe(topics, { qos: 1 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  publish(topic, payload) {
    if (!this.client || !this.client.connected) return false;
    this.client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false });
    return true;
  }

  parse(raw) {
    try { return JSON.parse(raw.toString()); } catch { return null; }
  }

  markSeen(playerId, topic) {
    this.lastSeen.set(playerId, Date.now());
    if (topic) this.lastPing = Date.now();
  }

  async host(code) {
    this.roomCode = code;
    this.playerId = GameNet.hostId(code);
    await this.connectClient(this.playerId);
    this.isHost = true;

    const guestPrefix = GameNet.topic(code, 'guest/');
    const heartbeatPrefix = GameNet.topic(code, 'heartbeat/');
    const pingTopic = GameNet.topic(code, 'ping');

    await this.subscribe([guestPrefix + '+', heartbeatPrefix + '+']);

    this.client.on('message', (topic, raw) => {
      const msg = this.parse(raw);
      if (!msg) return;
      if (topic.startsWith(heartbeatPrefix)) {
        this.markSeen(topic.slice(heartbeatPrefix.length));
        return;
      }
      if (!topic.startsWith(guestPrefix)) return;
      const playerId = topic.slice(guestPrefix.length);
      this.markSeen(playerId);
      let conn = this.conns.get(playerId);
      if (!conn) {
        conn = new RelayConn(this, code, playerId);
        this.conns.set(playerId, conn);
        this.handlers.onGuest && this.handlers.onGuest(conn);
      }
      conn.emit('data', msg);
    });

    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.publish(pingTopic, { t: Date.now() }), 5000);
    clearInterval(this.sweepTimer);
    this.sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [playerId, conn] of [...this.conns.entries()]) {
        if (now - (this.lastSeen.get(playerId) || 0) > 18000) {
          this.conns.delete(playerId);
          this.lastSeen.delete(playerId);
          conn.close();
        }
      }
    }, 5000);
    this.publish(pingTopic, { t: Date.now() });
    return true;
  }

  async join(code, name, id, item) {
    this.roomCode = code;
    this.playerId = id;
    await this.connectClient(GameNet.playerId(code, id));
    this.isHost = false;

    const playerTopic = GameNet.topic(code, 'player/' + id);
    const pingTopic = GameNet.topic(code, 'ping');
    await this.subscribe([playerTopic, pingTopic]);
    this.lastPing = Date.now();

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(this.joinTimer);
        if (err) reject(err);
        else resolve(true);
      };

      this.joinTimer = setTimeout(() => {
        finish(new Error('Xona egasi topilmadi. U sahifani yopmaganligiga ishonch hosil qilib, havolani qayta oching.'));
      }, 12000);

      this.client.on('message', (topic, raw) => {
        if (topic === pingTopic) {
          this.lastPing = Date.now();
          return;
        }
        if (topic !== playerTopic) return;
        const msg = this.parse(raw);
        if (!msg) return;
        if (msg.type === 'error') {
          this.handlers.onError && this.handlers.onError(msg);
          finish(new Error(msg.message || 'Xonaga qo\'shilib bo\'lmadi.'));
          return;
        }
        this.handlers.onMessage && this.handlers.onMessage(msg);
        if (msg.type === 'joined' || msg.type === 'state') finish(null);
      });

      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        this.publish(GameNet.topic(code, 'heartbeat/' + id), { t: Date.now() });
      }, 5000);
      clearInterval(this.monitorTimer);
      this.monitorTimer = setInterval(() => {
        if (Date.now() - this.lastPing > 18000) {
          clearInterval(this.monitorTimer);
          this.handlers.onHostGone && this.handlers.onHostGone();
        }
      }, 5000);

      this.publish(GameNet.topic(code, 'guest/' + id), {
        type: 'join', code, name, id, item: item || null,
      });
    });
  }

  send(payload) {
    if (!this.roomCode || !this.playerId) return false;
    return this.publish(GameNet.topic(this.roomCode, 'guest/' + this.playerId), payload);
  }

  destroy() {
    clearInterval(this.pingTimer);
    clearInterval(this.heartbeatTimer);
    clearInterval(this.sweepTimer);
    clearInterval(this.monitorTimer);
    clearTimeout(this.joinTimer);
    this.pingTimer = this.heartbeatTimer = this.sweepTimer = this.monitorTimer = this.joinTimer = null;
    try { if (this.client) this.client.end(true); } catch {}
    this.client = null;
    this.conns.clear();
    this.lastSeen.clear();
    this.isHost = false;
  }
}

window.GameNet = GameNet;
