'use strict';

const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_URL = String(process.env.PUBLIC_URL || 'https://mafia.uz').replace(/\/+$/, '');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROLE_LABEL = {
  mafia: 'Mafiya',
  civilian: 'Tinch fuqaro',
  detective: 'Komissar',
};

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/peerjs/peerjs.min.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', 'peerjs', 'dist', 'peerjs.min.js'));
});
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map();

/* ---------- helpers ---------- */

function uid() {
  return crypto.randomBytes(6).toString('hex');
}

function randomAvatar() {
  return crypto.randomInt(1, 4);
}

function roomCode() {
  let code;
  do {
    let raw = '';
    const bytes = crypto.randomBytes(6);
    for (const b of bytes) raw += CODE_CHARS[b % CODE_CHARS.length];
    code = raw.slice(0, 6);
  } while (rooms.has(code));
  return code;
}

function cleanName(value) {
  const name = String(value || '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return name || "Noma'lum";
}

function roleLabel(role) {
  return ROLE_LABEL[role] || '???';
}

function send(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function fail(ws, message) {
  send(ws, { type: 'error', message });
}

function addLog(room, text, kind = 'info') {
  room.log.push({ id: uid(), text, kind, time: Date.now() });
  if (room.log.length > 60) room.log.shift();
}

function stateFor(room, viewerId) {
  const viewer = room.players.find((p) => p.id === viewerId);
  return {
    type: 'state',
    code: room.code,
    baseUrl: PUBLIC_URL,
    phase: room.phase,
    round: room.round,
    hostId: room.hostId,
    winner: room.winner,
    config: room.config,
    timerEnds: room.timerEnds || null,
    you: viewer
      ? {
          id: viewer.id,
          name: viewer.name,
          role: viewer.role,
          avatar: viewer.avatar,
          alive: viewer.alive,
          nightVote: viewer.nightVote,
          dayVote: viewer.dayVote,
          checked: viewer.checked,
          checkTarget: viewer.checkTarget,
        }
      : null,
    players: room.players.map((p) => {
      const showRole =
        p.id === viewerId ||
        !p.alive ||
        room.phase === 'result' ||
        (viewer && viewer.role === 'mafia' && p.role === 'mafia');
      let myAction = null;
      if (p.id === viewerId) {
        if (room.phase === 'night') {
          myAction = p.role === 'detective' ? p.checked : p.role === 'mafia' ? !!p.nightVote : null;
        } else if (room.phase === 'day') {
          myAction = !!p.dayVote;
        }
      }
      return {
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        alive: p.alive,
        connected: p.connected,
        isHost: p.id === room.hostId,
        role: showRole ? p.role : null,
        myAction,
      };
    }),
    log: room.log.slice(-40),
  };
}

function broadcast(room) {
  for (const p of room.players) {
    send(p.ws, stateFor(room, p.id));
  }
}

function startTimer(room, seconds) {
  clearTimeout(room.timerHandle);
  room.timerEnds = Date.now() + seconds * 1000;
  room.timerHandle = setTimeout(() => {
    room.timerEnds = null;
    if (room.phase === 'night') resolveNight(room);
    else if (room.phase === 'day') resolveDay(room);
  }, seconds * 1000);
}

function stopTimer(room) {
  clearTimeout(room.timerHandle);
  room.timerHandle = null;
  room.timerEnds = null;
}

function checkWin(room) {
  const alive = room.players.filter((p) => p.alive);
  const mafia = alive.filter((p) => p.role === 'mafia').length;
  const others = alive.length - mafia;
  if (mafia === 0) return 'city';
  if (mafia >= others) return 'mafia';
  return null;
}

function finish(room, winner) {
  if (room.phase === 'result') return;
  stopTimer(room);
  room.phase = 'result';
  room.winner = winner;
  addLog(
    room,
    winner === 'mafia' ? '🩸 Shahar mafiyaga taslim bo\'ldi.' : '🕯️ Shahar dushmanni yo\'q qildi.',
    'blood'
  );
  broadcast(room);
}

function pickByVotes(room, votes) {
  const tally = new Map();
  for (const targetId of votes) {
    tally.set(targetId, (tally.get(targetId) || 0) + 1);
  }
  const max = Math.max(...tally.values());
  const top = [...tally.entries()].filter(([, n]) => n === max).map(([id]) => id);
  return top[crypto.randomInt(top.length)];
}

function resolveNight(room) {
  if (room.phase !== 'night') return;
  stopTimer(room);

  const votes = room.players
    .filter((p) => p.alive && p.role === 'mafia' && p.nightVote)
    .map((p) => p.nightVote);

  if (votes.length) {
    const victim = room.players.find((p) => p.id === pickByVotes(room, votes) && p.alive);
    if (victim) {
      victim.alive = false;
      addLog(room, `🌙 ${victim.name} o'lik holda topildi. Roli: ${roleLabel(victim.role)}.`, 'death');
    }
  } else {
    addLog(room, '🌙 Kecha hech kim o\'ldirilmadi.', 'info');
  }

  const winner = checkWin(room);
  if (winner) return finish(room, winner);

  room.phase = 'day';
  for (const p of room.players) p.dayVote = null;
  addLog(room, '☀️ Kunduz boshlandi. Kim gumonlanadi?', 'phase');
  startTimer(room, room.config.timer);
  broadcast(room);
}

function resolveDay(room) {
  if (room.phase !== 'day') return;
  stopTimer(room);

  const votes = room.players.filter((p) => p.alive && p.dayVote).map((p) => p.dayVote);
  if (votes.length) {
    const target = room.players.find((p) => p.id === pickByVotes(room, votes) && p.alive);
    if (target) {
      target.alive = false;
      addLog(room, `⚖️ ${target.name} shahardan chiqarildi. Roli: ${roleLabel(target.role)}.`, 'vote');
    }
  } else {
    addLog(room, '⚖️ Hech kim ovoz bermadi.', 'info');
  }

  const winner = checkWin(room);
  if (winner) return finish(room, winner);

  room.round += 1;
  room.phase = 'night';
  for (const p of room.players) {
    p.nightVote = null;
    p.checked = false;
    p.checkTarget = null;
  }
  addLog(room, `🌙 ${room.round}-tur: shahar uxlamoqda.`, 'phase');
  startTimer(room, room.config.timer);
  broadcast(room);
}

function nightReady(room) {
  const mafia = room.players.filter((p) => p.alive && p.role === 'mafia');
  if (!mafia.every((p) => p.nightVote)) return false;
  const detective = room.players.find((p) => p.alive && p.role === 'detective');
  if (detective && !detective.checked) return false;
  return true;
}

function dayReady(room) {
  return room.players.filter((p) => p.alive).every((p) => p.dayVote);
}

function reassignHost(room) {
  const host = room.players.find((p) => p.id === room.hostId);
  if (host && host.connected) return;
  const next = room.players.find((p) => p.connected && p.alive) || room.players.find((p) => p.connected);
  if (next) room.hostId = next.id;
}

function assignRoles(room) {
  const players = [...room.players];
  for (let i = players.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [players[i], players[j]] = [players[j], players[i]];
  }
  for (const p of room.players) {
    p.role = 'civilian';
    p.alive = true;
    p.avatar = randomAvatar();
    p.nightVote = null;
    p.dayVote = null;
    p.checked = false;
    p.checkTarget = null;
  }
  const mafiaCount = players.length >= 9 ? 3 : 2;
  for (let i = 0; i < mafiaCount; i++) players[i].role = 'mafia';
  if (room.config.detective && players[mafiaCount]) {
    players[mafiaCount].role = 'detective';
  }
}

/* ---------- websocket ---------- */

wss.on('connection', (ws) => {
  ws.meta = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return fail(ws, 'Noto\'g\'ri so\'rov.');
    }

    try {
      handle(ws, msg);
    } catch (err) {
      console.error('handler error:', err);
      fail(ws, 'Server xatosi yuz berdi.');
    }
  });

  ws.on('close', () => {
    const meta = ws.meta;
    if (!meta || !meta.code) return;
    const room = rooms.get(meta.code);
    if (!room) return;
    const player = room.players.find((p) => p.id === meta.id);
    if (!player) return;

    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p.id !== meta.id);
    } else {
      player.ws = null;
      player.connected = false;
    }

    reassignHost(room);
    broadcast(room);

    if (!room.players.some((p) => p.connected)) {
      clearTimeout(room.emptyTimeout);
      room.emptyTimeout = setTimeout(() => rooms.delete(room.code), 60_000);
    }
  });
});

function handle(ws, msg) {
  if ((msg.type === 'create' || msg.type === 'join') && ws.meta && ws.meta.code) {
    return fail(ws, 'Siz allaqachon xonadasiz.');
  }
  switch (msg.type) {
    case 'create': {
      const name = cleanName(msg.name);
      const code = roomCode();
      const player = {
        id: uid(),
        name,
        ws,
        connected: true,
        alive: true,
        role: null,
        nightVote: null,
        dayVote: null,
        checked: false,
        checkTarget: null,
        avatar: randomAvatar(),
      };
      rooms.set(code, {
        code,
        hostId: player.id,
        phase: 'lobby',
        round: 0,
        winner: null,
        players: [player],
        config: { detective: false, timer: 90 },
        log: [{ id: uid(), text: `${name} xonani yaratdi.`, kind: 'system', time: Date.now() }],
        timerHandle: null,
        timerEnds: null,
        emptyTimeout: null,
      });
      ws.meta = { id: player.id, code };
      send(ws, { type: 'joined', id: player.id, code });
      broadcast(rooms.get(code));
      break;
    }

    case 'join': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return fail(ws, 'Bunday xona topilmadi.');
      if (room.phase !== 'lobby') return fail(ws, 'O\'yin allaqachon boshlangan.');
      if (room.players.length >= 10) return fail(ws, 'Xona to\'la (maksimum 10 kishi).');
      const name = cleanName(msg.name);
      if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        return fail(ws, 'Bunday ism band. Boshqa ism kiriting.');
      }
      clearTimeout(room.emptyTimeout);
      const player = {
        id: uid(),
        name,
        ws,
        connected: true,
        alive: true,
        role: null,
        nightVote: null,
        dayVote: null,
        checked: false,
        checkTarget: null,
        avatar: randomAvatar(),
      };
      room.players.push(player);
      ws.meta = { id: player.id, code };
      addLog(room, `${name} xonaga qo'shildi.`, 'info');
      send(ws, { type: 'joined', id: player.id, code });
      broadcast(room);
      break;
    }

    case 'rejoin': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      const player = room && room.players.find((p) => p.id === msg.id);
      if (!player) return fail(ws, 'Qayta ulanib bo\'lmadi. Xona yopilgan.');
      clearTimeout(room.emptyTimeout);
      player.ws = ws;
      player.connected = true;
      ws.meta = { id: player.id, code };
      reassignHost(room);
      send(ws, { type: 'joined', id: player.id, code });
      broadcast(room);
      break;
    }

    case 'config': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.phase !== 'lobby') return;
      if (room.hostId !== ws.meta.id) return fail(ws, 'Faqat xona egasi sozlamani o\'zgartira oladi.');
      if (typeof msg.detective === 'boolean') room.config.detective = msg.detective;
      if (Number.isFinite(msg.timer)) {
        room.config.timer = Math.min(180, Math.max(30, Math.round(msg.timer)));
      }
      broadcast(room);
      break;
    }

    case 'start': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.phase !== 'lobby') return;
      if (room.hostId !== ws.meta.id) return fail(ws, 'Faqat xona egasi o\'yinni boshlay oladi.');
      if (room.players.length < 6) return fail(ws, 'Kamida 6 kishi kerak.');
      if (room.players.length > 10) return fail(ws, 'Maksimum 10 kishi.');
      assignRoles(room);
      room.phase = 'night';
      room.round = 1;
      room.winner = null;
      room.log = [];
      addLog(room, '🩸 Rollar tarqatildi. Shahar uxlamoqda.', 'blood');
      startTimer(room, room.config.timer);
      broadcast(room);
      break;
    }

    case 'nightVote':
    case 'detectiveCheck': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.phase !== 'night') return;
      const player = room.players.find((p) => p.id === ws.meta.id);
      if (!player || !player.alive) return;
      const target = room.players.find((p) => p.id === msg.targetId && p.alive && p.id !== player.id);

      if (msg.type === 'nightVote') {
        if (player.role !== 'mafia') return fail(ws, 'Faqat mafiya o\'ldirishi mumkin.');
        if (!target || target.role === 'mafia') return fail(ws, 'Noto\'g\'ri nishon.');
        player.nightVote = target.id;
      } else {
        if (player.role !== 'detective') return fail(ws, 'Faqat komissar tekshira oladi.');
        if (!target || player.checked) return fail(ws, 'Noto\'g\'ri nishon.');
        player.checked = true;
        player.checkTarget = target.id;
        send(player.ws, {
          type: 'reveal',
          title: 'Komissar tekshiruvi',
          text: `${target.name} — ${roleLabel(target.role)}`,
        });
      }

      if (nightReady(room)) resolveNight(room);
      else broadcast(room);
      break;
    }

    case 'dayVote': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.phase !== 'day') return;
      const player = room.players.find((p) => p.id === ws.meta.id);
      const target = room.players.find((p) => p.id === msg.targetId && p.alive && p.id !== player.id);
      if (!player || !player.alive || !target) return fail(ws, 'Noto\'g\'ri ovoz.');
      if (player.dayVote) return fail(ws, 'Siz allaqachon ovoz bergansiz.');
      player.dayVote = target.id;
      if (dayReady(room)) resolveDay(room);
      else broadcast(room);
      break;
    }

    case 'nextPhase': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.hostId !== ws.meta.id) return;
      if (room.phase === 'night') resolveNight(room);
      else if (room.phase === 'day') resolveDay(room);
      break;
    }

    case 'restart': {
      const room = rooms.get(ws.meta && ws.meta.code);
      if (!room || room.phase !== 'result') return;
      if (room.hostId !== ws.meta.id) return fail(ws, 'Faqat xona egasi qayta boshlay oladi.');
      stopTimer(room);
      room.phase = 'lobby';
      room.round = 0;
      room.winner = null;
      for (const p of room.players) {
        p.role = null;
        p.alive = true;
        p.avatar = randomAvatar();
        p.nightVote = null;
        p.dayVote = null;
        p.checked = false;
        p.checkTarget = null;
      }
      room.log = [{ id: uid(), text: 'Yangi o\'yin boshlanishiga tayyorgarlik.', kind: 'system', time: Date.now() }];
      broadcast(room);
      break;
    }

    default:
      break;
  }
}

server.listen(PORT, () => {
  console.log(`Mafiya serveri ishga tushdi: http://localhost:${PORT}`);
});
