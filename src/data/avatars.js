// 16 distinct high-contrast adult-party persona badges (custom inline SVG icons)
// Warm editorial palette — strictly zero purple/violet tones.

export const AVATARS = [
  {
    id: 'martini',
    label: 'Dirty Martini',
    color: '#E63946',
    svg: '<path d="M5 6h14l-7 8.5L5 6zm7 8.5V20m-4 0h8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="13.5" cy="9.5" r="1.4" fill="currentColor"/>'
  },
  {
    id: 'flame',
    label: 'Hot Mess',
    color: '#FF6B35',
    svg: '<path d="M12 3c2.5 3.2 5 5.6 5 9.5A5 5 0 1 1 7 12.5c0-1.9.9-3.6 2-5 .2 1.6 1 2.5 1.8 2.8-.2-2.6.5-5.1 1.2-7.3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'crown',
    label: 'Main Character',
    color: '#FFB703',
    svg: '<path d="M4 18L3 8l5 4 4-6 4 6 5-4-1 10H4Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><path d="M5 21h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
  },
  {
    id: 'horns',
    label: 'Menace',
    color: '#D62828',
    svg: '<circle cx="12" cy="14" r="6" stroke="currentColor" stroke-width="2" fill="none"/><path d="M7.5 9.5 5 4.5l4.2 3.2M16.5 9.5 19 4.5l-4.2 3.2M9.5 13h.01M14.5 13h.01M9.5 16.5c1.5 1.2 3.5 1.2 5 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'dice',
    label: 'High Roller',
    color: '#2EC4B6',
    svg: '<rect x="4.5" y="4.5" width="15" height="15" rx="3" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/>'
  },
  {
    id: 'shades',
    label: 'Unbothered',
    color: '#F4A261',
    svg: '<path d="M3 10h18M4.5 10l1 5a2 2 0 0 0 2 1.6h1.3a2 2 0 0 0 2-1.6l.6-3h1.2l.6 3a2 2 0 0 0 2 1.6h1.3a2 2 0 0 0 2-1.6l1-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'lips',
    label: 'Smooth Talker',
    color: '#FF5C77',
    svg: '<path d="M3 12c2.5-3 5-4 7-2.2 1.2 1.1 2.8 1.1 4 0C16 8 18.5 9 21 12c-2.8 3.5-6 5-9 5s-6.2-1.5-9-5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><path d="M6.5 12h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'
  },
  {
    id: 'skull',
    label: 'Dead Inside',
    color: '#B5E48C',
    svg: '<path d="M12 4a7 7 0 0 0-7 7c0 2.6 1.4 4.8 3.5 6v2.5h7V17c2.1-1.2 3.5-3.4 3.5-6a7 7 0 0 0-7-7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><circle cx="9.5" cy="11.5" r="1.4" fill="currentColor"/><circle cx="14.5" cy="11.5" r="1.4" fill="currentColor"/><path d="M12 14.5v1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
  },
  {
    id: 'lightning',
    label: 'Chaos Agent',
    color: '#E9C46A',
    svg: '<path d="M13 3L5 14h6l-1 7 9-11h-6l0-7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'bomb',
    label: 'Ticking Bomb',
    color: '#FF4D4D',
    svg: '<circle cx="11" cy="14" r="6" stroke="currentColor" stroke-width="2" fill="none"/><path d="M15.2 9.8 18 7m0-3v1.5m3 1.5h-1.5m-1.5 1.5 1 1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
  },
  {
    id: 'flag',
    label: 'Red Flag',
    color: '#C1121F',
    svg: '<path d="M6 21V4m0 1h12l-2.8 4L18 13H6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'champagne',
    label: 'Poppin Off',
    color: '#76C893',
    svg: '<path d="M7 10l4 10m6-10-4 10M8.5 4h3l1 5.5a2 2 0 0 1-4 0L8.5 4Zm5 0h3l-1 5.5a2 2 0 0 1-4 0l2-5.5Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'mic',
    label: 'Instigator',
    color: '#4EA8DE',
    svg: '<rect x="9" y="3.5" width="6" height="10.5" rx="3" stroke="currentColor" stroke-width="2" fill="none"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-3.5 0h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
  },
  {
    id: 'spade',
    label: 'Wildcard',
    color: '#D4A373',
    svg: '<path d="M12 3.5S5.5 9.6 5.5 13.5a3.5 3.5 0 0 0 5.6 2.8L10 20.5h4l-1.1-4.2a3.5 3.5 0 0 0 5.6-2.8C18.5 9.6 12 3.5 12 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/>'
  },
  {
    id: 'eye',
    label: 'Receipts',
    color: '#52B788',
    svg: '<path d="M2.5 12S6.5 6.5 12 6.5 21.5 12 21.5 12 17.5 17.5 12 17.5 2.5 12 2.5 12Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/><circle cx="12" cy="12" r="2.7" stroke="currentColor" stroke-width="2" fill="none"/>'
  },
  {
    id: 'star',
    label: 'Night Owl',
    color: '#E07A5F',
    svg: '<path d="M12 3l2.6 5.5L21 9.4l-4.5 4.2 1.1 6.1L12 16.8l-5.6 2.9 1.1-6.1L3 9.4l6.4-.9L12 3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/>'
  }
];

export function getAvatar(id) {
  return AVATARS.find((a) => a.id === id) || AVATARS[0];
}

export function renderAvatarSvg(id, className = '') {
  const avatar = getAvatar(id);
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${avatar.svg}</svg>`;
}
