// The look menu's settings (the icon in the category bar): a colour palette, caption speed, and
// two on/off switches. Kept in this browser (localStorage) and applied on load. Palettes are CSS
// (html[data-theme] in styles.css); this module only picks one.
import { setPace } from './captions.js';

const KEY = 'wiki-cards-look';

// swatches: one dot per tone, and font: the look's title and caption font, both for the menu (keep
// in step with styles.css; null is the app's own font).
export const THEMES = [
  { id: 'default', name: 'Default', swatches: ['#ffe74c', '#ff5964', '#ffffff', '#6bf178', '#35a7ff'], font: null },
  { id: 'cabinet', name: 'Cabinet', swatches: ['#7b1e2f', '#8f6a1e', '#1e4d40', '#23305a', '#4a2a52'], font: 'Baskerville, "Baskerville Old Face", "Hoefler Text", Georgia, serif' },
  { id: 'viewmaster', name: 'View-Master', swatches: ['#ffc20e', '#ff5a36', '#fff4d6', '#19c3b1', '#2f6bff'], font: 'Futura, "Avenir Next", "Century Gothic", "Trebuchet MS", sans-serif' },
  { id: 'splitflap', name: 'Split-flap', swatches: ['#ffb000', '#2b2b2e', '#3c3c41', '#8a1c14', '#14423a'], font: 'Menlo, "SF Mono", "Courier New", monospace' },
  { id: 'polaroid', name: 'Polaroid', swatches: ['#ffe9a0', '#e6a9b8', '#fdfbf7', '#a8c9a3', '#a9cce3'], font: '"Bradley Hand", "Marker Felt", "Segoe Print", "Comic Sans MS", cursive' },
];
// value scales every caption timing (captions.js): 1.1 is the pacing we shipped.
export const PACES = [
  { id: 'fast', name: 'Faster', value: 0.9 },
  { id: 'normal', name: 'Normal', value: 1.1 },
  { id: 'slow', name: 'Slower', value: 1.4 },
];

const DEFAULTS = { theme: 'default', pace: 'normal', motion: 'on', captions: 'on' };
const listeners = new Set();

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

// The current settings; read it, change it through setLook.
export const look = load();

function apply() {
  const root = document.documentElement;
  if (!THEMES.some((t) => t.id === look.theme)) look.theme = DEFAULTS.theme;
  if (look.theme === 'default') delete root.dataset.theme;
  else root.dataset.theme = look.theme;
  root.dataset.motion = look.motion === 'off' ? 'still' : 'moving';
  setPace((PACES.find((p) => p.id === look.pace) ?? PACES[1]).value);
}

export function setLook(patch) {
  Object.assign(look, patch);
  apply();
  try {
    localStorage.setItem(KEY, JSON.stringify(look));
  } catch {
    // Private mode or a full store: the setting just lasts until the page is closed.
  }
  for (const listener of listeners) listener(patch);
}

export function onLookChange(listener) {
  listeners.add(listener);
}

apply();
