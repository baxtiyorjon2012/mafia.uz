/* PeerJS orqali xona ichida to'g'ridan-to'g'ri ovozli aloqa. */
'use strict';

class VoiceChat {
  constructor(roomCode, playerId, getPeerIds, onStatus) {
    this.roomCode = roomCode;
    this.playerId = playerId;
    this.id = VoiceChat.voiceId(roomCode, playerId);
    this.getPeerIds = getPeerIds;
    this.onStatus = onStatus || (() => {});
    this.peer = null;
    this.stream = null;
    this.ready = false;
    this.micOn = false;
    this.deaf = false;
    this.volume = 1;
    this.calls = new Map(); // peerId -> MediaConnection
    this.audios = new Map(); // peerId -> HTMLAudioElement
    this.meters = new Map(); // peerId -> { analyser, raf, chip }
    this.localMeter = null;
    this.syncTimer = null;
    this.audioCtx = null;
  }

  static voiceId(roomCode, playerId) {
    return 'maf-' + String(roomCode).toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + playerId;
  }

  status(text, kind = '') {
    this.onStatus(text, kind);
  }

  async start() {
    if (!window.isSecureContext) {
      this.status('Mikrofon uchun HTTPS yoki localhost kerak.', 'error');
      return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.status('Brauzer mikrofonni qo\'llab qolmaydi.', 'error');
      return false;
    }
    if (typeof Peer === 'undefined') {
      this.status('Ovoz kutubxonasi yuklanmadi.', 'error');
      return false;
    }

    if (!this.stream) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        this.stream.getAudioTracks().forEach((t) => (t.enabled = false));
        this.micOn = false;
      } catch (err) {
        const name = err && err.name ? err.name : 'xato';
        if (name === 'NotAllowedError') {
          this.status('Mikrofon ruxsati rad etildi. 🎤 tugmasini bosing.', 'error');
        } else if (name === 'NotFoundError') {
          this.status('Mikrofon topilmadi.', 'error');
        } else {
          this.status('Mikrofon xatosi: ' + name, 'error');
        }
        return false;
      }
    }

    if (!this.peer) {
      this.status('Ovoz serveriga ulanish...');
      this.peer = new Peer(this.id, { debug: 0 });

      this.peer.on('open', () => {
        this.ready = true;
        this.status('Ovoz tayyor — 🎤 tugmasini bosing');
        this.sync();
        clearInterval(this.syncTimer);
        this.syncTimer = setInterval(() => this.sync(), 4000);
      });

      this.peer.on('call', (call) => {
        if (!this.stream) return call.close();
        const peerId = call.peer;
        if (this.calls.has(peerId)) {
          call.close();
          return;
        }
        call.answer(this.stream);
        this.calls.set(peerId, call);
        this.bindCall(peerId, call);
      });

      this.peer.on('error', (err) => {
        this.status('Ovoz xatosi: ' + (err && err.type ? err.type : 'noma\'lum'), 'error');
      });
    }

    this.startLocalMeter();
    if (this.ready) this.sync();
    return true;
  }

  resumeAudio() {
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    for (const audio of this.audios.values()) {
      audio.muted = this.deaf;
      audio.play().catch(() => {});
    }
  }

  bindCall(peerId, call) {
    call.on('stream', (remoteStream) => {
      this.attachRemote(peerId, remoteStream);
    });
    call.on('close', () => this.cleanupPeer(peerId));
    call.on('error', () => this.cleanupPeer(peerId));
  }

  attachRemote(peerId, stream) {
    let audio = this.audios.get(peerId);
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.playsInline = true;
      document.body.appendChild(audio);
      this.audios.set(peerId, audio);
    }
    audio.srcObject = stream;
    audio.volume = this.volume;
    audio.muted = this.deaf;
    audio.play().catch(() => {});
    this.startRemoteMeter(peerId, stream);
  }

  ensureAudioContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
    return this.audioCtx;
  }

  levelFromStream(stream) {
    const ctx = this.ensureAudioContext();
    if (!ctx) return null;
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      return { analyser, data: new Uint8Array(analyser.frequencyBinCount), source };
    } catch {
      return null;
    }
  }

  readLevel(meter) {
    if (!meter) return 0;
    meter.analyser.getByteTimeDomainData(meter.data);
    let sum = 0;
    for (const v of meter.data) {
      const x = (v - 128) / 128;
      sum += x * x;
    }
    return Math.sqrt(sum / meter.data.length);
  }

  startLocalMeter() {
    if (!this.stream || this.localMeter) return;
    const meter = this.levelFromStream(this.stream);
    if (!meter) return;
    this.localMeter = meter;
    const loop = () => {
      const level = this.micOn ? this.readLevel(meter) : 0;
      const onSpeak = (this.onSpeaking || (() => {}));
      onSpeak(level, level > 0.035);
      meter.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  startRemoteMeter(peerId, stream) {
    this.stopRemoteMeter(peerId);
    const meter = this.levelFromStream(stream);
    if (!meter) return;
    meter.peerId = peerId;
    this.meters.set(peerId, meter);
    let quietFrames = 0;
    const loop = () => {
      const level = this.readLevel(meter);
      const chip = document.querySelector('[data-peer="' + CSS.escape(peerId) + '"]');
      if (level > 0.03) {
        quietFrames = 0;
        if (chip) chip.classList.add('speaking');
      } else if (++quietFrames > 12) {
        if (chip) chip.classList.remove('speaking');
      }
      meter.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  stopRemoteMeter(peerId) {
    const meter = this.meters.get(peerId);
    if (!meter) return;
    cancelAnimationFrame(meter.raf);
    try { meter.source.disconnect(); } catch {}
    this.meters.delete(peerId);
  }

  sync() {
    if (!this.ready || !this.peer || !this.peer.open) return;
    const ids = (this.getPeerIds() || []).filter((id) => id && id !== this.id);

    for (const peerId of [...this.calls.keys()]) {
      if (!ids.includes(peerId)) this.cleanupPeer(peerId);
    }

    for (const peerId of ids) {
      if (this.calls.has(peerId)) continue;
      // Faqat past ID li tomon qo'ng'iroq qiladi — ikki tomonlama duplicate oldini oladi.
      if (this.id < peerId) {
        const call = this.peer.call(peerId, this.stream);
        this.calls.set(peerId, call);
        this.bindCall(peerId, call);
      }
    }
  }

  cleanupPeer(peerId) {
    const call = this.calls.get(peerId);
    if (call) {
      try { call.close(); } catch {}
      this.calls.delete(peerId);
    }
    const audio = this.audios.get(peerId);
    if (audio) {
      try { audio.pause(); audio.srcObject = null; } catch {}
      audio.remove();
      this.audios.delete(peerId);
    }
    this.stopRemoteMeter(peerId);
  }

  toggleMic() {
    if (!this.stream) return false;
    this.micOn = !this.micOn;
    this.stream.getAudioTracks().forEach((t) => (t.enabled = this.micOn));
    this.status(this.micOn ? 'Mikrofon yoqildi' : 'Mikrofon o\'chirildi');
    return this.micOn;
  }

  toggleDeaf() {
    this.deaf = !this.deaf;
    for (const audio of this.audios.values()) audio.muted = this.deaf;
    this.status(this.deaf ? 'Boshqa ovozlar o\'chirildi' : 'Boshqa ovozlar yoqildi');
    return this.deaf;
  }

  setVolume(value) {
    this.volume = Number(value);
    for (const audio of this.audios.values()) audio.volume = this.volume;
  }

  connectedIds() {
    return new Set(this.calls.keys());
  }

  destroy() {
    clearInterval(this.syncTimer);
    for (const peerId of [...this.calls.keys()]) this.cleanupPeer(peerId);
    if (this.localMeter) cancelAnimationFrame(this.localMeter.raf);
    for (const peerId of [...this.meters.keys()]) this.stopRemoteMeter(peerId);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.peer) this.peer.destroy();
    this.peer = null;
    this.stream = null;
    this.ready = false;
  }
}

window.VoiceChat = VoiceChat;
