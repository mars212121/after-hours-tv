import './styles/tokens.css';
import './styles/base.css';
import './styles/tv.css';
import './styles/phone.css';

import { mountLandingView } from './ui/landingView.js';
import { mountTvView } from './ui/tvView.js';
import { mountPhoneView } from './ui/phoneView.js';
import { normalizeRoomCode } from './net/protocol.js';

const appEl = document.getElementById('app');
let cleanupCurrent = null;

function setView(renderFn) {
  if (cleanupCurrent) {
    cleanupCurrent();
    cleanupCurrent = null;
  }
  cleanupCurrent = renderFn();
}

function goHome() {
  const url = new URL(window.location.href);
  url.search = '';
  window.history.replaceState({}, '', url.toString());
  setView(() =>
    mountLandingView(appEl, {
      onHost: () => goHost(),
      onJoin: (code) => goPhone(code)
    })
  );
}

function goHost() {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('mode', 'host');
  window.history.replaceState({}, '', url.toString());
  setView(() => mountTvView(appEl, { onExit: goHome }));
}

function goPhone(code) {
  const clean = normalizeRoomCode(code);
  const url = new URL(window.location.href);
  url.search = '';
  if (clean) url.searchParams.set('room', clean);
  window.history.replaceState({}, '', url.toString());
  setView(() => mountPhoneView(appEl, { initialRoomCode: clean, onExit: goHome }));
}

// Route on initial load
const params = new URLSearchParams(window.location.search);
const roomParam = normalizeRoomCode(params.get('room'));
const modeParam = params.get('mode');

if (roomParam) {
  goPhone(roomParam);
} else if (modeParam === 'host') {
  goHost();
} else {
  goHome();
}
