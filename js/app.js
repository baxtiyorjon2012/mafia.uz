/* Mafiya o'yinining mijoz tomoni: UI, MQTT aloqasi va ovoz paneli. */
'use strict';

(function () {
  const $ = (id) => document.getElementById(id);
  const ROLE_INFO = {
    mafia: { title: 'MAFIYA', you: 'Siz mafiyasiz', desc: 'Kechasi tinchlarni o\'ldiring. Kunduz o\'zingizni yashiring.', cls: 'mafia' },
    civilian: { title: 'TINCH FUQARO', you: 'Siz tinch aholisiz', desc: 'Kechasi uxlang. Kunduz gumonlanuvchiga ovoz bering.', cls: 'civilian' },
    detective: { title: 'KOMISSAR', you: 'Siz komissarsiz', desc: 'Har kecha bir kishining yashirin rolini tekshiring.', cls: 'detective' },
  };
  const PHASE_INFO = {
    night: { icon: '🌙', label: 'KECHA', text: 'Shahar uxlamoqda. Pichqar soya ichida yuribdi...' },
    day: { icon: '☀️', label: 'KUNDUZ', text: 'Qon izlari qoldi. Kimni gumon qilasiz?' },
    result: { icon: '🩸', label: 'NATIJA', text: 'O\'yin tugadi.' },
  };
  const ROLE_FILE = { mafia: 'mafia', civilian: 'farmer', detective: 'detective' };

  function basePath() {
    return location.pathname.replace(/[^/]*$/, '');
  }

  function roleImage(role, avatar) {
    const n = avatar || 1;
    return basePath() + 'images/' + (ROLE_FILE[role] || 'unknown') + '-' + n + '.svg';
  }

  function imageFor(p) {
    if (!p.alive) return basePath() + 'images/dead.svg';
    return roleImage(p.role, p.avatar);
  }

  const SHOP_ITEMS = [
    { id: 'tophat', name: 'Qonli shlyapa', icon: '🎩', price: 100, desc: 'Qiyofangizga shlyapa qo\'yadi' },
    { id: 'farmerhat', name: 'Fermer shlyapasi', icon: '👒', price: 80, desc: 'Oddiy aholi ko\'rinishi' },
    { id: 'lens', name: 'Detektiv linzasi', icon: '🔍', price: 150, desc: 'Komissar kechasi 2 marta tekshiradi' },
    { id: 'knife', name: 'Pichoq qin', icon: '🔪', price: 130, desc: 'Mafiya ovozi 2 barobar hisoblanadi' },
  ];

  function wallet() {
    return Number(localStorage.getItem('mafia-coins') || 0);
  }

  function ownedItems() {
    try { return JSON.parse(localStorage.getItem('mafia-items') || '[]'); } catch { return []; }
  }

  function equippedItem() {
    return localStorage.getItem('mafia-equipped') || null;
  }

  function itemIcon(id) {
    const it = SHOP_ITEMS.find((x) => x.id === id);
    return it ? it.icon : '';
  }

  function itemBadge(item) {
    return item ? '<span class="item-badge">' + itemIcon(item) + '</span>' : '';
  }

  function renderWallet() {
    ['wallet-home', 'wallet-lobby', 'wallet-game', 'wallet-shop'].forEach((id) => {
      const el = $(id);
      if (el) el.textContent = wallet();
    });
  }

  function renderShop() {
    const box = $('shop-items');
    if (!box) return;
    const owned = ownedItems();
    const eq = equippedItem();
    box.innerHTML = SHOP_ITEMS.map((it) => {
      const have = owned.includes(it.id);
      return '<div class="shop-item' + (eq === it.id ? ' equipped' : '') + '">' +
        '<div class="shop-icon">' + it.icon + '</div>' +
        '<b>' + it.name + '</b><small>' + it.desc + '</small>' +
        '<button data-buy="' + it.id + '"' + (have || wallet() < it.price ? ' disabled' : '') + '>' + it.price + ' 🩸 OLISH</button>' +
        '<button data-equip="' + it.id + '"' + (!have ? ' disabled' : '') + '>' + (eq === it.id ? 'TAQILDI' : 'TAQISH') + '</button>' +
        '</div>';
    }).join('');
  }

  function rewardInfo() {
    if (!state || state.phase !== 'result') return 0;
    const gid = state.gameId || (state.code + '-' + state.round);
    const key = 'mafia-reward-' + gid;
    const stored = localStorage.getItem(key);
    if (stored !== null) return Number(stored) || 0;
    const you = state.you || {};
    const teamWin = you.role === 'mafia' ? state.winner === 'mafia' : state.winner === 'city';
    const earned = (teamWin ? 100 : 0) + (you.missionDone ? 50 : 0) + (you.alive ? 20 : 0);
    localStorage.setItem(key, String(earned));
    localStorage.setItem('mafia-coins', String(wallet() + earned));
    renderWallet();
    renderShop();
    return earned;
  }

  let net = null;
  let hostGame = null;
  let state = null;
  let myId = null;
  let roomCode = null;
  let voice = null;
  let toastTimer = null;
  let lastVoicePeerKey = '';

  function toast(message) {
    const t = $('toast');
    t.textContent = message;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  function syncHost() {
    if (!hostGame || !myId) return;
    state = hostGame.stateFor(myId);
    renderAll();
  }

  function send(payload) {
    if (net && net.isHost) {
      if (!hostGame) return false;
      hostGame.handle(myId, payload);
      syncHost();
      if (payload.type === 'detectiveCheck' && state.you && state.you.checkTarget) {
        const target = hostGame.players.find((p) => p.id === state.you.checkTarget);
        $('reveal-title').textContent = 'Komissar tekshiruvi';
        $('reveal-text').textContent = target
          ? target.name + ' — ' + roleName(target.role) + (target.role === 'mafia' ? ' | 🎯 Missiya bajarildi' : '')
          : '';
        $('reveal').classList.remove('hidden');
      }
      return true;
    }
    if (net && net.send(payload)) return true;
    toast('Xona egasi bilan aloqa yo\'q.');
    return false;
  }

  function handleMessage(msg) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'joined': {
        myId = msg.id;
        roomCode = msg.code;
        initVoice();
        break;
      }
      case 'state':
        state = msg;
        renderAll();
        break;
      case 'reveal':
        $('reveal-title').textContent = msg.title || 'NATIJA';
        $('reveal-text').textContent = msg.text || '';
        $('reveal').classList.remove('hidden');
        break;
      case 'error':
        toast(msg.message);
        $('home-error').textContent = msg.message;
        $('lobby-msg').textContent = msg.message;
        break;
      default:
        break;
    }
  }

  function onGuest(conn) {
    if (!hostGame) {
      try { conn.close(); } catch {}
      return;
    }
    conn.on('data', (msg) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'join') {
        if (hostGame.attach(conn, msg)) {
          conn.on('close', () => { hostGame.disconnect(msg.id); syncHost(); });
          syncHost();
        }
      } else {
        const pid = conn.meta && conn.meta.playerId;
        hostGame.handle(pid, msg);
        syncHost();
      }
    });
    conn.on('close', () => {
      const p = hostGame.players.find((x) => x.conn === conn);
      if (p) { hostGame.disconnect(p.id); syncHost(); }
    });
    conn.on('error', () => {});
  }

  /* ---------- OVOZ ---------- */

  function initVoice() {
    if (!myId || !roomCode) return;
    if (voice && voice.playerId === myId && voice.roomCode === roomCode) return;
    if (voice) voice.destroy();

    voice = new VoiceChat(
      roomCode,
      myId,
      () => (state ? state.players.filter((p) => p.connected && p.id !== myId).map((p) => p.id) : []),
      (text, kind) => {
        $('voice-label').textContent = text;
        $('voice-dot').className = 'dot' + (kind === 'error' ? '' : ' on');
      }
    );
    voice.onSpeaking = (level, speaking) => {
      $('voice-level').style.width = Math.min(100, Math.round(level * 240)) + '%';
      const dot = $('voice-dot');
      if (speaking) dot.classList.add('speaking');
      else dot.classList.remove('speaking');
    };
    $('voice-dock').classList.remove('hidden');
    voice.start().then(() => {
      if (state) voice.sync();
    });
  }

  function updateVoiceDock() {
    if (!voice) return;
    const micOn = voice.micOn;
    $('btn-mic').classList.toggle('off', !micOn);
    $('btn-mic').querySelector('span').textContent = micOn ? 'Mikrofon yoqildi' : 'Mikrofon';
    $('btn-deafen').classList.toggle('off', voice.deaf);
    $('btn-deafen').querySelector('span').textContent = voice.deaf ? 'Ovoz o\'chiq' : 'Ovoz';

    const peerIds = state
      ? state.players.filter((p) => p.connected && p.id !== myId).map((p) => ({ id: p.id, name: p.name }))
      : [];
    const key = peerIds.map((p) => p.id).join(',');
    if (key !== lastVoicePeerKey) {
      lastVoicePeerKey = key;
      $('voice-peers').innerHTML = peerIds
        .map(
          (p) =>
            '<span class="peer-chip" data-peer="' + VoiceChat.voiceId(roomCode, p.id) + '">' +
            escapeHtml(p.name) + '</span>'
        )
        .join('');
    }

    const connected = voice.connectedIds();
    document.querySelectorAll('#voice-peers .peer-chip').forEach((chip) => {
      chip.classList.toggle('connected', connected.has(chip.dataset.peer));
    });
  }

  /* ---------- EKRANLAR ---------- */

  function showScreen(name) {
    ['home', 'lobby', 'game'].forEach((s) => {
      $('screen-' + s).classList.toggle('active', s === name);
    });
    document.body.dataset.phase = name === 'home' ? 'home' : state ? state.phase : name;
  }

  function renderAll() {
    if (!state) return;
    $('home-error').textContent = '';
    if (state.phase === 'lobby') {
      showScreen('lobby');
      renderLobby();
      $('result-overlay').classList.add('hidden');
    } else {
      showScreen('game');
      renderGame();
    }
    updateVoiceDock();
    renderWallet();
    renderShop();
  }

  function renderLobby() {
    $('lobby-code').textContent = state.code;
    $('lobby-count').textContent = state.players.length + '/10';
    const base = String(state.baseUrl || location.origin + basePath()).replace(/\/$/, '');
    const invite = base + '/?room=' + state.code;
    $('invite-link').textContent = invite;
    $('invite-link').href = invite;
    $('game-code').textContent = state.code;

    $('lobby-players').innerHTML = state.players
      .map(
        (p) =>
          '<div class="player-tile' + (p.isHost ? ' host' : '') + (p.connected ? '' : ' offline') + '">' +
          (p.isHost ? '<span class="crown">👑</span>' : '') +
          '<span class="avatar"><img class="avatar-img" src="' + roleImage(null, p.avatar) + '" alt="">' + itemBadge(p.item) + '</span>' +
          '<span class="name">' + escapeHtml(p.name) + '</span><br>' +
          '<span class="tag">' + (p.connected ? 'TAYYOR' : 'UZILDI') + '</span></div>'
      )
      .join('');

    const isHost = state.hostId === myId;
    $('cfg-detective').checked = !!state.config.detective;
    $('cfg-timer').value = state.config.timer;
    $('cfg-detective').disabled = !isHost;
    $('cfg-timer').disabled = !isHost;
    $('btn-start').disabled = !isHost || state.players.length < 6;
    $('btn-copy').disabled = false;
    $('lobby-msg').textContent = isHost
      ? state.players.length < 6
        ? 'Yana ' + (6 - state.players.length) + ' kishi qo\'shilishi kerak.'
        : 'O\'yinni boshlashga tayyor.'
      : 'Xona egasi o\'yinni boshlaydi. Do\'stlaringizni taklif qiling.';
  }

  function renderGame() {
    const phase = PHASE_INFO[state.phase] || PHASE_INFO.night;
    $('phase-icon').textContent = phase.icon;
    $('phase-label').textContent = phase.label;
    $('round-num').textContent = state.round;
    $('phase-info').textContent = phase.text;
    $('game-code').textContent = state.code;

    $('btn-skip').classList.toggle('hidden', state.hostId !== myId || state.phase === 'result');

    const me = state.players.find((p) => p.id === myId);
    $('role-card').outerHTML = roleCardHtml(me ? me.role : null, me ? me.avatar : 1, state.you);

    $('game-players').innerHTML = state.players
      .map((p) => {
        const roleCls = p.role ? ' role-' + p.role : '';
        const roleTxt = p.role ? roleName(p.role) : '???';
        return (
          '<div class="player-row' + (p.id === myId ? ' me' : '') + (p.alive ? '' : ' dead') + '">' +
          '<span class="avatar"><img class="avatar-img" src="' + imageFor(p) + '" alt="">' + itemBadge(p.item) + '</span>' +
          '<span class="info"><span class="name">' + escapeHtml(p.name) + (p.isHost ? ' 👑' : '') + '</span>' +
          '<span class="role' + roleCls + '">' + roleTxt + '</span></span>' +
          '<span class="status">' + (p.alive ? (p.connected ? '🩸' : '⚠️') : '⚰️') + '</span></div>'
        );
      })
      .join('');

    renderAction(me);
    renderLog();
    renderResult();
  }

  function roleCardHtml(role, avatar, you) {
    const info = ROLE_INFO[role] || { title: '???', you: '', desc: 'Rol hali tayinlanmadi.', cls: '' };
    const mission = you && you.mission
      ? '<div class="mission' + (you.missionDone ? ' done' : '') + '">' +
        '<b>MAXFIY MISSIYA:</b> ' + escapeHtml(you.mission) +
        '<span>' + (you.missionDone ? '✅ BAJARILDI' : '⏳ JARAYONDA') + '</span></div>'
      : '';
    return (
      '<div id="role-card" class="role-card ' + info.cls + '">' +
      '<img class="role-img" src="' + roleImage(role, avatar) + '" alt="">' +
      '<h2>' + info.title + '</h2>' +
      (info.you ? '<div class="you-are">' + info.you + '</div>' : '') +
      '<p>' + info.desc + '</p>' + mission +
      (you && you.item ? '<div class="equipped-line">' + itemIcon(you.item) + ' ' +
        escapeHtml((SHOP_ITEMS.find((x) => x.id === you.item) || {}).name || '') + '</div>' : '') +
      '</div>'
    );
  }

  function roleName(role) {
    return { mafia: 'MAFIYA', civilian: 'TINCH FUQARO', detective: 'KOMISSAR' }[role] || '???';
  }

  function renderAction(me) {
    const panel = $('action-panel');
    const you = state.you || {};
    const role = you.role || (me && me.role);
    const alive = typeof you.alive === 'boolean' ? you.alive : !!(me && me.alive);

    if (!alive) {
      panel.innerHTML = '<div class="death-note">☠ SIZ O\'LDIRILDINGIZ</div>' +
        '<div class="waiting-box">Endi kuzatuvchisiz. Ovoz berish huquqi yo\'q. O\'yin yakunlanishini kuting.</div>';
      return;
    }

    if (state.phase === 'night') {
      if (role === 'mafia' && !you.nightVote) {
        const targets = state.players.filter((p) => p.alive && p.role !== 'mafia');
        panel.innerHTML = votePanel('NISHONNI TANLANG — KIM O\'LDIRILSIN?', targets, 'nightVote');
      } else if (role === 'detective' && you.checksUsed < (you.item === 'lens' ? 2 : 1)) {
        const targets = state.players.filter((p) => p.alive && p.id !== myId);
        panel.innerHTML = votePanel('KIMNING ROLINI TEKSHIRASIZ?', targets, 'detectiveCheck');
      } else if (role === 'civilian') {
        panel.innerHTML = '<div class="waiting-box">Siz tinch fuqarosiz. Kechasi ko\'zlaringizni yumingiz — qotil soyada yuribdi...</div>';
      } else {
        panel.innerHTML = '<div class="waiting-box">Siz o\'z tanlovingizni berdingiz. Boshqa o\'yinchilar tugashini kuting...</div>';
      }
    } else if (state.phase === 'day') {
      if (!you.dayVote) {
        const targets = state.players.filter((p) => p.alive && p.id !== myId);
        panel.innerHTML = votePanel('KIM SHAHARDAN CHIQARILSIN?', targets, 'dayVote');
      } else {
        panel.innerHTML = '<div class="waiting-box">Ovozingiz berildi. Hamma ovoz bergach natija e\'lon qilinadi...</div>';
      }
    } else {
      panel.innerHTML = '<div class="waiting-box">O\'yin yakunlandi.</div>';
    }
  }

  function votePanel(title, targets, type) {
    if (!targets.length) return '<div class="waiting-box">Tanlash uchun o\'yinchi qolmadi.</div>';
    return '<div class="vote-title">' + title + '</div><div class="vote-grid">' +
      targets
        .map(
          (p) =>
            '<button class="vote-btn' + (p.role === 'mafia' ? ' target-mafia' : '') +
            '" data-type="' + type + '" data-id="' + p.id + '">' +
            '<span class="v-avatar"><img class="v-avatar-img" src="' + roleImage(p.role, p.avatar) + '" alt="">' + itemBadge(p.item) + '</span>' +
            escapeHtml(p.name) + '</button>'
        )
        .join('') +
      '</div>';
  }

  function renderLog() {
    $('log-list').innerHTML = state.log
      .slice()
      .reverse()
      .map((e) => '<div class="log-item ' + e.kind + '">' + escapeHtml(e.text) + '</div>')
      .join('');
  }

  function renderResult() {
    if (state.phase !== 'result') {
      $('result-overlay').classList.add('hidden');
      return;
    }
    const mafiaWon = state.winner === 'mafia';
    $('result-overlay').classList.remove('hidden');
    $('result-icon').textContent = mafiaWon ? '🔪' : '🕯️';
    const title = mafiaWon ? 'MAFIYA G\'ALABA QILDI' : 'SHAHAR G\'ALABA QILDI';
    const h = $('result-title');
    h.textContent = title;
    h.dataset.text = title;
    h.classList.toggle('city', !mafiaWon);
    $('result-sub').textContent = mafiaWon
      ? 'Qon shaharni bo\'ysundirdi. Yashirin dushmanlar tirik qoldi.'
      : 'Barcha qotillar topildi. Shahar yana nafas oladi.';
    const earned = rewardInfo();
    $('reward-line').textContent = '🩸 +' + earned + ' qon tangasi | Jami: ' + wallet();

    $('result-roles').innerHTML = state.players
      .map(
        (p) =>
          '<div class="result-role' + (p.alive ? '' : ' dead') + '">' +
          '<span class="result-avatar"><img class="result-img" src="' + imageFor(p) + '" alt="">' + itemBadge(p.item) + '</span>' +
          '<span class="who">' + escapeHtml(p.name) + '</span>' +
          '<span class="role-' + p.role + '">' + roleName(p.role) + '</span>' +
          (p.mission ? '<span class="mission-mini' + (p.missionDone ? ' done' : '') + '">' +
            escapeHtml(p.mission) + ' ' + (p.missionDone ? '✅' : '❌') + '</span>' : '') +
          '</div>'
      )
      .join('');

    const isHost = state.hostId === myId;
    $('btn-restart').classList.toggle('hidden', !isHost);
    $('result-wait').textContent = isHost ? '' : 'Xona egasi qayta o\'ynashni boshlaydi...';
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------- HODISALAR ---------- */

  function switchTab(tab) {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('tab-create').classList.toggle('active', tab === 'create');
    $('tab-join').classList.toggle('active', tab === 'join');
    $('home-error').textContent = '';
  }

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  $('btn-create').addEventListener('click', async () => {
    const name = $('create-name').value.trim();
    if (name.length < 2) return ($('home-error').textContent = 'Ism kamida 2 belgili bo\'lishi kerak.');
    if (typeof mqtt === 'undefined') return ($('home-error').textContent = 'Aloqa kutubxonasi yuklanmadi. Sahifani qayta yuklang.');
    localStorage.setItem('mafia-name', name);
    $('home-error').textContent = 'Xona yaratilmoqda...';
    try {
      const code = GameNet.code();
      const id = GameNet.uid();
      await net.host(code);
      hostGame = new HostGame(code, id);
      hostGame.addHostPlayer(name, id);
      hostGame.players[0].item = equippedItem();
      myId = id;
      roomCode = code;
      handleMessage({ type: 'joined', id, code });
      syncHost();
    } catch (err) {
      try { net.destroy(); } catch {}
      $('home-error').textContent = err && err.message ? err.message : 'Xona yaratib bo\'lmadi.';
    }
  });

  function goJoinStep(step) {
    $('join-step1').classList.toggle('hidden', step !== 1);
    $('join-step2').classList.toggle('hidden', step !== 2);
    $('home-error').textContent = '';
    setTimeout(() => (step === 1 ? $('join-name') : $('join-code')).focus(), 30);
  }

  $('btn-join-next').addEventListener('click', () => {
    const name = $('join-name').value.trim();
    if (name.length < 2) return ($('home-error').textContent = 'Ism kamida 2 belgili bo\'lishi kerak.');
    localStorage.setItem('mafia-name', name);
    $('join-hello').textContent = 'Assalomu alaykum, ' + name + '!';
    goJoinStep(2);
  });

  $('btn-join-back').addEventListener('click', () => goJoinStep(1));

  $('btn-join').addEventListener('click', async () => {
    const name = $('join-name').value.trim();
    const code = $('join-code').value.trim().toUpperCase();
    if (name.length < 2) return ($('home-error').textContent = 'Ism kamida 2 belgili bo\'lishi kerak.');
    if (code.length !== 6) return ($('home-error').textContent = 'Xona kodi 6 belgili bo\'lishi kerak.');
    if (typeof mqtt === 'undefined') return ($('home-error').textContent = 'Aloqa kutubxonasi yuklanmadi. Sahifani qayta yuklang.');
    localStorage.setItem('mafia-name', name);
    $('home-error').textContent = 'Xonaga ulanish...';
    try {
      const id = GameNet.uid();
      await net.join(code, name, id, equippedItem());
      roomCode = code;
    } catch (err) {
      try { net.destroy(); } catch {}
      $('home-error').textContent = err && err.message ? err.message : 'Xonaga ulanib bo\'lmadi.';
    }
  });

  $('create-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-create').click();
  });
  $('join-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join-next').click();
  });
  $('join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join').click();
  });

  $('btn-copy').addEventListener('click', async () => {
    const link = (state && state.baseUrl) || location.origin + basePath();
    const url = String(link).replace(/\/$/, '') + '?room=' + state.code;
    try {
      await navigator.clipboard.writeText(url);
      toast('Taklif havolasi ko\'chirildi.');
    } catch {
      toast(url);
    }
  });

  $('btn-copy-code').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.code);
      toast('Xona kodi ko\'chirildi: ' + state.code);
    } catch {
      toast('Xona kodi: ' + state.code);
    }
  });

  $('cfg-detective').addEventListener('change', (e) => {
    send({ type: 'config', detective: e.target.checked });
  });
  $('cfg-timer').addEventListener('change', (e) => {
    send({ type: 'config', timer: Number(e.target.value) });
  });
  $('btn-start').addEventListener('click', () => send({ type: 'start' }));
  $('btn-skip').addEventListener('click', () => send({ type: 'nextPhase' }));
  $('btn-restart').addEventListener('click', () => send({ type: 'restart' }));
  $('reveal-close').addEventListener('click', () => $('reveal').classList.add('hidden'));

  $('action-panel').addEventListener('click', (e) => {
    const btn = e.target.closest('.vote-btn');
    if (!btn || !send({ type: btn.dataset.type, targetId: btn.dataset.id })) return;
    btn.disabled = true;
  });

  $('btn-mic').addEventListener('click', async () => {
    if (!voice) return toast('Ovoz tizimi tayyor emas.');
    if (!voice.stream) {
      const ok = await voice.start();
      if (!ok) return;
    }
    voice.toggleMic();
    voice.resumeAudio();
    updateVoiceDock();
  });
  $('btn-deafen').addEventListener('click', () => {
    if (!voice) return;
    voice.toggleDeaf();
    updateVoiceDock();
  });
  $('voice-volume').addEventListener('input', (e) => {
    if (voice) voice.setVolume(e.target.value);
  });

  setInterval(() => {
    if (!state || !state.timerEnds) return;
    $('timer-val').textContent = Math.max(0, Math.ceil((state.timerEnds - Date.now()) / 1000));
  }, 500);

  /* ---------- START ---------- */

  $('shop-items').addEventListener('click', (e) => {
    const buy = e.target.dataset.buy;
    if (buy) {
      const it = SHOP_ITEMS.find((x) => x.id === buy);
      if (!it || ownedItems().includes(buy) || wallet() < it.price) return;
      localStorage.setItem('mafia-coins', String(wallet() - it.price));
      localStorage.setItem('mafia-items', JSON.stringify([...ownedItems(), buy]));
      localStorage.setItem('mafia-equipped', buy);
      if (net && (state || myId)) send({ type: 'equip', item: buy });
      renderWallet();
      renderShop();
      return;
    }
    const eq = e.target.dataset.equip;
    if (eq && ownedItems().includes(eq)) {
      localStorage.setItem('mafia-equipped', eq);
      if (net && (state || myId)) send({ type: 'equip', item: eq });
      renderShop();
    }
  });

  renderWallet();
  renderShop();

  net = new GameNet({
    onGuest,
    onMessage: handleMessage,
    onError: handleMessage,
    onHostGone: () => {
      net.destroy();
      toast('Xona egasi offlayn. Yangi xona yarating.');
      showScreen('home');
      state = null;
    },
  });

  window.addEventListener('beforeunload', () => {
    try { net.destroy(); } catch {}
  });

  const saved = localStorage.getItem('mafia-name') || '';
  $('create-name').value = saved;
  $('join-name').value = saved;
  const params = new URLSearchParams(location.search);
  const roomParam = (params.get('room') || '').toUpperCase();
  if (roomParam) {
    switchTab('join');
    $('join-code').value = roomParam;
    goJoinStep(1);
  }
})();
