// The slideshow behind a card's text: photos, GIFs and short video clips that cross-fade in
// turn. Slides are .slide elements inside the card; one has .show at a time.

const FIT_RATIO = 0.9; // wider than this (landscape, square): show the whole photo over a blur
const SMALL_WIDTH = 500; // photos narrower than this (real pixels) are shown small, not stretched
const SMALL_SCALE = 1.5; // the most a small photo is enlarged (CSS px per image px)
const SLIDE_MS = 7000; // time per slide
const FADE_MS = 900; // keep in sync with the .slide opacity transition in styles.css

// kind: 'image' | 'video'. onError(slide) if the media fails to load.
export function makeSlide({ kind = 'image', src, poster = null, width, height, onError }) {
  const slide = document.createElement('div');
  slide.className = 'slide';
  // Landscape and square photos would be cropped hard on a tall card: show them whole over a
  // blurred, enlarged copy of themselves instead.
  const addBackdrop = () => {
    slide.classList.add('fit');
    const backdrop = document.createElement('img');
    backdrop.className = 'backdrop';
    backdrop.src = poster ?? src;
    backdrop.alt = '';
    backdrop.draggable = false;
    slide.prepend(backdrop);
  };
  if (width && height && width / height > FIT_RATIO) addBackdrop();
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
    // The poster is what shows while the clip loads: fetch it now so the cross-fade has
    // something to fade in (otherwise the first view cuts to the video).
    slide.posterReady = false;
    slide.posterWait = new Promise((resolve) => {
      const done = () => {
        slide.posterReady = true;
        resolve();
      };
      if (!poster) return done();
      const img = new Image();
      img.onload = img.onerror = done;
      img.src = poster;
      setTimeout(done, 4000);
    });
  } else {
    media = document.createElement('img');
    media.src = src;
    media.alt = '';
    media.decoding = 'async';
    media.draggable = false;
    // A low-resolution original (the API never enlarges thumbnails, so e.g. a non-free film
    // poster stays small) would turn to mush stretched over the card. Judge by the real size
    // once loaded: show it whole, enlarged at most SMALL_SCALE, over the blurred backdrop.
    const checkSmall = () => {
      const w = media.naturalWidth;
      const h = media.naturalHeight;
      if (!w || !h || w >= SMALL_WIDTH || slide.classList.contains('small')) return;
      if (!slide.classList.contains('fit')) addBackdrop();
      slide.classList.add('small');
      slide.style.setProperty('--small-w', `${Math.round(w * SMALL_SCALE)}px`);
      slide.style.setProperty('--small-h', `${Math.round(h * SMALL_SCALE)}px`);
    };
    if (media.complete) checkSmall();
    else media.addEventListener('load', checkSmall, { once: true });
  }
  media.classList.add('photo');
  media.addEventListener('error', () => onError?.(slide), { once: true });
  slide.append(media);
  slide.media = media;
  return slide;
}

export class Slideshow {
  // card: the card element. lead: its first slide (already shown). canRun() says whether to
  // keep cycling (false while an article or the panel covers the card); isHeld() whether a
  // finger or the mouse button is down.
  constructor(card, lead, { canRun, isHeld }) {
    this.card = card;
    this.slides = [lead];
    this.at = 0;
    this.canRun = canRun;
    this.isHeld = isHeld;
    this.timer = null;
    this.running = false;
  }

  // Slides to cycle to, after the ones we have. Removes the ones that fail to load.
  add(slides) {
    for (const slide of slides) {
      slide.media.addEventListener('error', () => this.remove(slide), { once: true });
      this.slides.push(slide);
    }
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
    this.syncMedia();
    this.schedule();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    for (const slide of this.slides) {
      slide.classList.remove('show', 'leaving');
      if (slide.media.tagName === 'VIDEO') slide.media.pause();
    }
    this.at = 0;
    this.slides[0].classList.add('show');
  }

  // Held or covered: pause clips (the zoom is paused by CSS).
  refresh() {
    this.syncMedia();
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.next(), SLIDE_MS);
  }

  // Cross-fade to the next slide. The outgoing one keeps zooming while it fades out
  // (.leaving), instead of snapping back to its start the moment it stops being shown.
  next() {
    if (!this.running) return;
    if (!this.canRun() || this.isHeld()) {
      this.timer = setTimeout(() => this.next(), 250);
      return;
    }
    const upcoming = this.slides[(this.at + 1) % this.slides.length];
    if (upcoming.posterReady === false) {
      this.timer = setTimeout(() => this.next(), 250);
      return;
    }
    const outgoing = this.slides[this.at];
    outgoing.classList.remove('show');
    outgoing.classList.add('leaving');
    setTimeout(() => outgoing.classList.remove('leaving'), FADE_MS + 100);
    this.at = (this.at + 1) % this.slides.length;
    this.slides[this.at].classList.add('show');
    this.syncMedia();
    this.schedule();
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
