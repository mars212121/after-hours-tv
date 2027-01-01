import { MODE_META, MODE_ORDER } from '../data/prompts.js';
import { normalizeRoomCode } from '../net/protocol.js';

export function mountLandingView(root, { onHost, onJoin }) {
  const modeItems = MODE_ORDER.map((id) => {
    const m = MODE_META[id];
    return `<li><span class="mode-swatch" style="background-color:${m.accent}"></span>${m.title}</li>`;
  }).join('');

  root.innerHTML = `
    <main class="landing">
      <header class="landing-nav">
        <div class="brand-mark">
          <span class="brand-dot" aria-hidden="true"></span>
          <span>AFTER HOURS</span>
        </div>
        <span class="rating-stamp">18+ UNFILTERED</span>
      </header>

      <section class="landing-hero">
        <div>
          <div class="hero-eyebrow">Party Mix Showdown · TV + Phones</div>
          <h1 class="hero-title">AFTER<br />HOURS</h1>
          <p class="hero-subtitle">
            Put this screen on your TV, hand everyone a room code, and survive five rotating rounds of roasts, hot takes, bad confessions, dares, and a ticking bomb.
          </p>
          <ul class="hero-modes" aria-label="Game modes">${modeItems}</ul>
          <div class="hero-actions">
            <button id="btn-host-tv" class="btn btn-primary btn-lg" type="button">
              Host on TV
            </button>
            <a href="#join-section" id="btn-scroll-join" class="btn btn-surface btn-lg" style="text-decoration:none">
              Join on Phone
            </a>
          </div>
        </div>

        <aside id="join-section" class="panel join-card">
          <h2>Got a Room Code?</h2>
          <p class="join-card-desc">
            Open the game on your TV first, then punch in the 4-letter code shown in the corner — or scan the TV QR code with your phone camera.
          </p>
          <form id="landing-join-form" class="code-form" autocomplete="off">
            <label for="landing-room-code" style="position:absolute;left:-9999px">Room code</label>
            <input
              id="landing-room-code"
              class="code-input"
              type="text"
              inputmode="text"
              maxlength="4"
              placeholder="ABCD"
              autocapitalize="characters"
              spellcheck="false"
            />
            <button id="btn-landing-join" class="btn btn-gold btn-lg" type="submit">
              Enter Room
            </button>
          </form>
        </aside>
      </section>

      <footer class="landing-footer">
        <div class="how-step">
          <span class="how-num">01</span>
          <div>
            <strong>Host on the Big Screen</strong>
            <span>Open on your TV browser, Chromecast, or HDMI laptop. Zero accounts required.</span>
          </div>
        </div>
        <div class="how-step">
          <span class="how-num">02</span>
          <div>
            <strong>Phones Are Controllers</strong>
            <span>Scan the QR code to join. First player gets VIP controls to start &amp; skip rounds.</span>
          </div>
        </div>
        <div class="how-step">
          <span class="how-num">03</span>
          <div>
            <strong>No Filter Required</strong>
            <span>All 5 rounds cranked to full R-rated chaos with an optional drinking-rules toggle.</span>
          </div>
        </div>
      </footer>
    </main>
  `;

  const hostBtn = root.querySelector('#btn-host-tv');
  const form = root.querySelector('#landing-join-form');
  const codeInput = root.querySelector('#landing-room-code');

  hostBtn.addEventListener('click', () => onHost());

  codeInput.addEventListener('input', () => {
    codeInput.value = normalizeRoomCode(codeInput.value);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normalizeRoomCode(codeInput.value);
    if (code.length < 4) {
      codeInput.focus();
      return;
    }
    onJoin(code);
  });

  return () => {};
}
