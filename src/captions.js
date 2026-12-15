// TikTok-style captions: the start of a page's intro, shown one or two lines at a time.
import { trait } from './look.js';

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

// Every caption timing below is scaled by this (1.1 = 10% slower than the original pacing). The
// look menu changes it (look-settings.js); it takes effect from the next caption.
let pace = 1.1;
export function setPace(value) {
  pace = value;
}
const promptMinMs = () => Math.round(2600 * pace); // the closing "(tap to read more)" stays up at least this long
const wordHoldMs = () => Math.round(400 * pace); // how long a finished caption stays up in word-by-word mode

// Pause after a word, in ms: proportional to its length (letters and digits), with random
// variation of about 20% either way, plus a slight extra pause after punctuation.
export function wordDelayMs(word, rand = Math.random) {
  const length = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  const ms = Math.min(800, 70 + length * 48) * pace + punctuationPauseMs(word);
  return Math.round(ms * (0.8 + rand() * 0.4));
}

// The extra pause after a word that ends in punctuation (0 if it doesn't).
export function punctuationPauseMs(word) {
  const end = word.replace(/["”’')\]]+$/, '');
  if (/[.!?…]$/.test(end)) return Math.round(250 * pace);
  if (/[,;:\u2013\u2014-]$/.test(end)) return Math.round(150 * pace);
  return 0;
}

// How long a caption that appears whole stays up: the time word-by-word mode takes to show it
// (each word's pause except the last, at the middle of its random range), plus the same hold
// and punctuation pause after the last word. So a line takes as long either way.
export function captionMs(caption) {
  const words = caption.split(' ');
  let ms = wordHoldMs() + punctuationPauseMs(words[words.length - 1]);
  for (const word of words.slice(0, -1)) ms += wordDelayMs(word, () => 0.5);
  return Math.round(ms);
}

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

  // wordByWord: reveal each caption a word at a time instead of all at once.
  // seed: the page's title; it fixes the random-looking variation in word timing, so the same
  // page always reads at the same pace.
  play(el, chunks, wordByWord = false, seed = '') {
    this.stop();
    this.seed = seed;
    if (!chunks.length) return;
    this.el = el;
    this.wordByWord = wordByWord;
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
    // The closing "read more" prompt always appears whole.
    if (this.wordByWord && i < chunks.length - 1) {
      this.revealWords(token, chunks, i);
      return;
    }
    const ms = i === chunks.length - 1 ? Math.max(captionMs(chunks[i]), promptMinMs()) : captionMs(chunks[i]);
    this.show(chunks[i], ms);
    this.timer = setTimeout(() => this.step(token, chunks, i + 1), ms);
  }

  // Word by word: all the words are laid out up front (hidden) so the text doesn't shift as
  // it appears; each is shown after a delay that varies like speech.
  revealWords(token, chunks, i) {
    const words = chunks[i].split(' ');
    const spans = words.map((word, j) => {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = j < words.length - 1 ? `${word} ` : word;
      return span;
    });
    this.el.classList.add('on', 'words');
    this.el.firstChild.replaceChildren(...spans);
    const next = (j) => {
      if (token !== this.token) return;
      if (!this.canRun() || this.held) {
        this.timer = setTimeout(() => next(j), 250);
        return;
      }
      spans[j].classList.add('in');
      // After the last word: the short hold, plus the punctuation pause if the caption ends
      // in punctuation (but not the length-based pause, which would stack on the hold).
      this.timer =
        j === spans.length - 1
          ? setTimeout(() => this.step(token, chunks, i + 1), wordHoldMs() + punctuationPauseMs(words[j]))
          : setTimeout(
              () => next(j + 1),
              wordDelayMs(words[j], () => trait(this.seed, `delay:${chunks[i]}:${j}`, 1000) / 1000),
            );
    };
    next(0);
  }

  // fillMs: the caption's box fills like a progress bar over that time (a duller tone at first,
  // then the full tone from left to right), so it shows how long the caption has left.
  show(text, fillMs) {
    const box = this.el.firstChild;
    this.el.classList.toggle('on', Boolean(text));
    this.el.classList.remove('words');
    box.classList.remove('fill', 'lines');
    box.textContent = text;
    box.dataset.text = text; // outlined captions draw a second copy over the first (CSS ::after)
    if (!text || !fillMs) return;
    const lines = this.splitLines(box);
    if (lines.length > 1) {
      // Two or more lines: each line is its own box and they fill one after the other, each
      // for a share of the time in proportion to its width.
      const total = lines.reduce((sum, l) => sum + l.width, 0) || 1;
      let at = 0;
      const parts = [];
      lines.forEach((l, k) => {
        const ln = document.createElement('span');
        ln.className = 'ln fill';
        ln.textContent = l.text;
        ln.dataset.text = l.text;
        const ms = (fillMs * l.width) / total;
        ln.style.setProperty('--fill-ms', `${ms}ms`);
        ln.style.setProperty('--fill-delay', `${at}ms`);
        at += ms;
        if (k) parts.push(document.createElement('br'));
        parts.push(ln);
      });
      box.classList.add('lines');
      box.replaceChildren(...parts);
      return;
    }
    box.style.setProperty('--fill-ms', `${fillMs}ms`);
    void box.offsetWidth; // restart the animation for each caption
    box.classList.add('fill');
  }

  // The lines the caption wraps onto in the box as laid out now: [{ text, width }].
  splitLines(box) {
    const node = box.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) return [];
    const str = node.data;
    const range = document.createRange();
    const lines = [];
    let start = 0;
    let top = null;
    let left = Infinity;
    let right = -Infinity;
    const re = /\S+\s*/g;
    let m;
    while ((m = re.exec(str))) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].trimEnd().length);
      const r = range.getClientRects()[0];
      if (!r) return [];
      if (top !== null && r.top > top + r.height / 2) {
        lines.push({ text: str.slice(start, m.index).trim(), width: right - left });
        start = m.index;
        left = Infinity;
        right = -Infinity;
      }
      top = top === null || r.top > top + r.height / 2 ? r.top : top;
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    lines.push({ text: str.slice(start).trim(), width: right - left });
    return lines;
  }
}
