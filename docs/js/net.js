/* PeerJS orqali xona aloqasi: host va o'yinchilar o'rtasidagi ma'lumotlar. */
'use strict';

class GameNet {
  constructor(handlers) {
    this.handlers = handlers;
    this.peer = null;
    this.conn = null;
    this.isHost = false;
    this.roomCode = null;
  }

  static hostId(code) {
    return 'mafia-' + String(code).toLowerCase() + '-host';
  }

  static playerId(code, id) {
    return 'mafia-' + String(code).toLowerCase() + '-' + id;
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

  openPeer(id, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      if (typeof Peer === 'undefined') return reject(new Error('PeerJS yuklanmadi'));
      const peer = new Peer(id, { debug: 0 });
      let done = false;
      const timer = setTimeout(() => {
        if (!done) { done = true; try { peer.destroy(); } catch {} reject(new Error('Ovoz serveriga ulanib bo\'lmadi')); }
      }, timeoutMs);
      peer.on('open', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.peer = peer;
        resolve(peer);
      });
      peer.on('error', (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { peer.destroy(); } catch {}
        reject(new Error(err && err.type === 'unavailable-id' ? 'Bunday xona allaqachon bor.' : 'Ulanish xatosi: ' + (err && err.type ? err.type : 'noma\'lum')));
      });
    });
  }

  async host(code) {
    this.roomCode = code;
    await this.openPeer(GameNet.hostId(code));
    this.isHost = true;
    this.peer.on('connection', (conn) => this.handlers.onGuest(conn));
    return true;
  }

  async join(code, name, id, item) {
    this.roomCode = code;
    await this.openPeer(GameNet.playerId(code, id));
    this.isHost = false;
    this.conn = this.peer.connect(GameNet.hostId(code), { reliable: true });

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error('Xona egasi topilmadi. U sahifani yopmaganligiga ishonch hosil qilib, havolani qayta oching.')); }
      }, 15000);

      this.conn.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.conn.send({ type: 'join', code, name, id, item: item || null });
        resolve(true);
      });
      this.conn.on('data', (data) => {
        if (data && data.type === 'error') this.handlers.onError(data);
        else this.handlers.onMessage(data);
      });
      this.conn.on('close', () => this.handlers.onHostGone());
      this.conn.on('error', () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Xonaga ulanib bo\'lmadi.')); }
        else this.handlers.onHostGone();
      });
    });
  }

  send(payload) {
    if (this.conn && this.conn.open) {
      this.conn.send(payload);
      return true;
    }
    return false;
  }

  destroy() {
    try { if (this.conn) this.conn.close(); } catch {}
    try { if (this.peer) this.peer.destroy(); } catch {}
    this.conn = null;
    this.peer = null;
  }
}

window.GameNet = GameNet;
