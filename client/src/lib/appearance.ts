/** Per-device look and feel. Everything is applied as CSS variables and data attributes on <html>. */
export interface Appearance {
  mode: 'dark' | 'light';
  background: number; // hue 0-359
  saturation: number; // 0 = grey, 60 = vivid
  accent: number;     // hue 0-359
  textSize: 14 | 16 | 18;
  density: 'cozy' | 'compact';
}

export const DEFAULTS: Appearance = { mode: 'dark', background: 218, saturation: 48, accent: 199, textSize: 16, density: 'cozy' };

export const BACKGROUNDS = [
  { name: 'Blue', background: 218, saturation: 48 },
  { name: 'Indigo', background: 242, saturation: 40 },
  { name: 'Teal', background: 188, saturation: 45 },
  { name: 'Plum', background: 285, saturation: 30 },
  { name: 'Graphite', background: 218, saturation: 10 },
];
export const ACCENTS = [
  { name: 'Sky', hue: 199 }, { name: 'Teal', hue: 170 }, { name: 'Violet', hue: 262 },
  { name: 'Pink', hue: 330 }, { name: 'Amber', hue: 38 }, { name: 'Green', hue: 140 },
];

const KEY = 'appearance';

export function loadAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULTS, ...saved };
  } catch {
    return DEFAULTS; // blocked storage or corrupt value
  }
}

export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  root.dataset.theme = a.mode;
  root.dataset.density = a.density;
  root.style.setProperty('--bg-h', String(a.background));
  root.style.setProperty('--bg-s', `${a.saturation}%`);
  root.style.setProperty('--accent-h', String(a.accent));
  root.style.fontSize = `${a.textSize}px`;
  try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* private mode */ }
}
