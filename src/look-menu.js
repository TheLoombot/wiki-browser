// The look menu (the sliders button in the category bar): a compact panel in the middle of the
// screen to try looks (a palette and fonts, each name shown in its font), how the card on screen sets its captions and
// title, caption speed, and two switches. One tab at a time keeps it short enough to sit between
// the title (top) and the captions (low), and every choice applies at once with the page behind
// undimmed. Tap outside or press Esc to close.
import { THEMES, PACES, look, setLook } from './look-settings.js';

const CAPTION_MODES = [
  ['auto', 'Auto'],
  ['whole', 'Whole'],
  ['boxes', 'Words'],
  ['lines', 'Word lines'],
  ['outline', 'Outlined'],
];
const CAPTION_NAMES = { whole: 'whole', boxes: 'words', lines: 'word lines', outline: 'outlined' };
const TITLE_STYLES = [
  ['auto', 'Auto'],
  ['classic', 'Classic'], // photo cards only
  ['poster', 'Poster'],
  ['index', 'Index'],
  ['stacked', 'Stacked'],
  ['marker', 'Marker'],
];
const TABS = [
  ['palette', 'Look'],
  ['captions', 'Captions'],
  ['title', 'Title'],
  ['more', 'More'],
];

export class LookMenu {
  // getView(): the feed view of the column on screen.
  constructor({ stage, getView }) {
    this.stage = stage;
    this.getView = getView;
    this.tab = 'palette';
    this.el = null;
    this.scrim = null;
    this.close = this.close.bind(this);
    this.onKey = (e) => {
      if (e.key === 'Escape') this.close();
    };
  }

  get isOpen() {
    return Boolean(this.el);
  }

  toggle() {
    if (this.isOpen) {
      this.close();
      return;
    }
    // A clear scrim: it only catches the tap that closes the menu.
    this.scrim = document.createElement('div');
    this.scrim.className = 'menu-scrim look-scrim';
    this.scrim.addEventListener('click', this.close);
    this.el = document.createElement('div');
    this.el.className = 'cat-menu from-bar look-menu';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Look');
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
    this.render();
    this.stage.append(this.scrim, this.el);
    document.addEventListener('keydown', this.onKey);
  }

  close() {
    if (!this.el) return;
    this.el.remove();
    this.scrim.remove();
    this.el = null;
    this.scrim = null;
    document.removeEventListener('keydown', this.onKey);
  }

  // Rebuilt after every choice so the pressed states are right. Chips are laid on a fixed grid
  // with fixed labels, so nothing moves or resizes when one is chosen.
  render() {
    const info = this.getView()?.lookInfo?.() ?? null;
    const tabs = document.createElement('div');
    tabs.className = 'look-tabs';
    tabs.setAttribute('role', 'tablist');
    for (const [id, name] of TABS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'look-tab';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(this.tab === id));
      b.textContent = name;
      b.addEventListener('click', () => {
        this.tab = id;
        this.render();
      });
      tabs.append(b);
    }
    this.el.replaceChildren(tabs, ...this.content(info));
  }

  content(info) {
    if (this.tab === 'palette') {
      return [chips(THEMES.map((t) => chip(t.name, look.theme === t.id, () => this.set({ theme: t.id }), t.swatches, t.font)), 3)];
    }
    if (this.tab === 'more') {
      return [
        this.row('Speed', PACES.map((p) => chip(p.name, look.pace === p.id, () => this.set({ pace: p.id }))), 3),
        this.row('Photos', [
          chip('Moving', look.motion !== 'off', () => this.set({ motion: 'on' })),
          chip('Still', look.motion === 'off', () => this.set({ motion: 'off' })),
        ], 3),
        this.row('Captions', [
          chip('On', look.captions !== 'off', () => this.set({ captions: 'on' })),
          chip('Off', look.captions === 'off', () => this.set({ captions: 'off' })),
        ], 3),
      ];
    }
    if (!info) return [note('No card on screen.')];
    if (this.tab === 'captions') {
      return [
        note(`${info.title} · auto is ${CAPTION_NAMES[info.autoCaption] ?? info.autoCaption}`),
        chips(CAPTION_MODES.map(([id, name]) => chip(name, info.caption === id, () => this.card({ caption: id }))), 3),
      ];
    }
    const styles = TITLE_STYLES.filter(([id]) => id !== 'classic' || info.hasImage);
    return [
      note(`${info.title} · auto is ${info.autoTitle}`),
      chips(styles.map(([id, name]) => chip(name, info.titleStyle === id, () => this.card({ title: id }))), 3),
    ];
  }

  // A label and its chips side by side.
  row(label, items, cols) {
    const wrap = document.createElement('div');
    wrap.className = 'look-row';
    const name = document.createElement('span');
    name.className = 'look-label';
    name.textContent = label;
    wrap.append(name, chips(items, cols));
    return wrap;
  }

  set(patch) {
    setLook(patch);
    this.render();
  }

  card(patch) {
    this.getView()?.setCardLook?.(patch);
    this.render();
  }
}

function note(text) {
  const p = document.createElement('p');
  p.className = 'look-note';
  p.textContent = text;
  return p;
}

function chips(items, cols) {
  const grid = document.createElement('div');
  grid.className = 'look-chips';
  grid.style.setProperty('--cols', String(cols));
  grid.append(...items);
  return grid;
}

// swatches: optional colour dots above the name; font: the name is set in it, as an example.
function chip(label, pressed, onClick, swatches = [], font = null) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = swatches.length ? 'look-chip swatch' : 'look-chip';
  b.setAttribute('aria-pressed', String(pressed));
  if (swatches.length) {
    const dots = document.createElement('span');
    dots.className = 'look-swatches';
    dots.setAttribute('aria-hidden', 'true');
    for (const color of swatches) {
      const dot = document.createElement('i');
      dot.style.background = color;
      dots.append(dot);
    }
    b.append(dots);
  }
  const name = document.createElement('span');
  name.textContent = label;
  if (font) name.style.fontFamily = font;
  b.append(name);
  b.addEventListener('click', onClick);
  return b;
}
