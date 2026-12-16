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

// The captions stretch to fill the card's loop, but never more than this many times slower than
// their usual pace (a page with two short sentences shouldn't crawl for a minute).
const MAX_STRETCH = 2.5;

// "...text" cut short: the closing punctuation goes, an ellipsis takes its place.
export const ellipsize = (text) => `${text.replace(/[\s.,;:!?\u2026\u2013\u2014-]+$/, '')}\u2026`;

// Fit the captions to totalMs: the last promptMinMs (at least) belong to the closing "tap to read
// more" prompt. When the intro is longer than what fits, the lines that fit are kept and the last
// of them ends with an ellipsis; when it is shorter, they are stretched (up to MAX_STRETCH) and the
// prompt gets the rest. Returns { chunks, scale, promptMs }: scale multiplies every caption timing.
export function planCaptions(chunks, totalMs) {
  const times = chunks.map(captionMs);
  const reserve = promptMinMs();
  const avail = Math.max(totalMs - reserve, 0);
  let kept = 0;
  let sum = 0;
  while (kept < chunks.length && (kept === 0 || sum + times[kept] <= avail)) sum += times[kept++];
  const shown = chunks.slice(0, kept);
  if (kept < chunks.length) shown[kept - 1] = ellipsize(shown[kept - 1]);
  const scale = Math.max(0.5, Math.min(MAX_STRETCH, avail / sum));
  return { chunks: shown, scale, promptMs: Math.max(reserve, totalMs - sum * scale) };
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
  // totalMs: how long the card's loop has left; the captions are fitted to it (planCaptions) and
  // the card calls sync() as the loop runs, which puts the closing prompt up at the very end.
  play(el, chunks, wordByWord = false, seed = '', totalMs = 30000) {
    this.stop();
    this.seed = seed;
    if (!chunks.length) return;
    this.el = el;
    this.wordByWord = wordByWord;
    const plan = planCaptions(chunks, totalMs);
    this.scale = plan.scale;
    this.promptMs = plan.promptMs;
    this.atPrompt = false;
    this.step(this.token, plan.chunks, 0);
  }

  // remainingMs: what is left of the loop. When only the prompt's share is left, it replaces
  // whatever caption is up.
  sync(remainingMs) {
    if (!this.el || this.atPrompt || remainingMs > this.promptMs) return;
    this.atPrompt = true;
    this.token++; // the caption chain stops here
    clearTimeout(this.timer);
    const verb = window.matchMedia?.('(pointer: coarse)').matches ? 'tap' : 'click';
    this.show(`(${verb} to read more)`, Math.max(remainingMs, 1));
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
    // The last caption stays up until sync() brings in the prompt (or the loop starts over).
    if (i >= chunks.length) return;
    if (this.wordByWord) {
      this.revealWords(token, chunks, i);
      return;
    }
    const ms = Math.round(captionMs(chunks[i]) * this.scale);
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
          ? setTimeout(() => this.step(token, chunks, i + 1), (wordHoldMs() + punctuationPauseMs(words[j])) * this.scale)
          : setTimeout(
              () => next(j + 1),
              wordDelayMs(words[j], () => trait(this.seed, `delay:${chunks[i]}:${j}`, 1000) / 1000) * this.scale,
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
