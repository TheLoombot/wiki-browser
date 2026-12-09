// The slideshow behind a card's text: photos, GIFs and short video clips cut together like a
// TikTok edit. Slides are .slide elements inside the card; one has .show at a time.

const FIT_RATIO = 0.9; // wider than this (landscape, square): show the whole photo over a blur
const MIN_CUT_MS = 1400; // phrase cuts never come closer together than this
const AUTO_CUT_MS = [1700, 3400]; // otherwise cut after a random time in this range
const VIDEO_EXTRA_MS = 1500; // clips get a little longer
const FLASH_MS = 200;
const PUSH_MS = 280;
const PUNCH_MS = 260;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

// Transitions between slides, picked at random: mostly hard cuts, some with a punch.
const TRANSITIONS = ['cut', 'cut', 'punch', 'punch', 'flash', 'push', 'fade'];

// kind: 'image' | 'video'. onError(slide) if the media fails to load.
export function makeSlide({ kind = 'image', src, poster = null, width, height, onError }) {
  const slide = document.createElement('div');
  slide.className = 'slide';
  // Landscape and square photos would be cropped hard on a tall card: show them whole over a
  // blurred, enlarged copy of themselves instead.
  if (width && height && width / height > FIT_RATIO) {
    slide.classList.add('fit');
    const backdrop = document.createElement('img');
    backdrop.className = 'backdrop';
    backdrop.src = poster ?? src;
    backdrop.alt = '';
    backdrop.draggable = false;
    slide.append(backdrop);
  }
  let media;
  if (kind === 'video') {
    slide.classList.add('motion');
    media = document.createElement('video');
    media.muted = true;
    media.loop = true;
    media.playsInline = true;
    media.preload = 'none';
    media.poster = poster;
    media.src = src;
    media.disablePictureInPicture = true;
  } else {
    media = document.createElement('img');
    media.src = src;
    media.alt = '';
    media.decoding = 'async';
    media.draggable = false;
  }
  media.classList.add('photo');
  media.addEventListener('error', () => onError?.(slide), { once: true });
  slide.append(media);
  slide.media = media;
  return slide;
}

export class Slideshow {
  // card: the card element. lead: its first slide (already shown). canRun() says whether to
  // keep cutting (false while an article or the panel covers the card); isHeld() whether a
  // finger or the mouse button is down.
  constructor(card, lead, { canRun, isHeld }) {
    this.card = card;
    this.slides = [lead];
    this.at = 0;
    this.canRun = canRun;
    this.isHeld = isHeld;
    this.timer = null;
    this.lastCut = 0;
    this.running = false;
    this.flash = document.createElement('div');
    this.flash.className = 'cut-flash';
    this.flash.setAttribute('aria-hidden', 'true');
  }

  // Slides to cut to, after the ones we have. Removes the ones that fail to load.
  add(slides) {
    for (const slide of slides) {
      slide.media.addEventListener('error', () => this.remove(slide), { once: true });
      this.slides.push(slide);
    }
    this.card.append(this.flash);
  }

  remove(slide) {
    const i = this.slides.indexOf(slide);
    if (i < 1) return; // never the lead
    const current = this.slides[this.at];
    this.slides.splice(i, 1);
    slide.remove();
    this.at = Math.max(0, this.slides.indexOf(current));
  }

  start() {
    if (this.running || this.slides.length < 2) return;
    this.running = true;
    this.lastCut = performance.now();
    this.syncMedia();
    this.schedule();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    for (const slide of this.slides) {
      slide.classList.remove('show', 'leaving');
      slide.style.cssText = '';
      slide.getAnimations?.().forEach((a) => a.cancel());
      if (slide.media.tagName === 'VIDEO') slide.media.pause();
    }
    this.at = 0;
    this.slides[0].classList.add('show');
  }

  // Held or covered: pause clips (the zoom is paused by CSS).
  refresh() {
    this.syncMedia();
  }

  // A caption phrase just began: cut with it, unless we cut very recently.
  phrase() {
    if (!this.running || performance.now() - this.lastCut < MIN_CUT_MS) return;
    clearTimeout(this.timer);
    this.cut();
  }

  schedule() {
    clearTimeout(this.timer);
    const [lo, hi] = AUTO_CUT_MS;
    const clip = this.slides[this.at].classList.contains('motion') ? VIDEO_EXTRA_MS : 0;
    this.timer = setTimeout(() => this.cut(), lo + Math.random() * (hi - lo) + clip);
  }

  cut() {
    if (!this.running) return;
    if (!this.canRun() || this.isHeld()) {
      this.timer = setTimeout(() => this.cut(), 250);
      return;
    }
    const outgoing = this.slides[this.at];
    this.at = (this.at + 1) % this.slides.length;
    const incoming = this.slides[this.at];
    this.lastCut = performance.now();
    this.transition(TRANSITIONS[Math.floor(Math.random() * TRANSITIONS.length)], outgoing, incoming);
    this.syncMedia();
    this.schedule();
  }

  // The outgoing slide keeps its zoom (.leaving) while it fades or is covered, instead of
  // snapping back to its start pose. Inline styles are cleared once the transition is over.
  transition(kind, outgoing, incoming) {
    const instant = (el) => {
      el.style.transition = 'none';
    };
    let holdMs = 0; // how long the outgoing slide stays on screen
    outgoing.classList.remove('show');
    outgoing.classList.add('leaving');
    incoming.classList.add('show');

    if (kind === 'fade') {
      holdMs = 160;
    } else {
      instant(outgoing);
      instant(incoming);
    }

    if (kind === 'punch') {
      incoming.animate?.([{ scale: '1.18' }, { scale: '1' }], { duration: PUNCH_MS, easing: EASE });
    } else if (kind === 'flash') {
      this.flash.animate?.([{ opacity: 0.85 }, { opacity: 0 }], { duration: FLASH_MS, easing: 'ease-out' });
    } else if (kind === 'push') {
      holdMs = PUSH_MS;
      outgoing.style.opacity = '1'; // stays under the incoming slide while it slides in
      const from = Math.random() < 0.5 ? '100% 0' : '-100% 0';
      incoming.animate?.([{ translate: from }, { translate: '0 0' }], { duration: PUSH_MS, easing: EASE });
    }

    setTimeout(() => {
      outgoing.classList.remove('leaving');
      outgoing.style.cssText = '';
      incoming.style.transition = '';
    }, holdMs + 60);
  }

  syncMedia() {
    this.slides.forEach((slide, i) => {
      if (slide.media.tagName !== 'VIDEO') return;
      const playing = this.running && i === this.at && this.canRun() && !this.isHeld();
      if (playing) slide.media.play().catch(() => {});
      else slide.media.pause();
    });
  }
}
