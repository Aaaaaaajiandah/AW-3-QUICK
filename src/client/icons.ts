const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  previous: '<path d="m14 5-7 7 7 7"/>',
  next: '<path d="m10 5 7 7-7 7"/>',
  search: '<circle cx="10.7" cy="10.7" r="5.7"/><path d="m15 15 4.5 4.5"/>',
  treasury: '<rect x="4" y="6" width="16" height="13" rx="2"/><path d="M4 9h16m-5 5h2M6 6l10-2"/>',
  income: '<path d="M4 18h16M7 15v-4m5 4V8m5 7V4"/>',
  orders: '<rect x="6" y="5" width="12" height="15" rx="2"/><path d="M9 5V3h6v2m-6 6h6m-6 4h6"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2 6m-2-11v5h5"/>',
  flag: '<path d="M6 21V4m0 1c4-4 8 4 13 0v10c-5 4-9-4-13 0"/>',
  soldiers: '<circle cx="12" cy="8" r="3"/><path d="M6 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M8 8h8"/>',
  tanks: '<path d="M5 12h14l2 3v3H3v-3l2-3zm3 0V8h7v4m0-3h6M7 15h.1m4.9 0h.1m4.9 0h.1"/>',
  artillery: '<circle cx="8" cy="16" r="4"/><path d="m8 12 11-7 2 3-10 7m1 2 7 3H9"/>',
  industry: '<path d="M4 20V9l6 4V9l6 4V5h4v15zM8 17h1m4 0h1m3 0h1"/>',
  fighter: '<path d="M12 3v17m-1-9-7 4v-3l8-5 8 5v3l-7-4m-4 7 3-2 3 2"/>',
  ac130: '<path d="M12 3v17M4 12l8-4 8 4M5 14h14M8 11v6m8-6v6m-7 2 3-2 3 2"/>',
  aaa: '<path d="M3 19h18m-14 0v-3h10v3M9 16l9-11m-5 9 8-9"/>',
  shelter: '<path d="M3 19h18M5 19v-8l7-6 7 6v8m-10 0v-6h6v6"/>',
  hyperloop: '<path d="M3 8h18v8H3zM7 12h10M5 19h14"/>',
  railgun: '<path d="M3 19h18m-15 0 3-7h5l-1 7m-3-7 9-7m-6 7 8-6"/>',
  destroyers: '<path d="M3 14h18l-3 5H7zm5 0V9h8v5m-5-5V6"/>',
  submarines: '<path d="M4 14h16l2 2-2 3H4l-2-3zm5 0v-4h6v4m-3-4V7h4"/>',
  battleship: '<path d="M2 14h20l-4 5H6zm6 0V9h8v5m-4-5V6m4 5 5-2M8 11l-5-2"/>',
  nuke: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="m11 7-1-4a9 9 0 0 1 4 0l-1 4m3 7 4 2a9 9 0 0 1-2 3l-3-3m-6 0-3 3a9 9 0 0 1-2-3l4-2"/>',
  icbm: '<path d="M8 18c-3-6 0-11 6-14l6 1-1 6c-3 6-8 9-14 6l3 1Zm6-12 4 4M8 15l-3 3m1-7-3 1 1 5m9 0-3 4 5-1" /><circle cx="13.5" cy="10.5" r="1.5"/>',
  europePass: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18m4-14h4m-4 4h4m-4 4 2 2 3-4"/>',
  commander: '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 5V2m6 3V2M9 22v-3m6 3v-3M5 9H2m3 6H2m20-6h-3m3 6h-3M9 14l3-5 3 5"/>',
  revive: '<path d="M5 13a7 7 0 0 1 12-6l2 2m0-5v5h-5M19 13a7 7 0 0 1-12 4l-2-2m0 5v-5h5m2-7v8m-4-4h8"/>',
  orbital: '<path d="M10 7h4v10h-4zm-7 2h5v6H3zm13 0h5v6h-5zM8 12h2m4 0h2m-5 8h2m-1-3v3M12 4v3"/>',
  interceptor: '<path d="M12 3c2 3 4 6 4 9l-4 5-4-5c0-3 2-6 4-9Zm-4 7-4 5 4-1m8-4 4 5-4-1m-6 4-1 3m5-3 1 3"/>',
  flatMap: '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zm6-2v14m6-12v14"/>',
  globe: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="4" ry="8"/><path d="M4 12h16"/>',
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>',
  sound: '<path d="M3 9v6h4l5 4V5L7 9H3zm12 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  mute: '<path d="M3 9v6h4l5 4V5L7 9H3zm12 1 5 5m0-5-5 5"/>',
} as const;

export const iconPaths = paths;

export function icon(name: keyof typeof paths) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}
