// TikTok-style captions: the start of a page's intro, shown one or two lines at a time.

const MAX_CHARS = 56; // about two to three lines in the card column
const SOFT_BREAK_CHARS = 30; // break after a comma or full stop once a caption is this long

// Split text into short captions. Parentheses (pronunciations, dates) are dropped to read well.
export function chunkCaptions(text) {
  const words = text
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const chunks = [];
  let line = '';
  for (const word of words) {
    if (line && line.length + 1 + word.length > MAX_CHARS) {
      chunks.push(line);
      line = '';
    }
    line = line ? `${line} ${word}` : word;
    if (line.length >= SOFT_BREAK_CHARS && /[.,;:!?]$/.test(word)) {
      chunks.push(line);
      line = '';
    }
  }
  if (line) chunks.push(line);
  return chunks;
}

const RESTART_MS = 1200; // blank pause before the captions loop

// Reading time for one caption.
export const captionMs = (caption) => Math.max(1600, caption.split(' ').length * 380);

// Plays captions into one element at a time. canRun() says whether to advance (false while
// an article or the panel covers the card); hold(true) pauses, e.g. while a finger is down.
export class CaptionPlayer {
  constructor(canRun) {
    this.canRun = canRun;
    this.token = 0;
    this.timer = null;
    this.held = false;
    this.el = null;
  }

  play(el, chunks) {
    this.stop();
    if (!chunks.length) return;
    this.el = el;
    const verb = window.matchMedia?.('(pointer: coarse)').matches ? 'tap' : 'click';
    this.step(this.token, [...chunks, `(${verb} to read more)`], 0);
  }

  hold(held) {
    this.held = held;
  }

  stop() {
    this.token++;
    clearTimeout(this.timer);
    if (this.el) this.show('');
    this.el = null;
  }

  step(token, chunks, i) {
    if (token !== this.token) return;
    if (!this.canRun() || this.held) {
      this.timer = setTimeout(() => this.step(token, chunks, i), 250);
      return;
    }
    if (i >= chunks.length) {
      // Start over after a short blank, until the card changes.
      this.show('');
      this.timer = setTimeout(() => this.step(token, chunks, 0), RESTART_MS);
      return;
    }
    this.show(chunks[i]);
    this.timer = setTimeout(() => this.step(token, chunks, i + 1), captionMs(chunks[i]));
  }

  show(text) {
    this.el.classList.toggle('on', Boolean(text));
    this.el.firstChild.textContent = text;
  }
}
