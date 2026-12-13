// Full-screen photo viewer for the article sheet: tap a photo to open it, pinch or double-tap
// to zoom, swipe sideways for the next photo, swipe down (or tap outside) to close.
//
// Paging is the browser's own: the photos are slides in a horizontal scroll-snap strip, so
// touch momentum, edge resistance and touchpad two-finger swipes all behave natively. Each
// slide is itself a scroll box, so a zoomed photo pans natively too. Only pinch, double-tap
// and swipe-down-to-close are ours.
//
// No API calls: the article HTML already carries each photo's size (data-file-width/height)
// and its upload.wikimedia.org thumbnail URL, from which the larger sizes and the original
// are plain URL rewrites. The thumbnail already on screen shows first, a mid-size version
// replaces it, and the original loads only once the reader zooms in far enough to need it.

const THUMB_RE = /^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/([^/]+)\/thumb\/(.+?)\/(\d+px-[^/?]+)(?:\?.*)?$/;
// A file shown at its own size (small, mostly non-free, images: "…thumbnail_unscaled") has no /thumb/ in its URL.
const ORIGINAL_RE = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/([^/]+)\/([0-9a-f]\/[0-9a-f]{2}\/[^/?]+)(?:\?.*)?$/;
const SHOWABLE = /\.(jpe?g|png|gif|webp|svg)$/i; // the original can be shown by an <img>
const STEPS = [500, 960, 1280, 1920, 3840]; // widths Wikimedia serves thumbnails at
const MAX_SCALE = 6;
const DOUBLE_TAP_SCALE = 2.5;
const TAP_MS = 300;
const DISMISS_PX = 100;
const ORIGINAL_PX = 1200; // zoomed past this many device pixels across: load the original
const MAX_CAPTION = 280;

// What we know about a photo in the article: { thumb, w, h, mid, full, caption, el }.
// null when it is not one we can enlarge (math, icons, non-photo URLs).
export function describePhoto(img) {
  const src = absolute(img.getAttribute('src'));
  const match = THUMB_RE.exec(src ?? '') ?? ORIGINAL_RE.exec(src ?? ''); // match[3]: the thumbnail's file name, none for an original
  if (!match) return null;
  // The file's real size when the HTML says so; else only the shown size is known (enough for
  // the aspect ratio), and the mid-size step is skipped for the original: a thumbnail wider
  // than its file is an error.
  const known = Boolean(Number(img.dataset.fileWidth) && Number(img.dataset.fileHeight));
  const w = Number(img.dataset.fileWidth) || Number(img.getAttribute('width'));
  const h = Number(img.dataset.fileHeight) || Number(img.getAttribute('height'));
  if (!w || !h) return null;
  const site = `https://upload.wikimedia.org/wikipedia/${match[1]}`;
  const original = `${site}/${match[2]}`;
  const canShowOriginal = SHOWABLE.test(original);
  return {
    el: img,
    thumb: src,
    w,
    h,
    known,
    // The thumbnail at a given width; never above the file's own width (then: the original).
    at: (width) => {
      if (!canShowOriginal) return src;
      if (!match[3] || !known || /\.gif$/i.test(original)) return original; // a big GIF's thumbnail may be a still
      if (width >= w) return original;
      const step = STEPS.find((s) => s >= width) ?? STEPS.at(-1);
      if (step >= w) return original;
      return `${site}/thumb/${match[2]}/${step}px-${match[3].replace(/^\d+px-/, '')}`;
    },
    full: canShowOriginal ? original : src,
    caption: captionFor(img),
    filename: decodeURIComponent(match[2].split('/').at(-1)),
  };
}

function absolute(src) {
  if (!src) return null;
  return src.startsWith('//') ? `https:${src}` : src;
}

function captionFor(img) {
  const text = img.closest('figure')?.querySelector('figcaption')?.textContent?.trim() || img.getAttribute('alt') || '';
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > MAX_CAPTION ? `${clean.slice(0, MAX_CAPTION).replace(/\s+\S*$/, '')}…` : clean;
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;


export class PhotoViewer {
  constructor() {
    this.photos = [];
    this.slides = [];
    this.at = 0;
    this.isOpen = false;
    this.lastTap = null;
    this.pinch = null;
    this.drag = null;
    this.dismiss = null;

    this.layer = document.createElement('div');
    this.layer.className = 'photo-viewer';
    this.layer.hidden = true;
    this.layer.setAttribute('role', 'dialog');
    this.layer.setAttribute('aria-modal', 'true');
    this.layer.setAttribute('aria-label', 'Photo');

    this.strip = document.createElement('div');
    this.strip.className = 'pv-strip';

    this.close = document.createElement('button');
    this.close.type = 'button';
    this.close.className = 'pv-close';
    this.close.setAttribute('aria-label', 'Close photo');
    this.close.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    this.close.addEventListener('click', () => this.hide());

    // Previous / next, for a mouse: the same buttons as the arrows that move between cards.
    const arrow = (cls, label, path, dir) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `bar-btn pv-nav ${cls}`;
      b.setAttribute('aria-label', label);
      b.title = label;
      b.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
      b.addEventListener('click', () => this.page(dir));
      return b;
    };
    this.prevButton = arrow('pv-prev', 'Previous photo', 'm15 6-6 6 6 6', -1);
    this.nextButton = arrow('pv-next', 'Next photo', 'm9 6 6 6-6 6', 1);

    this.counter = document.createElement('div');
    this.counter.className = 'pv-counter';
    this.caption = document.createElement('p');
    this.caption.className = 'pv-caption';

    this.layer.append(this.strip, this.prevButton, this.nextButton, this.close, this.counter, this.caption);
    document.body.append(this.layer);

    this.strip.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this.strip.addEventListener('click', (e) => this.onClick(e));
    this.strip.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.strip.addEventListener('pointermove', (e) => this.onPointerMove(e));
    for (const t of ['pointerup', 'pointercancel']) this.strip.addEventListener(t, () => (this.drag = null));
    // Non-passive: a pinch or a swipe down must stop the browser scrolling.
    this.strip.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: true });
    this.strip.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
    this.strip.addEventListener('touchend', (e) => this.onTouchEnd(e));
    this.strip.addEventListener('touchcancel', (e) => this.onTouchEnd(e));
    this.layer.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('resize', () => this.isOpen && this.relayout());
  }

  // photos: describePhoto results; index: the one tapped.
  show(photos, index) {
    this.photos = photos;
    this.isOpen = true;
    this.at = index;
    clearTimeout(this.hideTimer);
    this.strip.replaceChildren();
    this.strip.style.transform = '';
    this.strip.style.transition = '';
    this.layer.classList.remove('pinching');
    this.layer.style.removeProperty('--pv-dim');
    this.slides = photos.map((photo) => this.makeSlide(photo));
    this.strip.append(...this.slides);
    this.layer.hidden = false;
    this.layer.classList.remove('closing');
    this.layer.getBoundingClientRect(); // so the fade-in starts from hidden
    this.layer.classList.add('open');
    document.documentElement.classList.add('pv-open'); // no overscroll-driven back/forward while it is up
    this.relayout();
    this.updateChrome();
    this.prepare();
    if (!reduceMotion()) this.expandFromThumb(this.slides[index], photos[index]);
  }

  hide() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.pinch = this.dismiss = this.drag = null;
    this.layer.classList.remove('open', 'pinching');
    document.documentElement.classList.remove('pv-open');
    this.layer.classList.add('closing');
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.layer.hidden = true;
      this.layer.classList.remove('closing');
      this.strip.replaceChildren();
      this.slides = [];
    }, reduceMotion() ? 0 : 200);
  }

  makeSlide(photo) {
    const slide = document.createElement('div');
    slide.className = 'pv-slide';
    const img = document.createElement('img');
    img.className = 'pv-img';
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    slide.append(img);
    slide._img = img;
    slide._photo = photo;
    slide._scale = 1;
    slide._tier = -1; // -1 nothing loaded, 0 thumbnail, 1 mid-size, 2 original
    return slide;
  }

  // The size a photo takes at scale 1: as large as fits the screen without cropping,
  // enlarged at most 3x past its own pixels (a tiny file shouldn't turn to mush).
  fitFor(photo) {
    const k = Math.min(this.strip.clientWidth / photo.w, this.strip.clientHeight / photo.h, photo.known ? 3 : Infinity);
    return { w: Math.round(photo.w * k), h: Math.round(photo.h * k) };
  }

  sizeSlide(slide) {
    const fit = this.fitFor(slide._photo);
    slide._fit = fit;
    slide._img.style.width = `${fit.w * slide._scale}px`;
    slide._img.style.height = `${fit.h * slide._scale}px`;
  }

  relayout() {
    for (const slide of this.slides) this.sizeSlide(slide);
    this.strip.scrollTo({ left: this.at * this.strip.clientWidth, behavior: 'instant' });
  }

  // The photo grows out of where it sat in the article.
  expandFromThumb(slide, photo) {
    const from = photo.el.getBoundingClientRect();
    const to = slide._img.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    slide._img.animate(
      [{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }, { transform: 'none' }],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
  }

  updateChrome() {
    const photo = this.photos[this.at];
    this.caption.textContent = photo.caption;
    this.caption.hidden = !photo.caption;
    this.counter.textContent = this.photos.length > 1 ? `${this.at + 1} / ${this.photos.length}` : '';
    this.counter.hidden = this.photos.length < 2;
    this.prevButton.hidden = this.at === 0;
    this.nextButton.hidden = this.at >= this.photos.length - 1;
  }

  // The strip was scrolled (a swipe, a flick, the arrow keys): which photo is in view now?
  onScroll() {
    const w = this.strip.clientWidth;
    if (!w) return;
    const i = Math.min(this.slides.length - 1, Math.max(0, Math.round(this.strip.scrollLeft / w)));
    if (i === this.at) return;
    this.resetZoom(this.slides[this.at]);
    this.at = i;
    this.updateChrome();
    this.prepare();
  }

  // Have the photo in view and its neighbours ready before they are swiped to: the
  // thumbnails two either side, the sharper mid-size one either side of the current photo.
  prepare() {
    for (let d = -2; d <= 2; d++) {
      const slide = this.slides[this.at + d];
      if (!slide) continue;
      if (slide._tier < 0) {
        slide._tier = 0;
        slide._img.src = slide._photo.thumb;
      }
      if (d >= -1 && d <= 1) this.load(slide, 1, d !== 0);
    }
    this.checkOriginal();
  }

  // Swap in a sharper version of a slide's photo once it is downloaded and decoded, so there is
  // no flash. level 1: mid-size; 2: the original. skipGif: a GIF's bigger version can be
  // megabytes, so a neighbour keeps its thumbnail until it is the one in view.
  load(slide, level, skipGif = false) {
    if (slide._tier >= level || slide._loading >= level) return;
    const photo = slide._photo;
    const dpr = window.devicePixelRatio || 1;
    const url = level === 2 ? photo.full : photo.at(Math.max(960, (slide._fit?.w ?? 0) * dpr));
    if (skipGif && /\.gif$/i.test(url)) return;
    const done = () => {
      slide._loading = 0;
      if (!slide.isConnected || slide._tier >= level) return;
      slide._tier = level;
      if (slide._img.src !== url) slide._img.src = url;
    };
    if (url === slide._img.src) return void (slide._tier = level);
    slide._loading = level;
    const probe = new Image();
    probe.src = url;
    (probe.decode ? probe.decode() : Promise.reject()).then(done, () => {
      if (probe.complete && probe.naturalWidth) done();
      else probe.onload = done;
    });
  }

  // Zoomed far enough that the mid-size would look soft: fetch the original.
  checkOriginal() {
    const slide = this.slides[this.at];
    if (!slide) return;
    const dpr = window.devicePixelRatio || 1;
    if (slide._fit.w * slide._scale * dpr > ORIGINAL_PX) this.load(slide, 2);
  }

  resetZoom(slide) {
    if (!slide || slide._scale === 1) return;
    slide._scale = 1;
    this.sizeSlide(slide);
    slide.scrollLeft = 0;
    slide.scrollTop = 0;
  }

  // Zoom a slide's photo to `scale`, keeping the point under (cx, cy) (screen px) where it is.
  zoomAt(slide, cx, cy, scale) {
    const next = Math.min(MAX_SCALE, Math.max(1, scale));
    if (next === slide._scale) return;
    const img = slide._img;
    const before = img.getBoundingClientRect();
    const rx = before.width ? Math.min(1, Math.max(0, (cx - before.left) / before.width)) : 0.5;
    const ry = before.height ? Math.min(1, Math.max(0, (cy - before.top) / before.height)) : 0.5;
    slide._scale = next;
    this.sizeSlide(slide);
    const after = img.getBoundingClientRect(); // forces layout
    slide.scrollLeft += after.left + rx * after.width - cx;
    slide.scrollTop += after.top + ry * after.height - cy;
    if (next === 1) {
      slide.scrollLeft = 0;
      slide.scrollTop = 0;
    }
    this.checkOriginal();
  }

  center() {
    const r = this.strip.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  // Taps: two in quick succession on the photo zoom it in or out; one beside the photo closes.
  onClick(e) {
    const slide = this.slides[this.at];
    if (!slide) return;
    if (this.suppressClick) return;
    if (e.target !== slide._img) {
      this.hide();
      return;
    }
    const now = performance.now();
    const last = this.lastTap;
    if (last && now - last.t < TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
      this.lastTap = null;
      this.zoomAt(slide, e.clientX, e.clientY, slide._scale > 1.05 ? 1 : DOUBLE_TAP_SCALE);
    } else {
      this.lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  }

  // A mouse can't scroll by dragging: pan a zoomed photo with it.
  onPointerDown(e) {
    const slide = this.slides[this.at];
    this.suppressClick = false;
    if (e.pointerType !== 'mouse' || e.button !== 0 || !slide || slide._scale <= 1.02) return;
    this.drag = { slide, x: e.clientX, y: e.clientY, moved: false };
  }

  onPointerMove(e) {
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) this.strip.setPointerCapture?.(e.pointerId); // only once it is a drag: a captured pointer sends its click to the strip, which would read as a tap beside the photo
    d.moved = true;
    this.suppressClick = true;
    d.slide.scrollLeft -= dx;
    d.slide.scrollTop -= dy;
    d.x = e.clientX;
    d.y = e.clientY;
  }

  onTouchStart(e) {
    const slide = this.slides[this.at];
    if (!slide) return;
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      this.dismiss = null;
      this.pinch = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, scale: slide._scale, slide };
      // Hold the scroll boxes still while two fingers are down.
      this.layer.classList.add('pinching');
    } else if (e.touches.length === 1 && !this.pinch) {
      const t = e.touches[0];
      this.dismiss = { x: t.clientX, y: t.clientY, mode: 'undecided', dy: 0, t: performance.now(), slide };
    }
  }

  onTouchMove(e) {
    if (this.pinch && e.touches.length >= 2) {
      e.preventDefault();
      const [a, b] = e.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      this.zoomAt(this.pinch.slide, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, (this.pinch.scale * dist) / this.pinch.dist);
      return;
    }
    const d = this.dismiss;
    if (!d || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - d.x;
    const dy = t.clientY - d.y;
    if (d.mode === 'undecided') {
      if (Math.hypot(dx, dy) < 8) return;
      // Only a downward, mostly vertical drag on an unzoomed photo closes; anything else is
      // the browser's to scroll.
      d.mode = d.slide._scale <= 1.02 && dy > 0 && Math.abs(dy) > Math.abs(dx) ? 'dismiss' : 'native';
    }
    if (d.mode !== 'dismiss') return;
    if (e.cancelable) e.preventDefault();
    d.dy = Math.max(0, dy);
    this.strip.style.transition = 'none';
    this.strip.style.transform = `translateY(${d.dy}px)`;
    this.layer.style.setProperty('--pv-dim', String(Math.max(0.2, 1 - d.dy / 500)));
  }

  onTouchEnd(e) {
    if (this.pinch && e.touches.length < 2) {
      this.pinch = null;
      this.layer.classList.remove('pinching');
    }
    const d = this.dismiss;
    if (!d || e.touches.length) return;
    this.dismiss = null;
    if (d.mode !== 'dismiss') return;
    const fast = d.dy / Math.max(1, performance.now() - d.t) > 0.5;
    if (d.dy > DISMISS_PX || (fast && d.dy > 40)) {
      this.strip.style.transition = reduceMotion() ? 'none' : 'transform 0.2s ease';
      this.strip.style.transform = `translateY(100%)`;
      this.hide();
    } else {
      this.layer.style.removeProperty('--pv-dim');
      this.strip.style.transition = reduceMotion() ? 'none' : 'transform 0.2s var(--ease)';
      this.strip.style.transform = '';
    }
  }

  // A touchpad pinch arrives as ctrl+wheel: zoom. Sideways two-finger swipes scroll the strip
  // natively (and a zoomed photo pans natively); only stray vertical scrolls are swallowed so
  // they don't move the page behind.
  onWheel(e) {
    if (!this.isOpen) return;
    const slide = this.slides[this.at];
    if (e.ctrlKey && slide) {
      e.preventDefault();
      this.zoomAt(slide, e.clientX, e.clientY, slide._scale * Math.exp(-e.deltaY * 0.01));
    } else if (slide && slide._scale <= 1.02 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
    } else if (slide && Math.abs(e.deltaX) > Math.abs(e.deltaY) && this.pastEnd(slide, e.deltaX)) {
      // A two-finger swipe past the first or last photo would otherwise reach the browser as
      // "go back" / "go forward". Nothing is left to scroll that way, so swallow it.
      e.preventDefault();
    }
  }

  // Would a sideways scroll of dx (positive: rightward) have nowhere left to go: the zoomed photo
  // is at its edge (or not zoomed) and the strip is at its first or last photo?
  pastEnd(slide, dx) {
    const room = (el) => (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft < el.scrollWidth - el.clientWidth - 1);
    if (slide._scale > 1.02 && room(slide)) return false;
    return !room(this.strip);
  }

  page(dir) {
    const i = this.at + dir;
    if (i < 0 || i >= this.slides.length) return;
    this.strip.scrollTo({ left: i * this.strip.clientWidth, behavior: reduceMotion() ? 'instant' : 'smooth' });
  }

  onKey(e) {
    if (!this.isOpen) return;
    // The viewer sits above everything: nothing underneath (Esc closing the article, arrows
    // stepping the feed) should see these keys.
    const slide = this.slides[this.at];
    const c = this.center();
    const key = e.key;
    let used = true;
    if (key === 'Escape') this.hide();
    else if (key === 'ArrowRight' && slide._scale <= 1.02) this.page(1);
    else if (key === 'ArrowLeft' && slide._scale <= 1.02) this.page(-1);
    else if (key === '+' || key === '=') this.zoomAt(slide, c.x, c.y, slide._scale * 1.5);
    else if (key === '-' || key === '_') this.zoomAt(slide, c.x, c.y, slide._scale / 1.5);
    else if (key === '0') this.zoomAt(slide, c.x, c.y, 1);
    else used = key.startsWith('Arrow') || key === 'j' || key === 'k' || key === '/';
    if (used) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
}
