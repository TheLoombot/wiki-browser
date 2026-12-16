// The slideshow behind a card's text: photos, GIFs and short video clips that cross-fade in
// turn. Slides are .slide elements inside the card; one has .show at a time.

const FIT_RATIO = 0.9; // wider than this (landscape, square): show the whole photo over a blur
const SMALL_WIDTH = 500; // photos narrower than this (real pixels) are shown small, not stretched
const SMALL_SCALE = 1.5; // the most a small photo is enlarged (CSS px per image px)
const MAY_HAVE_ALPHA = /\.(png|webp|gif|svg)(\?|$)|^data:image\/(png|webp|gif|svg)/i; // JPEGs never do
export const SLIDE_MS = 7000; // time per slide, give or take 2 s for each card (card-loop.js)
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
    if (MAY_HAVE_ALPHA.test(src)) checkTransparent(src, slide);
  }
  media.classList.add('photo');
  media.addEventListener('error', () => onError?.(slide), { once: true });
  slide.append(media);
  slide.media = media;
  return slide;
}

// Logos and diagrams with a transparent background vanish on the dark card (a black logo
// becomes invisible). Look at a small copy of the picture: if a fair part of it is see-through,
// show it whole on a plain backdrop that contrasts with its own colours (light behind dark
// artwork, dark behind light). Reading pixels needs a CORS-enabled load (Wikimedia allows it);
// if that fails the picture is left as it was.
function checkTransparent(src, slide) {
  const probe = new Image();
  probe.crossOrigin = 'anonymous';
  probe.onload = () => {
    try {
      const size = 48;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(probe, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      let clear = 0;
      let opaque = 0;
      let light = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) clear++;
        else {
          opaque++;
          light += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        }
      }
      if (clear < size * size * 0.08) return;
      const mean = opaque ? light / opaque : 0;
      slide.classList.add('alpha');
      slide.style.setProperty('--alpha-bg', mean > 150 ? '#1c1c1c' : '#ececec');
    } catch {
      // canvas tainted or unreadable: leave the picture alone
    }
  };
  probe.src = src;
}

export class Slideshow {
  // card: the card element. lead: its first slide (already shown). canRun() says whether to
  // play clips (false while an article or the panel covers the card); isHeld() whether a finger
  // or the mouse button is down. onChange() is called when a slide that failed to load is dropped.
  // The slideshow has no clock of its own: the card's loop (card-loop.js) tells it how far into
  // the loop we are (sync), and it shows the slide that belongs to that time.
  constructor(card, lead, { canRun, isHeld, onChange, slideMs = SLIDE_MS }) {
    this.slideMs = slideMs;
    this.card = card;
    this.slides = [lead];
    this.at = 0;
    this.canRun = canRun;
    this.isHeld = isHeld;
    this.onChange = onChange;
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
    this.onChange?.();
  }

  start() {
    if (this.running || this.slides.length < 2) return;
    this.running = true;
    this.syncMedia();
  }

  stop() {
    this.running = false;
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

  // elapsedMs into the loop: every slide gets this.slideMs, in order.
  sync(elapsedMs) {
    if (!this.running) return;
    const index = Math.min(this.slides.length - 1, Math.floor(elapsedMs / this.slideMs));
    if (index !== this.at) this.goTo(index);
  }

  // Cross-fade to a slide. The outgoing one keeps zooming while it fades out (.leaving),
  // instead of snapping back to its start the moment it stops being shown.
  goTo(index) {
    const outgoing = this.slides[this.at];
    outgoing.classList.remove('show');
    outgoing.classList.add('leaving');
    setTimeout(() => outgoing.classList.remove('leaving'), FADE_MS + 100);
    this.at = index;
    const incoming = this.slides[index];
    if (incoming.media.tagName === 'VIDEO') incoming.media.currentTime = 0; // a clip starts from its beginning each loop
    incoming.classList.add('show');
    this.syncMedia();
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
