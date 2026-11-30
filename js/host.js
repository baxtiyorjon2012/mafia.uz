/* Xona egasi (host) brauzerida ishlaydigan o'yin mantig'i. */
'use strict';

class HostGame {
  constructor(code, hostId) {
    this.code = code;
    this.hostId = hostId;
    this.players = [];
    this.phase = 'lobby';
    this.gameId = null;
    this.round = 0;
    this.winner = null;
    this.config = { detective: false, timer: 90 };
    this.log = [];
    this.timerHandle = null;
    this.timerEnds = null;
  }

  static uid() {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  randInt(n) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  }

  send(conn, payload) {
    if (conn && conn.open) {
      try { conn.send(payload); } catch {}
    }
  }

  fail(conn, message) {
    this.send(conn, { type: 'error', message });
  }

  addLog(text, kind = 'info') {
    this.log.push({ id: HostGame.uid(), text, kind, time: Date.now() });
    if (this.log.length > 60) this.log.shift();
  }

  addHostPlayer(name, id) {
    this.players.push({
      id, name, conn: null, connected: true, alive: true, role: null,
      avatar: this.randInt(3) + 1, nightVote: null, dayVote: null,
      checked: false, checkTarget: null, mission: null, missionDone: false,
      item: null, checksUsed: 0,
    });
    this.addLog(`${name} xonani yaratdi.`, 'system');
  }

  stateFor(viewerId) {
    const viewer = this.players.find((p) => p.id === viewerId);
    return {
      type: 'state',
      code: this.code,
      baseUrl: location.origin + location.pathname,
      gameId: this.gameId,
      phase: this.phase,
      round: this.round,
      hostId: this.hostId,
      winner: this.winner,
      config: this.config,
      timerEnds: this.timerEnds || null,
      you: viewer ? {
        id: viewer.id, name: viewer.name, role: viewer.role, avatar: viewer.avatar,
        alive: viewer.alive, nightVote: viewer.nightVote, dayVote: viewer.dayVote,
        checked: viewer.checked, checkTarget: viewer.checkTarget,
        mission: viewer.mission || null, missionDone: !!viewer.missionDone,
        item: viewer.item || null, checksUsed: viewer.checksUsed || 0,
      } : null,
      players: this.players.map((p) => {
        const showRole =
          p.id === viewerId || !p.alive || this.phase === 'result' ||
          (viewer && viewer.role === 'mafia' && p.role === 'mafia');
        let myAction = null;
        if (p.id === viewerId) {
          if (this.phase === 'night') {
            myAction = p.role === 'detective' ? p.checked : p.role === 'mafia' ? !!p.nightVote : null;
          } else if (this.phase === 'day') {
            myAction = !!p.dayVote;
          }
        }
        return {
          id: p.id, name: p.name, avatar: p.avatar, alive: p.alive, connected: p.connected,
          isHost: p.id === this.hostId, role: showRole ? p.role : null, myAction,
          mission: this.phase === 'result' ? p.mission : null,
          missionDone: this.phase === 'result' ? !!p.missionDone : null,
          item: p.item || null,
        };
      }),
      log: this.log.slice(-40),
    };
  }

  broadcast() {
    for (const p of this.players) this.send(p.conn, this.stateFor(p.id));
  }

  startTimer(seconds) {
    clearTimeout(this.timerHandle);
    this.timerEnds = Date.now() + seconds * 1000;
    this.timerHandle = setTimeout(() => {
      this.timerEnds = null;
      if (this.phase === 'night') this.resolveNight();
      else if (this.phase === 'day') this.resolveDay();
    }, seconds * 1000);
  }

  stopTimer() {
    clearTimeout(this.timerHandle);
    this.timerHandle = null;
    this.timerEnds = null;
  }

  checkWin() {
    const alive = this.players.filter((p) => p.alive);
    const mafia = alive.filter((p) => p.role === 'mafia').length;
    const others = alive.length - mafia;
    if (mafia === 0) return 'city';
    if (mafia >= others) return 'mafia';
    return null;
  }

  finish(winner) {
    if (this.phase === 'result') return;
    this.stopTimer();
    this.phase = 'result';
    this.winner = winner;
    for (const p of this.players) {
      if (winner === 'mafia' && p.role === 'mafia') p.missionDone = true;
      if (winner === 'city' && p.role !== 'mafia') p.missionDone = true;
    }
    this.addLog(winner === 'mafia' ? '🩸 Shahar mafiyaga taslim bo\'ldi.' : '🕯️ Shahar dushmanni yo\'q qildi.', 'blood');
    this.broadcast();
  }

  pickByVotes(votes) {
    const tally = new Map();
    for (const id of votes) tally.set(id, (tally.get(id) || 0) + 1);
    const max = Math.max(...tally.values());
    const top = [...tally.entries()].filter(([, n]) => n === max).map(([id]) => id);
    return top[this.randInt(top.length)];
  }

  roleLabel(role) {
    return { mafia: 'Mafiya', civilian: 'Tinch fuqaro', detective: 'Komissar' }[role] || '???';
  }

  missionText(role) {
    if (role === 'mafia') {
      return this.config.detective
        ? 'Komissarni kechasi o\'ldiring'
        : 'Shaharni mafiyaga bo\'ysundiring';
    }
    if (role === 'detective') return 'Bir mafiyani tekshirib fosh qiling';
    return 'Mafiyani kunduz shahardan chiqaring';
  }

  resolveNight() {
    if (this.phase !== 'night') return;
    this.stopTimer();
    const votes = this.players
      .filter((p) => p.alive && p.role === 'mafia' && p.nightVote)
      .flatMap((p) => (p.item === 'knife' ? [p.nightVote, p.nightVote] : [p.nightVote]));
    if (votes.length) {
      const victim = this.players.find((p) => p.id === this.pickByVotes(votes) && p.alive);
      if (victim) {
        victim.alive = false;
        this.addLog(`🌙 ${victim.name} o'lik holda topildi. Roli: ${this.roleLabel(victim.role)}.`, 'death');
        if (victim.role === 'detective') {
          for (const p of this.players) {
            if (p.role === 'mafia' && p.alive) p.missionDone = true;
          }
          this.addLog('🎯 Mafiya maxfiy missiyasi bajarildi: komissar yo\'q qilindi.', 'blood');
        }
      }
    } else {
      this.addLog('🌙 Kecha hech kim o\'ldirilmadi.', 'info');
    }
    const winner = this.checkWin();
    if (winner) return this.finish(winner);
    this.phase = 'day';
    for (const p of this.players) p.dayVote = null;
    this.addLog('☀️ Kunduz boshlandi. Kim gumonlanadi?', 'phase');
    this.startTimer(this.config.timer);
    this.broadcast();
  }

  resolveDay() {
    if (this.phase !== 'day') return;
    this.stopTimer();
    const votes = this.players.filter((p) => p.alive && p.dayVote).map((p) => p.dayVote);
    if (votes.length) {
      const target = this.players.find((p) => p.id === this.pickByVotes(votes) && p.alive);
      if (target) {
        target.alive = false;
        this.addLog(`⚖️ ${target.name} shahardan chiqarildi. Roli: ${this.roleLabel(target.role)}.`, 'vote');
        if (target.role === 'mafia') {
          for (const p of this.players) {
            if (p.role !== 'mafia' && p.alive) p.missionDone = true;
          }
          this.addLog('🎯 Shahar maxfiy missiyasi bajarildi: mafiya chiqarildi.', 'vote');
        }
      }
    } else {
      this.addLog('⚖️ Hech kim ovoz bermadi.', 'info');
    }
    const winner = this.checkWin();
    if (winner) return this.finish(winner);
    this.round += 1;
    this.phase = 'night';
    for (const p of this.players) {
      p.nightVote = null; p.checked = false; p.checkTarget = null; p.checksUsed = 0;
    }
    this.addLog(`🌙 ${this.round}-tur: shahar uxlamoqda.`, 'phase');
    this.startTimer(this.config.timer);
    this.broadcast();
  }

  nightReady() {
    const mafia = this.players.filter((p) => p.alive && p.role === 'mafia');
    if (!mafia.every((p) => p.nightVote)) return false;
    const detective = this.players.find((p) => p.alive && p.role === 'detective');
    if (detective && detective.checksUsed < (detective.item === 'lens' ? 2 : 1)) return false;
    return true;
  }

  dayReady() {
    return this.players.filter((p) => p.alive).every((p) => p.dayVote);
  }

  assignRoles() {
    const shuffled = [...this.players];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = this.randInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    for (const p of this.players) {
      p.role = 'civilian'; p.alive = true; p.avatar = this.randInt(3) + 1;
      p.nightVote = null; p.dayVote = null; p.checked = false; p.checkTarget = null;
    }
    const mafiaCount = shuffled.length >= 9 ? 3 : 2;
    for (let i = 0; i < mafiaCount; i++) shuffled[i].role = 'mafia';
    if (this.config.detective && shuffled[mafiaCount]) shuffled[mafiaCount].role = 'detective';
    for (const p of this.players) {
      p.mission = this.missionText(p.role);
      p.missionDone = false;
      p.checksUsed = 0;
    }
  }

  attach(conn, msg) {
    const existing = this.players.find((p) => p.id === msg.id);
    if (existing) {
      existing.conn = conn;
      existing.connected = true;
      existing.name = String(msg.name || existing.name).slice(0, 18);
      conn.meta = { playerId: existing.id };
      this.send(conn, { type: 'joined', id: existing.id, code: this.code });
      this.broadcast();
      return true;
    }
    if (this.phase !== 'lobby') {
      this.fail(conn, 'O\'yin allaqachon boshlangan.');
      return false;
    }
    if (this.players.length >= 10) {
      this.fail(conn, 'Xona to\'la (maksimum 10 kishi).');
      return false;
    }
    const baseName = String(msg.name || '').replace(/[<>]/g, '').trim().slice(0, 18) || 'Noma\'lum';
    let name = baseName;
    let suffix = 2;
    while (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      name = baseName.slice(0, 14) + ' (' + suffix + ')';
      suffix += 1;
    }
    const id = msg.id && !this.players.some((p) => p.id === msg.id) ? msg.id : HostGame.uid();
    const player = {
      id, name, conn, connected: true, alive: true, role: null,
      avatar: this.randInt(3) + 1, nightVote: null, dayVote: null,
      checked: false, checkTarget: null, mission: null, missionDone: false,
      item: null, checksUsed: 0,
    };
    player.item = msg.item || null;
    this.players.push(player);
    conn.meta = { playerId: id };
    this.addLog(`${name} xonaga qo'shildi.`, 'info');
    this.send(conn, { type: 'joined', id, code: this.code });
    this.broadcast();
    return true;
  }

  disconnect(playerId) {
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return;
    if (this.phase === 'lobby') {
      this.players = this.players.filter((p) => p.id !== playerId);
    } else {
      player.conn = null;
      player.connected = false;
    }
    this.broadcast();
  }

  handle(playerId, msg) {
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return;
    const conn = player.conn;

    switch (msg.type) {
      case 'equip': {
        player.item = typeof msg.item === 'string' ? msg.item.slice(0, 24) : null;
        this.broadcast();
        break;
      }
      case 'config': {
        if (this.phase !== 'lobby' || playerId !== this.hostId) return;
        if (typeof msg.detective === 'boolean') this.config.detective = msg.detective;
        if (Number.isFinite(msg.timer)) this.config.timer = Math.min(180, Math.max(30, Math.round(msg.timer)));
        this.broadcast();
        break;
      }
      case 'start': {
        if (this.phase !== 'lobby' || playerId !== this.hostId) return;
        if (this.players.length < 6) return this.fail(conn, 'Kamida 6 kishi kerak.');
        if (this.players.length > 10) return this.fail(conn, 'Maksimum 10 kishi.');
        this.gameId = HostGame.uid();
        this.assignRoles();
        this.phase = 'night';
        this.round = 1;
        this.winner = null;
        this.log = [];
        this.addLog('🩸 Rollar tarqatildi. Shahar uxlamoqda.', 'blood');
        this.startTimer(this.config.timer);
        this.broadcast();
        break;
      }
      case 'nightVote':
      case 'detectiveCheck': {
        if (this.phase !== 'night' || !player.alive) return;
        const target = this.players.find((p) => p.id === msg.targetId && p.alive && p.id !== playerId);
        if (msg.type === 'nightVote') {
          if (player.role !== 'mafia') return this.fail(conn, 'Faqat mafiya o\'ldirishi mumkin.');
          if (!target || target.role === 'mafia') return this.fail(conn, 'Noto\'g\'ri nishon.');
          player.nightVote = target.id;
        } else {
          if (player.role !== 'detective') return this.fail(conn, 'Faqat komissar tekshira oladi.');
          const limit = player.item === 'lens' ? 2 : 1;
          if (!target || player.checksUsed >= limit) return this.fail(conn, 'Noto\'g\'ri nishon.');
          player.checked = true;
          player.checksUsed += 1;
          player.checkTarget = target.id;
          let revealText = `${target.name} — ${this.roleLabel(target.role)}`;
          if (target.role === 'mafia') {
            player.missionDone = true;
            revealText += ' | 🎯 Missiya bajarildi';
          }
          this.send(conn, { type: 'reveal', title: 'Komissar tekshiruvi', text: revealText });
        }
        if (this.nightReady()) this.resolveNight();
        else this.broadcast();
        break;
      }
      case 'dayVote': {
        if (this.phase !== 'day' || !player.alive) return;
        const target = this.players.find((p) => p.id === msg.targetId && p.alive && p.id !== playerId);
        if (!target || player.dayVote) return this.fail(conn, 'Noto\'g\'ri ovoz.');
        player.dayVote = target.id;
        if (this.dayReady()) this.resolveDay();
        else this.broadcast();
        break;
      }
      case 'nextPhase': {
        if (playerId !== this.hostId) return;
        if (this.phase === 'night') this.resolveNight();
        else if (this.phase === 'day') this.resolveDay();
        break;
      }
      case 'restart': {
        if (this.phase !== 'result' || playerId !== this.hostId) return;
        this.stopTimer();
        this.phase = 'lobby';
        this.gameId = null;
        this.round = 0;
        this.winner = null;
        for (const p of this.players) {
          p.role = null; p.alive = true; p.avatar = this.randInt(3) + 1;
          p.nightVote = null; p.dayVote = null; p.checked = false; p.checkTarget = null;
          p.mission = null; p.missionDone = false; p.checksUsed = 0;
        }
        this.log = [{ id: HostGame.uid(), text: 'Yangi o\'yin boshlanishiga tayyorgarlik.', kind: 'system', time: Date.now() }];
        this.broadcast();
        break;
      }
      default:
        break;
    }
  }

  destroy() {
    this.stopTimer();
  }
}

window.HostGame = HostGame;
