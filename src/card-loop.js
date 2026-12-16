// A card plays as a loop, like a short video: its slides in turn, its captions once, and a
// progress bar along the bottom. When the time is up everything starts over together.
import { SLIDE_MS } from './slideshow.js';
import { trait } from './look.js';

// How long each slide of this card stays: SLIDE_MS give or take 2 seconds, fixed by the page's
// title so the same page always plays alike.
export const slideMsFor = (title) => SLIDE_MS - 2000 + trait(title, 'slide-length', 4001);

// How long the loop is: that time for every slide. A card with no slide counts as one.
export function loopMs(slideCount, title) {
  return Math.max(1, slideCount) * slideMsFor(title);
}

// The loop's clock. It only advances while canRun() is true (not while a finger is down, or an
// article or panel covers the card), so the bar, the slides and the captions pause together.
// onProgress(0..1) draws the bar, onTick(elapsedMs) moves the slides, onWrap() starts the loop over,
// onRun(running) says when the clock stops or starts again (the music pauses with it).
export class CardLoop {
  constructor({ canRun, onProgress, onTick, onWrap, onRun }) {
    this.onRun = onRun;
    this.ran = null;
    this.canRun = canRun;
    this.onProgress = onProgress;
    this.onTick = onTick;
    this.onWrap = onWrap;
    this.raf = 0;
    this.duration = 0;
    this.elapsed = 0;
    this.last = null;
    this.frame = (now) => {
      const dt = this.last === null ? 0 : Math.min(now - this.last, 250); // a hidden tab doesn't count
      this.last = now;
      const run = this.canRun();
      if (run !== this.ran) {
        this.ran = run;
        this.onRun?.(run);
      }
      if (run) {
        this.elapsed += dt;
        if (this.elapsed >= this.duration) {
          this.elapsed = 0;
          this.onWrap();
        }
        this.onTick(this.elapsed);
        this.onProgress(this.elapsed / this.duration);
      }
      this.raf = requestAnimationFrame(this.frame);
    };
  }

  start(durationMs) {
    this.stop();
    this.duration = durationMs;
    this.elapsed = 0;
    this.last = null;
    this.ran = null;
    this.raf = requestAnimationFrame(this.frame);
  }

  // Slides were added or dropped: the loop gets shorter or longer.
  setDuration(durationMs) {
    if (!this.raf) return;
    this.duration = durationMs;
    if (this.elapsed >= durationMs) this.elapsed = 0;
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.elapsed = 0;
    this.onProgress(0);
  }
}
