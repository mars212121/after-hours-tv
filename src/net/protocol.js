export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PEER_PREFIX = 'afterhours-tv-v1-';
export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' }
];

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

export function normalizeRoomCode(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, '')
    .slice(0, 4);
}

export function makePlayerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'p-' + crypto.randomUUID().slice(0, 12);
  }
  return 'p-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function buildJoinUrl(roomCode, baseUrl = null) {
  const base =
    baseUrl ||
    (typeof window !== 'undefined'
      ? window.location.origin + window.location.pathname
      : 'https://mars212121.github.io/after-hours-tv/');
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export async function probeLanServer(timeoutMs = 1200) {
  if (typeof fetch !== 'function') return null;
  if (typeof window !== 'undefined' && /\.github\.io$/i.test(window.location.hostname)) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('./api/lan-info', {
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = await res.json();
    if (data && data.mode === 'lan') return data;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const SESSION_KEY_PREFIX = 'afterhours_session_';

export function saveSession(roomCode, session) {
  try {
    localStorage.setItem(SESSION_KEY_PREFIX + roomCode, JSON.stringify(session));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function loadSession(roomCode) {
  try {
    const raw = localStorage.getItem(SESSION_KEY_PREFIX + roomCode);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.playerId) return parsed;
  } catch {
    // Ignore malformed storage
  }
  return null;
}

export function saveLastProfile({ name, avatarId }) {
  try {
    localStorage.setItem('afterhours_last_profile', JSON.stringify({ name, avatarId }));
  } catch {
    // Ignore
  }
}

export function loadLastProfile() {
  try {
    const raw = localStorage.getItem('afterhours_last_profile');
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore
  }
  return { name: '', avatarId: null };
}
