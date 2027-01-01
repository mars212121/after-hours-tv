import { AVATARS, renderAvatarSvg } from '../data/avatars.js';
import { REACTION_EMOJIS } from '../data/prompts.js';
import { ClientTransport } from '../net/clientTransport.js';
import {
  normalizeRoomCode,
  makePlayerId,
  loadSession,
  saveSession,
  loadLastProfile,
  saveLastProfile
} from '../net/protocol.js';

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function vibrate(ms = 30) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Ignore unsupported devices
  }
}

function avatarHtml(avatarId, color) {
  return `<span class="avatar-badge" style="background-color:${esc(color)}">${renderAvatarSvg(avatarId)}</span>`;
}

export function mountPhoneView(root, { initialRoomCode = '', onExit }) {
  const savedProfile = loadLastProfile();
  let roomCode = normalizeRoomCode(initialRoomCode);
  const existingSession = roomCode ? loadSession(roomCode) : null;

  let playerId = existingSession?.playerId || makePlayerId();
  let name = existingSession?.name || savedProfile.name || '';
  let avatarId = existingSession?.avatarId || savedProfile.avatarId || AVATARS[Math.floor(Math.random() * AVATARS.length)].id;

  let joined = false;
  let joinError = '';
  let connStatus = { kind: 'idle', label: '', showHelp: false };
  let gameState = null;
  let transport = null;
  let lastStructuralKey = '';
  let hotTakeDraftSide = null;
  let hotTakeDraftQuip = '';
  let hotTakeRoundSeen = null;

  root.innerHTML = `<div class="phone-shell" id="phone-shell"></div>`;
  const shellEl = root.querySelector('#phone-shell');

  function getMe() {
    return gameState?.players?.find((p) => p.id === playerId) || null;
  }

  function startTransport(targetCode) {
    if (transport) {
      transport.destroy();
      transport = null;
    }
    roomCode = normalizeRoomCode(targetCode);
    const saved = loadSession(roomCode);
    if (saved?.playerId) playerId = saved.playerId;

    transport = new ClientTransport({
      roomCode,
      clientId: playerId,
      onOpen: () => {
        // Send JOIN right away on open/reconnect
        transport.send({ type: 'JOIN', playerId, name, avatarId });
      },
      onMessage: (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'JOIN_OK') {
          joined = true;
          joinError = '';
          if (msg.playerId) playerId = msg.playerId;
          saveSession(roomCode, { playerId, name, avatarId });
          saveLastProfile({ name, avatarId });
          gameState = msg.state;
          vibrate(45);
          render(true);
        } else if (msg.type === 'JOIN_ERROR') {
          joinError = msg.error || 'Could not join room.';
          render(true);
        } else if (msg.type === 'STATE') {
          gameState = msg.state;
          if (getMe()) joined = true;
          render(false);
        }
      },
      onClose: () => {
        connStatus = { kind: 'warn', label: 'Disconnected — tap Reconnect', showHelp: true };
        renderBanner();
      },
      onStatus: (status) => {
        connStatus = status;
        renderBanner();
      }
    });
    transport.connect();
  }

  function send(payload) {
    if (!transport) return;
    transport.send({ ...payload, playerId });
  }

  function renderBanner() {
    const bannerEl = shellEl.querySelector('#phone-conn-banner');
    if (!bannerEl) return;
    if (connStatus.kind === 'ready' || connStatus.kind === 'idle') {
      bannerEl.style.display = 'none';
      return;
    }
    bannerEl.style.display = 'flex';
    bannerEl.innerHTML = `
      <span>${esc(connStatus.label || 'Connecting...')}</span>
      ${
        connStatus.showHelp
          ? `<button id="btn-phone-retry" class="btn btn-surface btn-sm" type="button">Reconnect</button>`
          : ''
      }
    `;
    bannerEl.querySelector('#btn-phone-retry')?.addEventListener('click', () => {
      transport?.reconnect();
    });
  }

  function renderJoinForm() {
    const avatarsHtml = AVATARS.map((a) => {
      const sel = a.id === avatarId;
      return `
        <button class="avatar-option ${sel ? 'selected' : ''}" data-avatar-id="${a.id}" type="button" aria-label="${esc(a.label)}">
          ${avatarHtml(a.id, a.color)}
        </button>`;
    }).join('');

    shellEl.innerHTML = `
      <header class="phone-topbar">
        <button id="phone-back-home" class="btn btn-ghost btn-sm" type="button">← Back</button>
        <span class="rating-stamp">18+</span>
      </header>
      <div id="phone-conn-banner" class="phone-banner" style="display:none"></div>
      <section class="panel phone-card pop-in">
        <div>
          <div class="phone-kicker">Join the Lounge</div>
          <h1 class="phone-heading" style="margin-top:0.25rem">Your Phone Is the Controller</h1>
        </div>
        <form id="phone-join-form" style="display:flex;flex-direction:column;gap:0.95rem">
          <div class="phone-field">
            <label for="phone-room-input">Room Code</label>
            <input
              id="phone-room-input"
              class="phone-input code"
              type="text"
              maxlength="4"
              value="${esc(roomCode)}"
              placeholder="ABCD"
              autocapitalize="characters"
              spellcheck="false"
              required
            />
          </div>
          <div class="phone-field">
            <label for="phone-name-input">Your Nickname</label>
            <input
              id="phone-name-input"
              class="phone-input"
              type="text"
              maxlength="16"
              value="${esc(name)}"
              placeholder="e.g. Alex"
              autocomplete="nickname"
              required
            />
          </div>
          <div class="phone-field">
            <label>Pick Your Vibe</label>
            <div class="avatar-grid">${avatarsHtml}</div>
          </div>
          ${joinError ? `<p class="phone-error">${esc(joinError)}</p>` : ''}
          <button id="btn-phone-join" class="btn btn-primary btn-lg" type="submit">Join Game</button>
        </form>
      </section>
    `;

    renderBanner();

    const backBtn = shellEl.querySelector('#phone-back-home');
    const codeInput = shellEl.querySelector('#phone-room-input');
    const nameInput = shellEl.querySelector('#phone-name-input');
    const form = shellEl.querySelector('#phone-join-form');

    backBtn.addEventListener('click', () => onExit());
    codeInput.addEventListener('input', () => {
      codeInput.value = normalizeRoomCode(codeInput.value);
      roomCode = codeInput.value;
    });
    nameInput.addEventListener('input', () => {
      name = nameInput.value;
    });

    shellEl.querySelectorAll('[data-avatar-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        avatarId = btn.dataset.avatarId;
        shellEl.querySelectorAll('[data-avatar-id]').forEach((b) => {
          b.classList.toggle('selected', b.dataset.avatarId === avatarId);
        });
      });
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const c = normalizeRoomCode(codeInput.value);
      const n = nameInput.value.trim().slice(0, 16);
      if (c.length < 4) {
        joinError = 'Enter the 4-letter code shown on the TV.';
        renderJoinForm();
        return;
      }
      if (!n) {
        joinError = 'Pick a nickname first.';
        renderJoinForm();
        return;
      }
      roomCode = c;
      name = n;
      joinError = '';
      vibrate(25);
      startTransport(roomCode);
      const btn = shellEl.querySelector('#btn-phone-join');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Joining...';
      }
    });
  }

  function renderReactionBar() {
    return `
      <div class="reaction-bar" aria-label="Send reaction to TV">
        ${REACTION_EMOJIS.map(
          (emoji) => `<button class="reaction-btn" data-react="${emoji}" type="button">${emoji}</button>`
        ).join('')}
      </div>
    `;
  }

  function wireReactionBar() {
    shellEl.querySelectorAll('[data-react]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(15);
        send({ type: 'REACTION', emoji: btn.dataset.react });
      });
    });
  }

  function renderVipSection(me, s) {
    if (!me?.isVip) return '';
    if (s.phase === 'lobby') {
      const canStart = s.players.filter((p) => p.connected || p.isBot).length >= 2;
      return `
        <div class="vip-controls">
          <div class="phone-kicker" style="color:var(--accent-marigold)">★ You Are VIP Host</div>
          <button id="vip-start" class="btn btn-gold btn-lg" type="button" ${canStart ? '' : 'disabled'}>
            ${canStart ? 'Start Game' : 'Waiting for 2+ players'}
          </button>
        </div>
      `;
    }
    if (s.phase === 'finale') {
      return `
        <div class="vip-controls">
          <button id="vip-again" class="btn btn-gold btn-lg" type="button">Play Again</button>
        </div>
      `;
    }
    return `
      <div class="vip-controls">
        <button id="vip-advance" class="btn btn-surface btn-sm" type="button">VIP: Skip / Next →</button>
      </div>
    `;
  }

  function wireVip() {
    shellEl.querySelector('#vip-start')?.addEventListener('click', () => {
      vibrate(30);
      send({ type: 'START_GAME' });
    });
    shellEl.querySelector('#vip-advance')?.addEventListener('click', () => {
      vibrate(20);
      send({ type: 'ADVANCE' });
    });
    shellEl.querySelector('#vip-again')?.addEventListener('click', () => {
      vibrate(30);
      send({ type: 'PLAY_AGAIN' });
    });
  }

  function renderPhoneTimer() {
    return `
      <div class="phone-timer-row">
        <div class="phone-timer-track"><div class="phone-timer-fill" data-timer-bar style="width:100%"></div></div>
        <span class="phone-timer-text tabular" data-timer-text>--</span>
      </div>
    `;
  }

  function renderGameBody(s, me) {
    const rd = s.roundData;
    const mode = s.roundMode;

    if (s.phase === 'lobby') {
      return `
        <div class="waiting-box">
          <div class="phone-kicker">Room ${esc(s.roomCode)}</div>
          <strong>You’re In!</strong>
          <p class="phone-sub">Look at the TV — wait for everyone to join and start the chaos.</p>
          <p class="phone-sub" style="font-family:var(--font-mono);font-size:0.82rem">${s.players.length} players ready</p>
        </div>
      `;
    }

    if (s.phase === 'round_intro') {
      return `
        <div class="waiting-box">
          <div class="phone-kicker">Round ${s.roundIndex}</div>
          <strong>${esc(s.modeMeta?.title || '')}</strong>
          <p class="phone-sub">${esc(s.modeMeta?.rule || '')}</p>
        </div>
      `;
    }

    if (s.phase === 'leaderboard') {
      const rank = [...s.players].sort((a, b) => b.score - a.score).findIndex((p) => p.id === playerId) + 1;
      return `
        <div class="waiting-box">
          <div class="phone-kicker">Standings</div>
          <strong>You’re #${rank}</strong>
          <p class="phone-sub tabular">${me.score} pts${me.lastDelta ? ` (${me.lastDelta > 0 ? '+' : ''}${me.lastDelta} this round)` : ''}</p>
          <p class="phone-sub">Fire reactions below while the next round loads!</p>
        </div>
      `;
    }

    if (s.phase === 'finale') {
      const myPod = s.finale?.podium?.find((p) => p.id === playerId);
      return `
        <div class="waiting-box">
          <div class="phone-kicker" style="color:var(--accent-marigold)">Final Score</div>
          <strong>#${myPod?.rank || '-'} · ${myPod?.score ?? me.score} pts</strong>
          <p class="phone-sub">Check the TV for superlative awards!</p>
        </div>
      `;
    }

    if (s.phase === 'reveal') {
      return `
        <div class="waiting-box">
          <div class="phone-kicker">Look at the TV</div>
          <strong>${esc(s.modeMeta?.title || 'Reveal')}</strong>
          ${rd?.drinkCallout ? `<p class="phone-sub" style="color:var(--accent-marigold);font-weight:700">${esc(rd.drinkCallout)}</p>` : ''}
          <p class="phone-sub">React live using the emojis below.</p>
        </div>
      `;
    }

    // ── Playing Phases ──
    if (mode === 'most_likely') {
      if (rd.myVote) {
        const picked = s.players.find((p) => p.id === rd.myVote);
        return `
          ${renderPhoneTimer()}
          <div class="waiting-box">
            <div class="phone-kicker">Vote Locked</div>
            <strong>Voted ${esc(picked?.name || '')}</strong>
            <p class="phone-sub">Waiting for the rest of the room...</p>
          </div>
        `;
      }
      return `
        ${renderPhoneTimer()}
        <div class="phone-kicker">Most Likely To</div>
        <h2 class="phone-heading">${esc(rd.prompt)}</h2>
        <div class="vote-grid">
          ${s.players
            .filter((p) => p.connected || p.isBot)
            .map(
              (p) => `
            <button class="vote-btn" data-mlt-target="${esc(p.id)}" type="button">
              ${avatarHtml(p.avatarId, p.color)}
              <span>${esc(p.name)}</span>
            </button>`
            )
            .join('')}
        </div>
      `;
    }

    if (mode === 'hot_takes') {
      if (rd.myVote) {
        return `
          ${renderPhoneTimer()}
          <div class="waiting-box">
            <div class="phone-kicker">Locked In</div>
            <strong>${rd.myVote === 'agree' ? 'AGREE' : 'CALLS BS'}</strong>
            ${rd.myQuip ? `<p class="phone-sub">“${esc(rd.myQuip)}”</p>` : ''}
            <p class="phone-sub">Waiting for everyone else...</p>
          </div>
        `;
      }
      return `
        ${renderPhoneTimer()}
        <div class="phone-kicker">Hot Take</div>
        <h2 class="phone-heading">“${esc(rd.prompt)}”</h2>
        <div class="phone-field">
          <label for="ht-quip-input">Optional Anonymous Zinger</label>
          <textarea id="ht-quip-input" class="phone-textarea" maxlength="70" placeholder="Drop a savage one-liner (optional)...">${esc(hotTakeDraftQuip)}</textarea>
        </div>
        <div class="choice-row">
          <button class="big-choice-btn teal ${hotTakeDraftSide === 'agree' ? 'selected' : ''}" data-ht-side="agree" type="button">
            AGREE<span>Lock it in</span>
          </button>
          <button class="big-choice-btn crimson ${hotTakeDraftSide === 'bs' ? 'selected' : ''}" data-ht-side="bs" type="button">
            CALL BS<span>Lock it in</span>
          </button>
        </div>
      `;
    }

    if (mode === 'never_have_i_ever') {
      if (rd.myVote) {
        return `
          ${renderPhoneTimer()}
          <div class="waiting-box">
            <div class="phone-kicker">Confession Locked</div>
            <strong>${rd.myVote === 'guilty' ? 'Guilty As Hell' : 'Claiming Angel'}</strong>
            <p class="phone-sub">Watch the TV for the count...</p>
          </div>
        `;
      }
      return `
        ${renderPhoneTimer()}
        <div class="phone-kicker">Never Have I Ever</div>
        <h2 class="phone-heading">${esc(rd.prompt)}</h2>
        <div class="choice-stack">
          <button class="big-choice-btn crimson" data-nhie="guilty" type="button">
            I HAVE (GUILTY)<span>+100 · Lone guilty +250</span>
          </button>
          <button class="big-choice-btn teal" data-nhie="angel" type="button">
            NEVER (ANGEL)<span>Keep your halo clean</span>
          </button>
        </div>
      `;
    }

    if (mode === 'truth_or_dare') {
      const isHotSeat = rd.hotSeatId === playerId;
      const hotName = s.players.find((p) => p.id === rd.hotSeatId)?.name || 'Hot Seat';
      if (rd.subPhase === 'choose') {
        if (isHotSeat) {
          return `
            ${renderPhoneTimer()}
            <div class="phone-kicker" style="color:var(--accent-marigold)">★ You’re In The Hot Seat</div>
            <h2 class="phone-heading">Pick Your Poison</h2>
            <div class="choice-row">
              <button class="big-choice-btn teal" data-tod-choice="truth" type="button">TRUTH<span>Spill it</span></button>
              <button class="big-choice-btn crimson" data-tod-choice="dare" type="button">DARE<span>Send it</span></button>
            </div>
          `;
        }
        return `
          ${renderPhoneTimer()}
          <div class="phone-kicker">Place Your Bet (+100)</div>
          <h2 class="phone-heading">What will ${esc(hotName)} pick?</h2>
          ${
            rd.myBet
              ? `<p class="phone-sub" style="color:var(--accent-marigold);font-weight:700">Bet locked on ${rd.myBet.toUpperCase()}!</p>`
              : `<div class="choice-row">
                   <button class="big-choice-btn teal" data-tod-bet="truth" type="button">TRUTH</button>
                   <button class="big-choice-btn crimson" data-tod-bet="dare" type="button">DARE</button>
                 </div>`
          }
        `;
      }
      // Perform sub-phase
      if (isHotSeat) {
        return `
          ${renderPhoneTimer()}
          <div class="phone-kicker">${rd.choice === 'truth' ? 'Your Truth' : 'Your Dare'}</div>
          <h2 class="phone-heading">${esc(rd.prompt)}</h2>
          <p class="phone-sub">Perform it for the room! They vote Legend (+300) or Chicken (−100).</p>
        `;
      }
      if (rd.myVerdict) {
        return `
          ${renderPhoneTimer()}
          <div class="waiting-box">
            <div class="phone-kicker">Verdict Sent</div>
            <strong>Voted ${rd.myVerdict.toUpperCase()}</strong>
            <p class="phone-sub">Waiting for the rest of the judges...</p>
          </div>
        `;
      }
      return `
        ${renderPhoneTimer()}
        <div class="phone-kicker">Judge ${esc(hotName)}</div>
        <h2 class="phone-heading">${esc(rd.prompt)}</h2>
        <div class="choice-row">
          <button class="big-choice-btn gold" data-tod-verdict="legend" type="button">LEGEND<span>They nailed it</span></button>
          <button class="big-choice-btn crimson" data-tod-verdict="chicken" type="button">CHICKEN<span>Bailed out</span></button>
        </div>
      `;
    }

    if (mode === 'fast_categories') {
      const isHolder = rd.holderId === playerId;
      const holder = s.players.find((p) => p.id === rd.holderId);
      if (isHolder) {
        return `
          <div class="phone-kicker" style="color:var(--accent-crimson)">YOU HAVE THE BOMB!</div>
          <h2 class="phone-heading">${esc(rd.category)}</h2>
          ${
            rd.bsCalled
              ? `<button id="btn-clear-bs" class="bomb-pass-btn bs-blocked" type="button">BS CALLED!<span>Say another &amp; tap to clear</span></button>`
              : `<button id="btn-pass-bomb" class="bomb-pass-btn" type="button">PASS IT!<span>Say one out loud first (+75)</span></button>`
          }
        `;
      }
      const alreadyCalled = rd.bsVoterIds.includes(playerId);
      return `
        <div class="phone-kicker">Category</div>
        <h2 class="phone-heading">${esc(rd.category)}</h2>
        <p class="phone-sub">Bomb is with <strong>${esc(holder?.name || '?')}</strong>. Did they choke or say something weak?</p>
        <button id="btn-call-bs" class="big-choice-btn crimson" type="button" ${alreadyCalled ? 'disabled' : ''}>
          ${alreadyCalled ? 'BS VOTE SENT' : 'CALL BS!'}
          <span>${rd.bsVoterIds.length} / ${rd.bsThreshold} needed</span>
        </button>
      `;
    }

    return '';
  }

  function wireGameBody(s) {
    shellEl.querySelectorAll('[data-mlt-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(25);
        send({ type: 'MLT_VOTE', targetId: btn.dataset.mltTarget });
      });
    });

    const quipInput = shellEl.querySelector('#ht-quip-input');
    if (quipInput) {
      quipInput.addEventListener('input', () => {
        hotTakeDraftQuip = quipInput.value;
      });
    }
    shellEl.querySelectorAll('[data-ht-side]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(25);
        hotTakeDraftSide = btn.dataset.htSide;
        send({
          type: 'HOT_TAKE',
          side: hotTakeDraftSide,
          quip: quipInput ? quipInput.value : hotTakeDraftQuip
        });
      });
    });

    shellEl.querySelectorAll('[data-nhie]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(25);
        send({ type: 'NHIE', choice: btn.dataset.nhie });
      });
    });

    shellEl.querySelectorAll('[data-tod-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(30);
        send({ type: 'TOD_CHOICE', choice: btn.dataset.todChoice });
      });
    });
    shellEl.querySelectorAll('[data-tod-bet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(20);
        send({ type: 'TOD_BET', bet: btn.dataset.todBet });
      });
    });
    shellEl.querySelectorAll('[data-tod-verdict]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vibrate(25);
        send({ type: 'TOD_VERDICT', verdict: btn.dataset.todVerdict });
      });
    });

    shellEl.querySelector('#btn-pass-bomb')?.addEventListener('click', () => {
      vibrate(40);
      send({ type: 'BOMB_PASS' });
    });
    shellEl.querySelector('#btn-clear-bs')?.addEventListener('click', () => {
      vibrate(25);
      send({ type: 'BOMB_CLEAR_BS' });
    });
    shellEl.querySelector('#btn-call-bs')?.addEventListener('click', () => {
      vibrate(30);
      send({ type: 'BOMB_BS' });
    });
  }

  function render(force = false) {
    if (!joined || !gameState) {
      if (force || !shellEl.querySelector('#phone-join-form')) {
        renderJoinForm();
      }
      return;
    }

    const s = gameState;
    const me = getMe();
    if (!me) {
      joined = false;
      renderJoinForm();
      return;
    }

    if (s.roundIndex !== hotTakeRoundSeen) {
      hotTakeRoundSeen = s.roundIndex;
      hotTakeDraftSide = null;
      hotTakeDraftQuip = '';
    }

    document.documentElement.style.setProperty('--mode-accent', s.modeMeta?.accent || '#E63946');

    // Anti-flicker structural key: excludes ticking timers & other players' vote counts while typing
    const key = JSON.stringify({
      phase: s.phase,
      round: s.roundIndex,
      mode: s.roundMode,
      sub: s.roundData?.subPhase,
      myVote: s.roundData?.myVote,
      myBet: s.roundData?.myBet,
      myVerdict: s.roundData?.myVerdict,
      holder: s.roundData?.holderId,
      bsCalled: s.roundData?.bsCalled,
      bsVoters: s.roundMode === 'fast_categories' ? s.roundData?.bsVoterIds?.length : 0,
      isVip: me.isVip,
      playersCount: s.phase === 'lobby' ? s.players.length : 0
    });

    // Update topbar score lightly without rebuilding body if structural key matches
    if (!force && key === lastStructuralKey) {
      const scoreEl = shellEl.querySelector('#phone-my-score');
      if (scoreEl) scoreEl.textContent = `${me.score} pts`;
      updateTimerDom();
      return;
    }
    lastStructuralKey = key;

    if (s.phase === 'playing' && s.roundMode === 'fast_categories' && s.roundData?.holderId === playerId) {
      vibrate([40, 40, 40]);
    }

    shellEl.innerHTML = `
      <header class="phone-topbar">
        <div class="phone-me">
          ${avatarHtml(me.avatarId, me.color)}
          <span class="phone-me-name">${esc(me.name)}${me.isVip ? ' ★' : ''}</span>
        </div>
        <span id="phone-my-score" class="phone-score tabular">${me.score} pts</span>
      </header>
      <div id="phone-conn-banner" class="phone-banner" style="display:none"></div>
      <section class="panel phone-card pop-in">
        ${renderGameBody(s, me)}
        ${renderVipSection(me, s)}
      </section>
      ${renderReactionBar()}
    `;

    renderBanner();
    wireGameBody(s);
    wireVip();
    wireReactionBar();
    updateTimerDom();
  }

  function updateTimerDom() {
    if (!gameState?.phaseEndsAt) return;
    const textEl = shellEl.querySelector('[data-timer-text]');
    const barEl = shellEl.querySelector('[data-timer-bar]');
    if (!textEl && !barEl) return;
    const offset = gameState.serverNow ? gameState.serverNow - Date.now() : 0;
    const remMs = Math.max(0, gameState.phaseEndsAt - (Date.now() + offset));
    const remSec = Math.ceil(remMs / 1000);
    if (textEl) textEl.textContent = String(remSec);
    if (barEl) {
      barEl.style.width = `${Math.max(0, Math.min(100, (remMs / 24000) * 100))}%`;
    }
  }

  const timerLoop = setInterval(updateTimerDom, 250);
  renderJoinForm();

  return () => {
    clearInterval(timerLoop);
    if (transport) transport.destroy();
  };
}
