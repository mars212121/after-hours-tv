import QRCode from 'qrcode';
import { GameEngine, ROUND_DURATIONS } from '../engine/gameEngine.js';
import { HostTransport } from '../net/hostTransport.js';
import { sound } from '../engine/sound.js';
import { renderAvatarSvg } from '../data/avatars.js';
import { MODE_META, MODE_ORDER } from '../data/prompts.js';
import { launchConfetti } from './confetti.js';

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function avatarHtml(avatarId, color, sizeClass = '') {
  return `<span class="avatar-badge ${sizeClass}" style="background-color:${esc(color)}">${renderAvatarSvg(avatarId)}</span>`;
}

export function mountTvView(root, { onExit }) {
  let engine = new GameEngine('WAIT');
  let joinUrl = '';
  let qrSvg = '';
  let transportStatus = { kind: 'connecting', label: 'Starting...' };
  let showQrPopover = false;
  let muted = false;
  let lastRenderKey = '';
  let lastPhaseSeen = 'lobby';
  let lastReactionId = 0;
  let lastTickSecond = null;
  let lastPassCount = 0;
  let lastBsCalled = false;
  let stopConfetti = null;
  let wakeLock = null;

  // Request screen wake lock so TV doesn't dim mid-game
  if (navigator.wakeLock?.request) {
    navigator.wakeLock.request('screen').then((lock) => {
      wakeLock = lock;
    }).catch(() => {});
  }

  root.innerHTML = `
    <div id="tv-shell" class="tv-shell">
      <div class="tv-reactions-layer" id="tv-reactions-layer" aria-hidden="true"></div>
      <canvas id="confetti-canvas" aria-hidden="true"></canvas>
      <header class="tv-topbar" id="tv-topbar"></header>
      <main class="tv-stage" id="tv-stage"></main>
      <div class="panel tv-qr-popover" id="tv-qr-popover" style="display:none"></div>
    </div>
  `;

  const shellEl = root.querySelector('#tv-shell');
  const topbarEl = root.querySelector('#tv-topbar');
  const stageEl = root.querySelector('#tv-stage');
  const reactionsEl = root.querySelector('#tv-reactions-layer');
  const qrPopoverEl = root.querySelector('#tv-qr-popover');
  const confettiCanvas = root.querySelector('#confetti-canvas');

  async function regenerateQr(url) {
    if (!url) return;
    try {
      qrSvg = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        color: { dark: '#12100E', light: '#F7EFE4' }
      });
    } catch {
      qrSvg = `<div style="color:#12100E;font-family:var(--font-mono);font-size:0.8rem">Scan disabled</div>`;
    }
    render(true);
  }

  function broadcastState() {
    // Send personalized state per client ID if possible, plus generic broadcast
    const baseState = engine.getPublicState(null);
    transport.broadcast({ type: 'STATE', state: baseState });
    // Send personalized states for players currently connected so `myVote` stays private
    for (const p of engine.state.players) {
      if (!p.isBot && p.connected) {
        transport.sendTo(p.id, { type: 'STATE', state: engine.getPublicState(p.id) });
      }
    }
  }

  function handleClientMessage(clientId, msg) {
    if (!msg || typeof msg !== 'object') return;
    sound.unlock();

    if (msg.type === 'JOIN') {
      const result = engine.joinPlayer({
        id: msg.playerId || clientId,
        name: msg.name,
        avatarId: msg.avatarId
      });
      if (result.ok) {
        if (!result.reconnected) sound.playJoin();
        transport.sendTo(clientId, {
          type: 'JOIN_OK',
          playerId: result.player.id,
          state: engine.getPublicState(result.player.id)
        });
        broadcastState();
        render(true);
      } else {
        transport.sendTo(clientId, { type: 'JOIN_ERROR', error: result.error });
      }
      return;
    }

    const pid = msg.playerId || clientId;
    const player = engine.state.players.find((p) => p.id === pid);

    if (msg.type === 'START_GAME' && player?.isVip) {
      const res = engine.startGame();
      if (res.ok) {
        sound.playRoundStart();
        broadcastState();
        render(true);
      }
    } else if (msg.type === 'ADVANCE' && player?.isVip) {
      engine.advance();
      broadcastState();
      render(true);
    } else if (msg.type === 'PLAY_AGAIN' && player?.isVip) {
      if (stopConfetti) {
        stopConfetti();
        stopConfetti = null;
      }
      engine.returnToLobby();
      broadcastState();
      render(true);
    } else if (msg.type === 'REACTION') {
      if (engine.addReaction(pid, msg.emoji)) {
        sound.playReaction();
        spawnNewReactions();
        broadcastState();
      }
    } else if (msg.type === 'MLT_VOTE') {
      if (engine.submitVote(pid, { targetId: msg.targetId })) {
        sound.playLockIn();
        broadcastState();
        render(false);
      }
    } else if (msg.type === 'HOT_TAKE') {
      if (engine.submitHotTake(pid, { side: msg.side, quip: msg.quip })) {
        sound.playLockIn();
        broadcastState();
        render(false);
      }
    } else if (msg.type === 'NHIE') {
      if (engine.submitNHIE(pid, { choice: msg.choice })) {
        sound.playLockIn();
        broadcastState();
        render(false);
      }
    } else if (msg.type === 'TOD_CHOICE') {
      if (engine.submitToDChoice(pid, msg.choice)) {
        sound.playRoundStart();
        broadcastState();
        render(true);
      }
    } else if (msg.type === 'TOD_BET') {
      if (engine.submitToDBet(pid, msg.bet)) {
        sound.playLockIn();
        broadcastState();
        render(false);
      }
    } else if (msg.type === 'TOD_VERDICT') {
      if (engine.submitToDVerdict(pid, msg.verdict)) {
        sound.playLockIn();
        broadcastState();
        render(false);
      }
    } else if (msg.type === 'BOMB_PASS') {
      const res = engine.passBomb(pid, msg.targetId || null);
      if (res.ok) {
        sound.playPass();
        broadcastState();
        render(true);
      }
    } else if (msg.type === 'BOMB_BS') {
      if (engine.callBombBs(pid)) {
        if (engine.state.roundData?.bsCalled && !lastBsCalled) {
          sound.playBsAlert();
        }
        broadcastState();
        render(true);
      }
    } else if (msg.type === 'BOMB_CLEAR_BS') {
      if (engine.clearBombBs(pid)) {
        broadcastState();
        render(true);
      }
    }
  }

  function handleClientDisconnect(clientId) {
    if (engine.disconnectPlayer(clientId)) {
      broadcastState();
      render(false);
    }
  }

  const transport = new HostTransport({
    onReady: ({ roomCode, joinUrl: url, transportLabel }) => {
      if (engine.state.roomCode !== roomCode) {
        engine.state.roomCode = roomCode;
      }
      joinUrl = url;
      if (transportLabel) {
        transportStatus = { kind: transportLabel.includes('Connecting') ? 'connecting' : 'ready', label: transportLabel };
      }
      regenerateQr(url);
      broadcastState();
      render(true);
    },
    onClientMessage: handleClientMessage,
    onClientDisconnect: handleClientDisconnect,
    onStatus: (status) => {
      transportStatus = status;
      renderTopbar();
    }
  });

  transport.start();

  function spawnNewReactions() {
    for (const r of engine.state.reactions) {
      if (r.id <= lastReactionId) continue;
      lastReactionId = r.id;
      const el = document.createElement('div');
      el.className = 'floating-reaction';
      el.style.left = `${r.lane}%`;
      el.innerHTML = `<span class="react-emoji">${esc(r.emoji)}</span><span class="react-name" style="color:${esc(r.color)}">${esc(r.playerName)}</span>`;
      reactionsEl.appendChild(el);
      setTimeout(() => el.remove(), 3400);
    }
  }

  function triggerAudioCues(s) {
    if (s.phase !== lastPhaseSeen) {
      if (s.phase === 'round_intro') sound.playRoundStart();
      if (s.phase === 'reveal') {
        if (s.roundMode === 'fast_categories') {
          sound.playBoom();
          shellEl.classList.remove('boom-active');
          void shellEl.offsetWidth;
          shellEl.classList.add('boom-active');
        } else {
          sound.playReveal();
        }
      }
      if (s.phase === 'finale') {
        sound.playFanfare();
        if (stopConfetti) stopConfetti();
        stopConfetti = launchConfetti(confettiCanvas, 7000);
      }
      lastPhaseSeen = s.phase;
    }

    if (s.phase === 'playing' && s.roundMode === 'fast_categories' && s.roundData) {
      if (s.roundData.passCount !== lastPassCount) {
        lastPassCount = s.roundData.passCount;
        sound.playPass();
      }
      lastBsCalled = Boolean(s.roundData.bsCalled);
    } else {
      lastPassCount = 0;
      lastBsCalled = false;
    }
  }

  function renderTopbar() {
    const s = engine.getPublicState(null);
    const totalLabel = s.settings.totalRounds === 0 ? '∞' : s.settings.totalRounds;
    const roundBadge =
      s.phase === 'lobby'
        ? 'LOBBY'
        : s.phase === 'finale'
        ? 'FINALE'
        : `ROUND ${s.roundIndex} / ${totalLabel}`;

    topbarEl.innerHTML = `
      <div class="tv-top-left">
        <button id="tv-qr-toggle" class="tv-room-chip" type="button" title="Show QR Code for late joiners">
          <span>ROOM</span>
          <strong>${esc(s.roomCode)}</strong>
        </button>
        <span class="tv-round-tag tabular">${roundBadge}</span>
        <span class="tv-status-tag">
          <span class="status-dot ${esc(transportStatus.kind)}"></span>
          <span>${esc(transportStatus.label)}</span>
        </span>
      </div>
      <div class="tv-top-right">
        ${
          s.phase !== 'lobby' && s.phase !== 'finale'
            ? `<button id="tv-skip-btn" class="tv-icon-btn" type="button" title="Advance (Space)">NEXT →</button>`
            : ''
        }
        <button id="tv-mute-btn" class="tv-icon-btn" type="button" title="Mute / Unmute (M)">
          ${muted ? 'MUTED' : 'SFX ON'}
        </button>
        <button id="tv-fs-btn" class="tv-icon-btn" type="button" title="Fullscreen (F)">FULL</button>
        <button id="tv-exit-btn" class="tv-icon-btn" type="button" title="Back to Home">HOME</button>
      </div>
    `;

    topbarEl.querySelector('#tv-qr-toggle')?.addEventListener('click', () => {
      showQrPopover = !showQrPopover;
      updateQrPopover(s);
    });
    topbarEl.querySelector('#tv-skip-btn')?.addEventListener('click', () => {
      sound.unlock();
      engine.advance();
      broadcastState();
      render(true);
    });
    topbarEl.querySelector('#tv-mute-btn')?.addEventListener('click', () => {
      muted = !muted;
      sound.setMuted(muted);
      renderTopbar();
    });
    topbarEl.querySelector('#tv-fs-btn')?.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    topbarEl.querySelector('#tv-exit-btn')?.addEventListener('click', () => onExit());

    updateQrPopover(s);
  }

  function updateQrPopover(s) {
    if (!showQrPopover || s.phase === 'lobby') {
      qrPopoverEl.style.display = 'none';
      return;
    }
    qrPopoverEl.style.display = 'flex';
    qrPopoverEl.innerHTML = `
      <div class="lobby-code-label">Join Mid-Game</div>
      <div class="qr-frame">${qrSvg}</div>
      <div class="lobby-code-big" style="font-size:2.1rem">${esc(s.roomCode)}</div>
      <div class="lobby-url">${esc(joinUrl)}</div>
    `;
  }

  function getPlayerById(s, id) {
    return s.players.find((p) => p.id === id) || null;
  }

  function renderTimerBar(modeMeta, labelText) {
    return `
      <div class="tv-timer-bar-wrap">
        <span class="tv-mode-label">${esc(labelText || modeMeta?.title || 'ROUND')}</span>
        <div class="tv-timer-track"><div class="tv-timer-fill" data-timer-bar style="width:100%"></div></div>
        <span class="tv-timer-num tabular" data-timer-text>--</span>
      </div>
    `;
  }

  function renderLockinStrip(s, doneIds) {
    const doneSet = new Set(doneIds || []);
    return `
      <div class="tv-lockin-bar">
        ${s.players
          .filter((p) => p.connected || p.isBot)
          .map(
            (p) => `
          <div class="lockin-chip ${doneSet.has(p.id) ? 'done' : ''}">
            ${avatarHtml(p.avatarId, p.color)}
            <span>${esc(p.name)}${doneSet.has(p.id) ? ' ✓' : ''}</span>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  function renderLobby(s) {
    const playersHtml =
      s.players.length === 0
        ? `<div class="roster-empty">Scan the QR code on the left with your phone — or add bots below to test drive!</div>`
        : s.players
            .map(
              (p) => `
          <div class="roster-card pop-in">
            ${avatarHtml(p.avatarId, p.color)}
            <div class="roster-info">
              <div class="roster-name">${esc(p.name)}</div>
              <div class="roster-meta ${p.isVip ? 'vip' : ''}">
                ${p.isVip ? '★ VIP HOST' : p.isBot ? 'BOT' : p.connected ? 'READY' : 'AWAY'}
              </div>
            </div>
            <button class="roster-kick" data-kick-id="${esc(p.id)}" type="button" title="Remove player">×</button>
          </div>`
            )
            .join('');

    const canStart = s.players.filter((p) => p.connected || p.isBot).length >= 2;
    const roundBtns = [
      { v: 5, l: '5 Rounds' },
      { v: 10, l: '10 Rounds' },
      { v: 15, l: '15 Rounds' },
      { v: 0, l: 'Endless' }
    ]
      .map(
        (r) =>
          `<button class="chip-btn ${s.settings.totalRounds === r.v ? 'active' : ''}" data-rounds="${r.v}" type="button">${r.l}</button>`
      )
      .join('');

    const modeBtns = MODE_ORDER.map((mId) => {
      const m = MODE_META[mId];
      const on = s.settings.enabledModes.includes(mId);
      return `<button class="chip-btn ${on ? 'mode-active' : ''}" data-toggle-mode="${mId}" type="button" style="${on ? `border-color:${m.accent};color:${m.accent}` : 'opacity:0.45'}">${m.short}</button>`;
    }).join('');

    stageEl.innerHTML = `
      <div class="tv-lobby">
        <section class="panel lobby-qr-panel">
          <div class="lobby-code-label">Scan With Your Phone</div>
          <div class="qr-frame">${qrSvg || '<span style="color:#12100E;font-family:var(--font-mono)">QR...</span>'}</div>
          <div class="lobby-code-label">Or Enter Room Code</div>
          <div class="lobby-code-big">${esc(s.roomCode)}</div>
          <div class="lobby-url">${esc(joinUrl)}</div>
        </section>

        <section class="lobby-right">
          <div class="lobby-header">
            <div>
              <h1>After Hours</h1>
              <p>Party Mix Showdown · ${s.players.length} / 16 players in the lounge</p>
            </div>
            <button id="btn-add-bot" class="btn btn-surface btn-sm" type="button">+ Add Bot</button>
          </div>

          <div class="lobby-roster">${playersHtml}</div>

          <div class="panel lobby-controls">
            <div class="controls-row">
              <div class="toggle-group" aria-label="Round count">${roundBtns}</div>
              <button id="btn-drinking-toggle" class="chip-btn ${s.settings.drinkingRules ? 'active' : ''}" type="button">
                Drinking Rules: ${s.settings.drinkingRules ? 'ON' : 'OFF'}
              </button>
            </div>
            <div class="controls-row">
              <div class="toggle-group" aria-label="Game modes">${modeBtns}</div>
              <button id="btn-start-game" class="btn btn-primary btn-lg" type="button" ${canStart ? '' : 'disabled'}>
                ${canStart ? 'Start the Chaos →' : 'Need 2+ Players'}
              </button>
            </div>
          </div>
        </section>
      </div>
    `;

    stageEl.querySelector('#btn-add-bot')?.addEventListener('click', () => {
      sound.playJoin();
      engine.addBot();
      broadcastState();
      render(true);
    });
    stageEl.querySelector('#btn-drinking-toggle')?.addEventListener('click', () => {
      engine.updateSettings({ drinkingRules: !s.settings.drinkingRules });
      broadcastState();
      render(true);
    });
    stageEl.querySelector('#btn-start-game')?.addEventListener('click', () => {
      sound.unlock();
      const res = engine.startGame();
      if (res.ok) {
        sound.playRoundStart();
        broadcastState();
        render(true);
      }
    });
    stageEl.querySelectorAll('[data-rounds]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.updateSettings({ totalRounds: Number(btn.dataset.rounds) });
        broadcastState();
        render(true);
      });
    });
    stageEl.querySelectorAll('[data-toggle-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.toggleMode(btn.dataset.toggleMode);
        broadcastState();
        render(true);
      });
    });
    stageEl.querySelectorAll('[data-kick-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.removePlayer(btn.dataset.kickId);
        broadcastState();
        render(true);
      });
    });
  }

  function renderRoundIntro(s) {
    const m = s.modeMeta || MODE_META.most_likely;
    stageEl.innerHTML = `
      <div class="tv-intro pop-in">
        <div class="intro-stripe"></div>
        <div class="intro-kicker">Round ${s.roundIndex}</div>
        <h1 class="intro-title">${esc(m.title)}</h1>
        <p class="intro-tagline">${esc(m.tagline)}</p>
        <p class="intro-rule">${esc(m.rule)}</p>
      </div>
    `;
  }

  function renderMostLikely(s) {
    const rd = s.roundData;
    if (s.phase === 'playing') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta)}
          <section class="panel tv-prompt-card pop-in">
            <div class="tv-mode-label">Who is most likely to...</div>
            <h1 class="tv-prompt-text">${esc(rd.prompt)}</h1>
            <p class="tv-prompt-sub">Lock in your secret vote on your phone.</p>
          </section>
          ${renderLockinStrip(s, rd.votedIds)}
        </div>
      `;
      return;
    }

    const tally = rd.tally || {};
    const maxV = Math.max(1, ...Object.values(tally));
    const rows = [...s.players]
      .filter((p) => (tally[p.id] || 0) > 0)
      .sort((a, b) => (tally[b.id] || 0) - (tally[a.id] || 0))
      .map((p) => {
        const count = tally[p.id] || 0;
        const pct = Math.round((count / maxV) * 100);
        const isWin = (rd.winners || []).includes(p.id);
        return `
          <div class="mlt-row">
            <div class="mlt-who">
              ${avatarHtml(p.avatarId, p.color)}
              <span>${esc(p.name)}${isWin ? ' ★' : ''}</span>
            </div>
            <div class="mlt-track">
              <div class="mlt-fill" style="width:${pct}%;background-color:${isWin ? 'var(--accent-crimson)' : esc(p.color)}"></div>
            </div>
            <div class="mlt-votes tabular">${count} ${count === 1 ? 'vote' : 'votes'}</div>
          </div>`;
      })
      .join('');

    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        ${renderTimerBar(s.modeMeta, 'THE VERDICT')}
        <section class="panel tv-prompt-card pop-in">
          <div class="tv-mode-label">Most Likely To</div>
          <p class="tv-prompt-sub" style="font-size:1.35rem;color:var(--ink-cream);font-weight:700">${esc(rd.prompt)}</p>
          <div class="mlt-bars">${rows || '<p class="tv-prompt-sub">Nobody voted — everybody gets off easy!</p>'}</div>
        </section>
        ${rd.drinkCallout ? `<div class="tv-callout">${esc(rd.drinkCallout)}</div>` : '<div></div>'}
      </div>
    `;
  }

  function renderHotTakes(s) {
    const rd = s.roundData;
    if (s.phase === 'playing') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta)}
          <section class="panel tv-prompt-card pop-in">
            <div class="tv-mode-label">Hot Take</div>
            <h1 class="tv-prompt-text">“${esc(rd.prompt)}”</h1>
            <p class="tv-prompt-sub">Tap AGREE or CALL BS on your phone — bonus points for an anonymous one-liner.</p>
          </section>
          ${renderLockinStrip(s, rd.votedIds)}
        </div>
      `;
      return;
    }

    const renderGroup = (ids) =>
      (ids || [])
        .map((id) => getPlayerById(s, id))
        .filter(Boolean)
        .map(
          (p) =>
            `<span class="mini-player-tag">${avatarHtml(p.avatarId, p.color)}${esc(p.name)}${rd.loneWolfId === p.id ? ' ★' : ''}</span>`
        )
        .join('') || '<span style="color:var(--ink-muted)">Nobody</span>';

    const quipsHtml = (rd.quips || [])
      .slice(0, 6)
      .map((q) => `<div class="quip-note">“${esc(q.text)}”</div>`)
      .join('');

    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        ${renderTimerBar(s.modeMeta, 'THE SPLIT')}
        <section class="panel tv-prompt-card pop-in">
          <p class="tv-prompt-sub" style="font-size:1.3rem;color:var(--ink-cream);font-weight:700">“${esc(rd.prompt)}”</p>
          <div class="ht-split">
            <div class="ht-col agree">
              <div class="ht-col-head"><span>AGREE</span><span class="tabular">${(rd.agreeIds || []).length}</span></div>
              <div class="ht-players">${renderGroup(rd.agreeIds)}</div>
            </div>
            <div class="ht-col bs">
              <div class="ht-col-head"><span>CALLS BS</span><span class="tabular">${(rd.bsIds || []).length}</span></div>
              <div class="ht-players">${renderGroup(rd.bsIds)}</div>
            </div>
          </div>
          ${quipsHtml ? `<div class="ht-quips">${quipsHtml}</div>` : ''}
        </section>
        ${rd.drinkCallout ? `<div class="tv-callout">${esc(rd.drinkCallout)}</div>` : '<div></div>'}
      </div>
    `;
  }

  function renderNHIE(s) {
    const rd = s.roundData;
    if (s.phase === 'playing') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta)}
          <section class="panel tv-prompt-card pop-in">
            <div class="tv-mode-label">Never Have I Ever...</div>
            <h1 class="tv-prompt-text">${esc(rd.prompt)}</h1>
            <p class="tv-prompt-sub">Be honest — or lie like a pro.</p>
          </section>
          ${renderLockinStrip(s, rd.votedIds)}
        </div>
      `;
      return;
    }

    if (rd.revealStage === 'count') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta, 'CONFESSIONS LOCKED')}
          <section class="panel tv-prompt-card pop-in">
            <p class="tv-prompt-sub" style="font-size:1.35rem;color:var(--ink-cream);font-weight:700">${esc(rd.prompt)}</p>
            <div class="nhie-big-counts">
              <div class="nhie-stat guilty">
                <span class="nhie-num tabular">${rd.guiltyCount ?? 0}</span>
                <span class="nhie-label">Guilty</span>
              </div>
              <div class="nhie-stat angel">
                <span class="nhie-num tabular">${rd.angelCount ?? 0}</span>
                <span class="nhie-label">Angels</span>
              </div>
            </div>
            <p class="tv-prompt-sub">Exposing names in a second...</p>
          </section>
          <div></div>
        </div>
      `;
      return;
    }

    const renderGroup = (ids) =>
      (ids || [])
        .map((id) => getPlayerById(s, id))
        .filter(Boolean)
        .map(
          (p) =>
            `<span class="mini-player-tag">${avatarHtml(p.avatarId, p.color)}${esc(p.name)}${rd.storyTargetId === p.id ? ' (TELL IT)' : ''}</span>`
        )
        .join('') || '<span style="color:var(--ink-muted)">Nobody</span>';

    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        ${renderTimerBar(s.modeMeta, 'EXPOSED')}
        <section class="panel tv-prompt-card pop-in">
          <p class="tv-prompt-sub" style="font-size:1.3rem;color:var(--ink-cream);font-weight:700">${esc(rd.prompt)}</p>
          <div class="ht-split">
            <div class="ht-col bs">
              <div class="ht-col-head"><span>GUILTY</span><span class="tabular">${(rd.guiltyIds || []).length}</span></div>
              <div class="ht-players">${renderGroup(rd.guiltyIds)}</div>
            </div>
            <div class="ht-col agree">
              <div class="ht-col-head"><span>CLAIMING ANGEL</span><span class="tabular">${(rd.angelIds || []).length}</span></div>
              <div class="ht-players">${renderGroup(rd.angelIds)}</div>
            </div>
          </div>
        </section>
        ${rd.drinkCallout ? `<div class="tv-callout">${esc(rd.drinkCallout)}</div>` : '<div></div>'}
      </div>
    `;
  }

  function renderToD(s) {
    const rd = s.roundData;
    const hot = getPlayerById(s, rd.hotSeatId);
    const hotBadge = hot
      ? `<div class="tod-hotseat-badge">${avatarHtml(hot.avatarId, hot.color)}<div><span>Hot Seat</span><strong>${esc(hot.name)}</strong></div></div>`
      : '';

    if (s.phase === 'playing' && rd.subPhase === 'choose') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta, 'HOT SEAT PICKING')}
          <section class="panel tv-prompt-card pop-in">
            ${hotBadge}
            <h1 class="tv-prompt-text">Truth or Dare?</h1>
            <p class="tv-prompt-sub">${esc(hot?.name || 'Hot Seat')} picks now. Everyone else: place your bet for +100!</p>
          </section>
          ${renderLockinStrip(s, rd.betIds)}
        </div>
      `;
      return;
    }

    if (s.phase === 'playing' && rd.subPhase === 'perform') {
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          ${renderTimerBar(s.modeMeta, rd.choice === 'truth' ? 'TRUTH' : 'DARE')}
          <section class="panel tv-prompt-card pop-in">
            ${hotBadge}
            <div class="tv-mode-label">${rd.choice === 'truth' ? 'TELL THE TRUTH' : 'DO THE DARE'}${rd.autoPicked ? ' (AUTO-DARE!)' : ''}</div>
            <h1 class="tv-prompt-text" style="font-size:clamp(1.9rem,3.6vw,3.1rem)">${esc(rd.prompt)}</h1>
            <p class="tv-prompt-sub">Room: vote LEGEND (+300) or CHICKEN (−100) on your phone once they finish!</p>
          </section>
          ${renderLockinStrip(s, rd.verdictIds)}
        </div>
      `;
      return;
    }

    const totalV = Math.max(1, (rd.legendCount || 0) + (rd.chickenCount || 0));
    const legendPct = Math.round(((rd.legendCount || 0) / totalV) * 100);
    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        ${renderTimerBar(s.modeMeta, rd.passed ? 'LEGEND' : 'CHICKEN')}
        <section class="panel tv-prompt-card pop-in">
          ${hotBadge}
          <h1 class="tv-prompt-text" style="color:${rd.passed ? 'var(--accent-chartreuse)' : 'var(--accent-crimson)'}">
            ${rd.passed ? 'CERTIFIED LEGEND (+300)' : 'CHICKENED OUT (−100)'}
          </h1>
          <div class="tod-verdict-meter">
            <span style="color:var(--accent-chartreuse)">LEGEND ${rd.legendCount || 0}</span>
            <div class="tod-meter-bar">
              <div style="width:${legendPct}%;background-color:var(--accent-chartreuse)"></div>
              <div style="flex:1;background-color:var(--accent-crimson)"></div>
            </div>
            <span style="color:var(--accent-crimson)">${rd.chickenCount || 0} CHICKEN</span>
          </div>
        </section>
        ${rd.drinkCallout ? `<div class="tv-callout">${esc(rd.drinkCallout)}</div>` : '<div></div>'}
      </div>
    `;
  }

  function renderFastCategories(s) {
    const rd = s.roundData;
    const holder = getPlayerById(s, rd.holderId);
    if (s.phase === 'playing') {
      const urgency = rd.urgency || 'calm';
      stageEl.innerHTML = `
        <div class="tv-round-wrap">
          <div class="tv-timer-bar-wrap">
            <span class="tv-mode-label">PASS THE BOMB · ${rd.passCount} PASSES</span>
            <div class="tv-timer-track"><div class="tv-timer-fill" style="width:${urgency === 'critical' ? '92' : urgency === 'warm' ? '60' : '28'}%"></div></div>
            <span class="tv-timer-num" style="color:${urgency === 'critical' ? 'var(--accent-crimson)' : 'var(--ink-sand)'}">???</span>
          </div>
          <section class="panel tv-prompt-card pop-in">
            <div class="bomb-stage">
              <div class="tv-mode-label">Name one out loud &amp; pass!</div>
              <h1 class="tv-prompt-text" style="font-size:clamp(1.8rem,3.5vw,3rem)">${esc(rd.category)}</h1>
              <div class="bomb-core ${esc(urgency)}">
                ${holder ? avatarHtml(holder.avatarId, holder.color) : ''}
                <div class="bomb-holder-name">${esc(holder?.name || '...')}</div>
              </div>
              ${
                rd.bsCalled
                  ? `<div class="bomb-bs-banner">BS CALLED! Say another one to clear it!</div>`
                  : `<p class="tv-prompt-sub">${esc(holder?.name || 'Holder')} has the bomb — tap PASS on your phone!</p>`
              }
            </div>
          </section>
          <div class="tv-lockin-bar">
            <span class="tv-status-tag">BS votes: ${rd.bsVoterIds.length} / ${rd.bsThreshold}</span>
          </div>
        </div>
      `;
      return;
    }

    const victim = getPlayerById(s, rd.explodedOnId);
    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        <div class="tv-timer-bar-wrap">
          <span class="tv-mode-label" style="color:var(--accent-crimson)">DETONATED</span>
          <div class="tv-timer-track"><div class="tv-timer-fill" style="width:100%;background-color:var(--accent-crimson)"></div></div>
          <span class="tv-timer-num" style="color:var(--accent-crimson)">0</span>
        </div>
        <section class="panel tv-prompt-card pop-in">
          <div class="tod-hotseat-badge" style="border-color:var(--accent-crimson)">
            ${victim ? avatarHtml(victim.avatarId, victim.color) : ''}
            <div><span>Caught Holding It</span><strong>${esc(victim?.name || '?')}</strong></div>
          </div>
          <h1 class="tv-prompt-text" style="color:var(--accent-crimson)">BOOM!</h1>
          <p class="tv-prompt-sub">Category: ${esc(rd.category)} · ${rd.passCount} passes survived before meltdown.</p>
        </section>
        ${rd.drinkCallout ? `<div class="tv-callout">${esc(rd.drinkCallout)}</div>` : '<div></div>'}
      </div>
    `;
  }

  function renderLeaderboard(s) {
    const ranked = [...s.players].sort((a, b) => b.score - a.score);
    const rows = ranked
      .map(
        (p, idx) => `
      <div class="lb-row ${idx === 0 ? 'rank-1' : ''}">
        <span class="lb-rank tabular">#${idx + 1}</span>
        ${avatarHtml(p.avatarId, p.color)}
        <span class="lb-name">${esc(p.name)}${p.streak >= 2 ? ` · ${p.streak}x` : ''}</span>
        <span class="lb-delta tabular ${p.lastDelta > 0 ? 'pos' : p.lastDelta < 0 ? 'neg' : ''}">
          ${p.lastDelta > 0 ? `+${p.lastDelta}` : p.lastDelta < 0 ? `${p.lastDelta}` : '—'}
        </span>
        <span class="lb-score tabular">${p.score}</span>
      </div>`
      )
      .join('');

    stageEl.innerHTML = `
      <div class="tv-round-wrap">
        ${renderTimerBar({ title: 'SCOREBOARD' }, 'STANDINGS')}
        <div class="tv-leaderboard pop-in">${rows}</div>
        <div></div>
      </div>
    `;
  }

  function renderFinale(s) {
    const f = s.finale;
    if (!f) return;
    const p1 = f.podium[0];
    const p2 = f.podium[1];
    const p3 = f.podium[2];

    const podCol = (p, cls, label) =>
      p
        ? `<div class="podium-col ${cls}">
             ${avatarHtml(p.avatarId, p.color)}
             <div class="roster-name" style="font-size:1.25rem">${esc(p.name)}</div>
             <div class="podium-block"><span>${label}</span><strong class="tabular" style="font-size:1.45rem;margin-top:0.2rem">${p.score}</strong></div>
           </div>`
        : '';

    const awardsHtml = (f.awards || [])
      .map(
        (a) => `
      <div class="award-card">
        <span class="award-title" style="color:${esc(a.accent)}">${esc(a.title)}</span>
        ${avatarHtml(a.avatarId, a.color)}
        <span class="award-winner">${esc(a.playerName)}</span>
        <span class="award-blurb">${esc(a.blurb)}</span>
      </div>`
      )
      .join('');

    stageEl.innerHTML = `
      <div class="tv-finale pop-in">
        <div class="tv-mode-label" style="color:var(--accent-marigold)">Final Results</div>
        <h1 style="font-size:clamp(2.4rem,5vw,4rem)">Tonight’s Champion</h1>
        <div class="podium-grid">
          ${podCol(p2, 'second', '2ND')}
          ${podCol(p1, 'first', '1ST')}
          ${podCol(p3, 'third', '3RD')}
        </div>
        <div class="awards-grid">${awardsHtml}</div>
        <div style="display:flex;gap:0.85rem">
          <button id="btn-play-again" class="btn btn-primary btn-lg" type="button">Play Again</button>
          <button id="btn-home-finale" class="btn btn-surface btn-lg" type="button">Exit</button>
        </div>
      </div>
    `;

    stageEl.querySelector('#btn-play-again')?.addEventListener('click', () => {
      if (stopConfetti) {
        stopConfetti();
        stopConfetti = null;
      }
      engine.returnToLobby();
      broadcastState();
      render(true);
    });
    stageEl.querySelector('#btn-home-finale')?.addEventListener('click', () => onExit());
  }

  function render(force = false) {
    const s = engine.getPublicState(null);
    triggerAudioCues(s);

    const accent = s.modeMeta?.accent || '#E63946';
    document.documentElement.style.setProperty('--mode-accent', accent);

    // Build structural key to avoid flickering DOM when only timers tick
    const structuralKey = JSON.stringify({
      phase: s.phase,
      room: s.roomCode,
      round: s.roundIndex,
      mode: s.roundMode,
      sub: s.roundData?.subPhase,
      rev: s.roundData?.revealStage,
      holder: s.roundData?.holderId,
      urgency: s.roundData?.urgency,
      bs: s.roundData?.bsCalled,
      bsV: s.roundData?.bsVoterIds?.length,
      passes: s.roundData?.passCount,
      voted: s.roundData?.votedIds?.length,
      bets: s.roundData?.betIds?.length,
      verdicts: s.roundData?.verdictIds?.length,
      players: s.players.map((p) => `${p.id}:${p.name}:${p.score}:${p.connected}:${p.isVip}`),
      settings: s.settings
    });

    if (!force && structuralKey === lastRenderKey) {
      updateCountdownDom(s);
      return;
    }
    lastRenderKey = structuralKey;
    renderTopbar();

    if (s.phase === 'lobby') renderLobby(s);
    else if (s.phase === 'round_intro') renderRoundIntro(s);
    else if (s.phase === 'leaderboard') renderLeaderboard(s);
    else if (s.phase === 'finale') renderFinale(s);
    else if (s.roundMode === 'most_likely') renderMostLikely(s);
    else if (s.roundMode === 'hot_takes') renderHotTakes(s);
    else if (s.roundMode === 'never_have_i_ever') renderNHIE(s);
    else if (s.roundMode === 'truth_or_dare') renderToD(s);
    else if (s.roundMode === 'fast_categories') renderFastCategories(s);

    updateCountdownDom(s);
    spawnNewReactions();
  }

  function updateCountdownDom(s) {
    const textEl = stageEl.querySelector('[data-timer-text]');
    const barEl = stageEl.querySelector('[data-timer-bar]');
    if (!s.phaseEndsAt || (!textEl && !barEl)) return;

    const remMs = Math.max(0, s.phaseEndsAt - Date.now());
    const remSec = Math.ceil(remMs / 1000);
    if (textEl) {
      textEl.textContent = String(remSec);
      textEl.classList.toggle('urgent', remSec <= 5);
    }

    const totalMs = (() => {
      if (s.phase === 'round_intro') return ROUND_DURATIONS.intro;
      if (s.phase === 'leaderboard') return ROUND_DURATIONS.leaderboard;
      if (s.roundMode === 'most_likely') return s.phase === 'playing' ? ROUND_DURATIONS.most_likely_play : ROUND_DURATIONS.most_likely_reveal;
      if (s.roundMode === 'hot_takes') return s.phase === 'playing' ? ROUND_DURATIONS.hot_takes_play : ROUND_DURATIONS.hot_takes_reveal;
      if (s.roundMode === 'never_have_i_ever') return s.phase === 'playing' ? ROUND_DURATIONS.nhie_play : ROUND_DURATIONS.nhie_count + ROUND_DURATIONS.nhie_reveal;
      if (s.roundMode === 'truth_or_dare') {
        if (s.phase === 'reveal') return ROUND_DURATIONS.tod_reveal;
        return s.roundData?.subPhase === 'choose' ? ROUND_DURATIONS.tod_choose : ROUND_DURATIONS.tod_perform;
      }
      return ROUND_DURATIONS.bomb_reveal;
    })();

    if (barEl) {
      const pct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
      barEl.style.width = `${pct}%`;
    }

    if (s.phase === 'playing' && remSec <= 5 && remSec > 0 && remSec !== lastTickSecond) {
      lastTickSecond = remSec;
      sound.playTick(remSec <= 3);
    }
  }

  // Authoritative host loop (250ms tick for crisp transitions & bot actions)
  const intervalId = setInterval(() => {
    const changed = engine.tick(Date.now());
    if (changed) {
      broadcastState();
      render(false);
    } else {
      updateCountdownDom(engine.getPublicState(null));
    }
  }, 250);

  // Keyboard & TV remote shortcuts
  const onKeyDown = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space' || e.key === 'Enter') {
      if (engine.state.phase !== 'lobby' && engine.state.phase !== 'finale') {
        e.preventDefault();
        sound.unlock();
        engine.advance();
        broadcastState();
        render(true);
      }
    } else if (e.key.toLowerCase() === 'm') {
      muted = !muted;
      sound.setMuted(muted);
      renderTopbar();
    } else if (e.key.toLowerCase() === 'f') {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  };
  document.addEventListener('keydown', onKeyDown);

  render(true);

  return () => {
    clearInterval(intervalId);
    document.removeEventListener('keydown', onKeyDown);
    if (stopConfetti) stopConfetti();
    if (wakeLock) wakeLock.release?.().catch(() => {});
    transport.destroy();
  };
}
