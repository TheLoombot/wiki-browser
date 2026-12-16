// One vertical, snap-scrolling feed of cards (spec sections 4, 5.2).
import { isPageSaved, togglePage, setSaveButton, savedPages } from './saved.js';
import { ArticleView } from './article-view.js';
import { introText, extraImages, subcategories } from './wiki.js';
import { chunkCaptions, CaptionPlayer } from './captions.js';
import { makeSlide, Slideshow } from './slideshow.js';
import { CardLoop, loopMs, slideMsFor } from './card-loop.js';
import { music } from './music.js';
import { trait } from './look.js';
import { look } from './look-settings.js';

// 'end' is only reached before the first search result; category feeds wrap (see feed.js).
const EDGE_TEXT = {
  category: {
    fwd: { end: 'End of category', limit: 'End of feed' },
    back: { end: 'Start of category', limit: 'End of feed' },
  },
  search: {
    fwd: { end: 'End of results', limit: 'End of feed' },
    back: { end: 'Start of results', limit: 'End of feed' },
  },
  list: {
    fwd: { end: 'End of list', limit: 'End of feed' },
    back: { end: 'Start of list', limit: 'End of feed' },
  },
  saved: {
    fwd: { end: 'End of saved pages' },
    back: { end: 'Start of saved pages' },
  },
};

// Quiet time after the last scroll event before we treat scrolling (a fling included) as over.
const SCROLL_IDLE_MS = 150;

const PALETTE_SIZE = 5; // tones in styles.css (--pal-N-bg / -fg / -deep-a / -deep-b)

const DICE_SLOW = 20; // degrees a second (one turn in 18 s)
const DICE_FAST = 110;
const DICE_LOADING = 1000; // while a random page loads (almost three turns a second)
const DICE_EASE_UP = 3.5; // how quickly the turn speeds up (per second; higher is quicker)
const DICE_EASE_DOWN = 9; // and runs down: the roll stops about 0.25 s after the page is ready
const DICE_ROLL = 1500; // degrees a second of roll at full loading speed (about four turns)
const DICE_SPIN = { angle: Math.random() * 360, speed: DICE_SLOW, target: DICE_SLOW, last: 0, roll: 0 };

// Downloads the saved pages as a JSON file (a list to pick editorial articles from later).
function exportSaved() {
  const pages = savedPages().map((p) => ({
    pageid: p.pageid,
    title: p.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
    description: p.description ?? null,
    savedAt: new Date(p.savedAt).toISOString(),
  }));
  const file = { exportedAt: new Date().toISOString(), count: pages.length, pages };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `wiki-cards-saved-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export class FeedView {
  // load: () => Promise<Feed>; onOpen(title) opens the article view;
  // onSearch() is the tap on the bar's search button (opens the explore panel).
  // onFollow(title), onRequestClose(), onArticleChange(): from this column's article sheet.
  constructor(container, { load, onRandom, onCurrent, onCategories, onSubcategories, onOpen, onSearch, onLook, onFollow, onRequestClose, onArticleChange }) {
    this.onOpen = onOpen;
    this.onLook = onLook;
    this.onRandom = onRandom;
    this.onCurrent = onCurrent;
    this.onSearch = onSearch;
    this.onCategories = onCategories;
    this.onSubcategories = onSubcategories;
    this.subs = null; // the subcategories offered by the bar, once known
    this.feed = null;
    this.cardEls = new Map();
    this.visible = false;

    // root holds the label and status outside the scroller, so the root can
    // slide sideways (panel gesture) without breaking the label's position.
    this.root = document.createElement('section');
    this.root.className = 'feed-wrap';
    this.root.hidden = true;
    this.label = document.createElement('div');
    this.label.className = 'feed-label';
    this.labelText = document.createElement('span');
    // Tapping the category's name lists its subcategories (when it has any).
    const openSubs = () => this.subs?.length && this.onSubcategories?.(this.feed.category, this.subs);
    this.labelText.addEventListener('click', openSubs);
    this.labelText.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSubs();
      }
    });
    const column = (className, ...buttons) => {
      const div = document.createElement('div');
      div.className = `bar-col ${className}`;
      div.append(...buttons);
      return div;
    };
    // Only in the saved pages feed (it is added to the bar and removed again in mount()):
    // downloads the saved list as a JSON file.
    this.exportButton = document.createElement('button');
    this.exportButton.type = 'button';
    this.exportButton.className = 'bar-export';
    this.exportButton.textContent = 'Export';
    this.exportButton.title = 'Download the saved pages as a JSON file';
    this.exportButton.addEventListener('click', () => exportSaved());
    this.musicButton = this.makeBarButton(
      'music-btn',
      'Unmute music',
      '<path d="M11 5 6 9H3v6h3l5 4z"/><path class="on" d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/><path class="off" d="m16 9 5 6M21 9l-5 6"/>',
      () => music.toggleMute(),
    );
    this.label.append(
      this.labelText,
      column(
        'bar-tools',
        this.makeBarButton(
          'bar-look', 'Look: palette and text styles',
          '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
          () => this.onLook?.(),
        ),
        this.musicButton,
        this.makeBarButton(
          'bar-search', 'Search and saved pages',
          '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
          () => this.onSearch(),
        ),
        this.makeDice(),
      ),
    );
    // Paging between pages floats over the photo, apart from the bar that is about the category.
    this.pager = column(
      'bar-pager',
      this.makeBarButton('bar-up', 'Previous page', '<path d="m6 15 6-6 6 6"/>', () => this.step(-1)),
      this.makeBarButton('bar-down', 'Next page', '<path d="m6 9 6 6 6-6"/>', () => this.step(1)),
    );
    this.status = document.createElement('div');
    this.status.className = 'feed-status';
    this.el = document.createElement('div');
    this.el.className = 'feed';
    this.trace = [];
    this.scrollTimer = null;
    this.captions = new CaptionPlayer(() => this.captionsMayRun());
    this.captionTimer = null;
    this.activeEl = null;
    this.cardTicket = 0;
    // The active card plays as a loop (card-loop.js): the bar over the category bar shows how far
    // through it is; at the end the slides, the captions and the bar all start over.
    this.progress = document.createElement('div');
    this.progress.className = 'loop-progress';
    this.progress.setAttribute('aria-hidden', 'true');
    this.progress.append(document.createElement('i'));
    this.label.append(this.progress);
    this.loop = new CardLoop({
      canRun: () => this.captionsMayRun() && !this.captions.held,
      onProgress: (fraction) => {
        this.progress.firstChild.style.transform = `scaleX(${fraction})`;
      },
      onTick: (ms) => {
        this.activeEl?.slideshow?.sync(ms);
        this.captions.sync(this.loop.duration - ms);
      },
      onWrap: () => this.restartLoop(),
      onRun: (running) => music.setPlaying(this, running),
    });
    // The soundtrack (music.js): the speaker button in the bar (built above), and the track's name
    // as a small link to Apple Music at the bottom of the card it plays for (so it scrolls away
    // with that card), which shows once a track is playing.
    this.syncMusic = () => {
      const mine = music.owner === this && music.track;
      // The speaker always works, even while the next track loads: muting now means the next
      // track starts silent. Only the credit waits for a track.
      this.musicButton.classList.toggle('muted', music.muted);
      const label = music.muted ? 'Unmute music' : 'Mute music';
      this.musicButton.setAttribute('aria-label', label);
      this.musicButton.title = label;
      const card = this.activeEl;
      if (mine && card) {
        if (!card.musicCredit) card.musicCredit = makeCredit();
        const link = card.musicCredit;
        link.href = music.track.url;
        link.textContent = `♫ ${music.track.title} — ${music.track.artist}`;
        if (!link.isConnected) card.append(link);
      }
    };
    music.onChange(this.syncMusic);
    this.syncMusic();
    // Holding a finger or the mouse button pauses captions, the slideshow and the zoom.
    const hold = (held) => {
      this.captions.hold(held);
      this.root.classList.toggle('held', held);
      this.activeEl?.slideshow?.refresh(); // pauses video clips
    };
    this.root.addEventListener('pointerdown', () => hold(true));
    // On the window: a drag captures the pointer elsewhere, so the root never sees its release.
    this.release = () => hold(false);
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, this.release);
    this.lastScroll = 0;
    this.pendingBack = []; // back batches held until scrolling stops
    this.pendingFwd = []; // likewise for forward batches
    this.el.addEventListener('scroll', () => {
      this.lastScroll = performance.now();
      clearTimeout(this.scrollTimer);
      this.scrollTimer = setTimeout(() => this.onScrollIdle(), SCROLL_IDLE_MS);
    });
    this.root.append(this.el, this.label, this.pager, this.status);
    container.append(this.root);
    // The article sheet belongs to this column: it moves with it and keeps its state
    // (scroll position, what's loaded) while the column is off screen.
    this.article = new ArticleView(this.root, { onFollow, onRequestClose, onChange: onArticleChange });

    // Resolves once the feed is mounted, or its error is showing.
    this.ready = this.start(load);
  }

  async start(load) {
    this.showStatus('Loading…');
    try {
      this.mount(await load());
      this.failed = false;
      this.pager.hidden = false;
    } catch (err) {
      console.error(err);
      // Nothing to page through: the arrows go, and the search and dice in the bar still work.
      this.failed = true;
      this.pager.hidden = true;
      this.showStatus(err.message || 'Something went wrong', err.noRetry ? null : () => this.start(load));
    }
  }

  showStatus(text, retry) {
    this.status.hidden = false;
    this.status.replaceChildren(textEl('p', text));
    if (retry) this.status.append(button('Retry', retry));
  }

  // A round icon button in the category bar.
  makeBarButton(className, label, paths, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bar-btn ${className}`;
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    b.addEventListener('click', onClick);
    return b;
  }

  // Turns the cube. The speed eases toward a target (fast while the pointer is over the button
  // or it has keyboard focus), so it speeds up and slows down without the turn ever jumping.
  spinDice(dice, spin) {
    // The turn is shared by every view's dice (a random page opens a new view, whose dice picks
    // up exactly where the last one was).
    const st = DICE_SPIN;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const draw = () => spin.style.setProperty('transform', `rotate3d(1, 0.1, 0, ${st.roll}deg) rotate3d(0.35, 1, 0.2, ${st.angle}deg)`);
    draw();
    if (still) return;
    const fast = () => {
      st.target = DICE_FAST;
    };
    const slow = () => {
      st.target = DICE_SLOW;
    };
    dice.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && fast());
    dice.addEventListener('pointerleave', slow);
    dice.addEventListener('focus', () => dice.matches(':focus-visible') && fast());
    dice.addEventListener('blur', slow);
    const tick = (now) => {
      this.diceFrame = requestAnimationFrame(tick);
      if (this.root.hidden || document.hidden) return;
      const dt = Math.min(0.1, Math.max(0, (now - st.last) / 1000));
      st.last = now; // a second dice drawing in the same frame sees dt = 0
      const rolling = this.root.classList.contains('loading-blank') && !this.root.classList.contains('roll-done');
      const target = rolling ? DICE_LOADING : st.target;
      st.speed += (target - st.speed) * (1 - Math.exp(-dt * (target < st.speed ? DICE_EASE_DOWN : DICE_EASE_UP)));
      st.angle = (st.angle + Math.min(st.speed, DICE_FAST) * dt) % 360; // the roll takes over above this
      // The roll: the whole cube turns over and over about one fixed horizontal axis, the way a
      // die rolls along a table. Its rate follows the loading speed above the hover speed, so it
      // eases in with the burst and runs down with it, and the cube just stays wherever it
      // stops (no settling back to a fixed pose). The margin keeps it from creeping while the
      // pointer hovers, since the speed never quite falls below the hover speed.
      const k = Math.max(0, (st.speed - DICE_FAST * 1.3) / (DICE_LOADING - DICE_FAST));
      if (k > 0) st.roll = (st.roll + DICE_ROLL * k * dt) % 360;
      draw();
    };
    st.last = performance.now();
    this.diceFrame = requestAnimationFrame(tick);
  }

  // The dice button, at the right end of the category bar: a cube that turns slowly, so three
  // faces show at a time. Faces are laid out so opposite faces add up to 7, as on a real die.
  makeDice() {
    const pips = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
    const face = (name, n) =>
      `<i class="die-face die-${name}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => (pips[n].includes(c) ? '<b></b>' : '<s></s>')).join('')}</i>`;
    const dice = document.createElement('button');
    dice.type = 'button';
    dice.className = 'bar-btn feed-random';
    dice.setAttribute('aria-label', 'Random page');
    dice.title = 'Random page';
    dice.innerHTML =
      '<span class="die" aria-hidden="true"><span class="die-spin">' +
      face('front', 2) + face('right', 3) + face('back', 5) + face('left', 4) + face('top', 1) + face('bottom', 6) +
      '</span></span>';
    dice.addEventListener('click', () => this.onRandom());
    this.spinDice(dice, dice.querySelector('.die-spin'));
    return dice;
  }

  // Points the triangle after the name up (list closed) or down (list open).
  setSubsOpen(open) {
    this.labelText.classList.toggle('subs-open', open);
    this.labelText.setAttribute('aria-expanded', String(open));
  }

  // The bar's name becomes a button, with a chevron, once the category is known to have
  // subcategories with pages of their own (one cached call; nothing changes if it fails).
  offerSubcategories(feed) {
    this.subs = null;
    this.labelText.classList.remove('has-subs');
    this.labelText.removeAttribute('role');
    this.labelText.removeAttribute('tabindex');
    this.labelText.removeAttribute('aria-haspopup');
    if (feed.kind !== 'category' || feed.alone || !feed.category) return;
    subcategories(feed.category).then(
      (subs) => {
        if (this.feed !== feed || !subs.length) return;
        this.subs = subs;
        this.labelText.classList.add('has-subs');
        this.labelText.setAttribute('role', 'button');
        this.labelText.tabIndex = 0;
        this.labelText.setAttribute('aria-haspopup', 'menu');
        this.labelText.title = `${feed.label}: ${subs.length} ${subs.length === 1 ? 'subcategory' : 'subcategories'}`;
      },
      () => {},
    );
  }

  mount(feed) {
    this.feed = feed;
    if (feed.kind === 'saved') this.labelText.after(this.exportButton);
    else this.exportButton.remove();
    this.status.hidden = true;
    // The bar's tone belongs to the category, so it is the same on every card and every visit.
    this.root.dataset.pal = String(trait(feed.label ?? '', 'bar-tone', PALETTE_SIZE));
    this.labelText.textContent = feed.label ?? '';
    this.labelText.title = feed.label ?? ''; // the full name, when the bar cuts it off
    this.offerSubcategories(feed);

    this.edges = { back: this.makeEdge('back'), fwd: this.makeEdge('fwd') };
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: this.el,
      threshold: 0.6,
    });
    const cardEls = feed.cards.map((c) => this.renderCard(c));
    this.el.append(this.edges.back, ...cardEls, this.edges.fwd);
    for (const el of [this.edges.back, ...cardEls, this.edges.fwd]) this.observer.observe(el);
    this.updateEdge('back');
    this.updateEdge('fwd');

    feed.on((event) => this.onFeedEvent(event));
    if (this.visible) this.scrollToCurrent();
    this.prefetch();
  }

  onFeedEvent(event) {
    if (event.type === 'state') {
      this.updateEdge(event.side);
      return;
    }
    const els = event.cards.map((c) => this.renderCard(c));
    this.log('insert', { side: event.side, n: els.length, scrollTop: this.el.scrollTop });
    if (this.visible && performance.now() - this.lastScroll < SCROLL_IDLE_MS) {
      // Writing scrollTop (back) or growing the content (fwd) mid-fling leaves the browser's
      // pending snap point at its old pixel offset, which can now hold a different card (we
      // landed 20 cards off, and once 5 back). Wait for the scroll to stop.
      (event.side === 'fwd' ? this.pendingFwd : this.pendingBack).push(els);
      this.log('deferred', { side: event.side, n: els.length });
    } else if (event.side === 'fwd') {
      this.insertFwd(els);
    } else {
      this.insertBack(els);
    }
  }

  insertFwd(els) {
    const edge = this.edges.fwd;
    // If the reader has scrolled to the "Loading…" edge, the browser is snapped to that element,
    // and when the cards arrive it re-snaps to the edge's new place at the end of them: a jump
    // of a whole batch (logged 2026-12-13: card 1 to card 41). Land on the first new card instead.
    const onEdge = this.visible && this.el.scrollTop > edge.offsetTop - edge.offsetHeight / 2;
    edge.before(...els);
    for (const el of els) this.observer.observe(el);
    if (onEdge && els.length) {
      this.el.scrollTop = els[0].offsetTop;
      this.log('landed', { side: 'fwd', uid: els[0].dataset.uid, scrollTop: this.el.scrollTop });
    }
  }

  insertBack(els) {
    // Keep the card on screen in place while cards are inserted above it.
    // Set the position absolutely rather than adding the inserted height:
    // browsers may also adjust (scroll anchoring, re-snapping) and the two would add up.
    const anchor = this.visibleItem();
    const offset = anchor ? this.el.scrollTop - anchor.offsetTop : 0;
    const edge = this.edges.back;
    // Likewise at the top: a reader on the "Loading…" edge lands on the card just above the old
    // first one (the last of the new cards), not back on the edge at the top of the whole batch.
    const onEdge = this.visible && els.length > 0 && this.el.scrollTop < edge.offsetTop + edge.offsetHeight / 2;
    edge.after(...els);
    if (onEdge) this.el.scrollTop = els.at(-1).offsetTop;
    else if (anchor) this.el.scrollTop = anchor.offsetTop + offset;
    this.log('compensated', { anchor: anchor?.dataset.uid ?? anchor?.dataset.edge, offset, scrollTop: this.el.scrollTop });
    for (const el of els) this.observer.observe(el);
  }

  onScrollIdle() {
    for (const els of this.pendingFwd.splice(0)) this.insertFwd(els);
    for (const els of this.pendingBack.splice(0)) this.insertBack(els);
    this.checkLanding();
  }

  onIntersect(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const side = entry.target.dataset.edge;
      if (side) {
        if (this.feed[side].state === 'idle') this.feed.load(side);
      } else {
        const before = this.feed.index;
        this.feed.setCurrent(Number(entry.target.dataset.uid));
        this.traceCurrent(before, entry);
        if (entry.intersectionRatio >= 0.6) this.activate(entry.target);
        this.prefetch();
      }
    }
  }

  prefetch() {
    const wants = this.feed.wantsMore();
    if (wants.back) this.feed.load('back');
    if (wants.fwd) this.feed.load('fwd');
  }

  makeEdge(side) {
    const el = document.createElement('div');
    el.className = 'edge';
    el.dataset.edge = side;
    return el;
  }

  updateEdge(side) {
    const el = this.edges[side];
    const { state, error } = this.feed[side];
    if (state === 'error') {
      el.replaceChildren(
        textEl('p', error?.message || 'Couldn’t load more'),
        button('Retry', () => this.feed.load(side)),
      );
    } else {
      el.replaceChildren(textEl('p', EDGE_TEXT[this.feed.kind][side][state] ?? 'Loading…'));
    }
  }

  renderCard(card) {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.uid = card.uid;
    el.dataset.pageid = card.pageid;
    el.dataset.title = card.title;
    // Every trait below is chosen from the title alone, each by its own hash (see look.js).
    const pick = (name, n) => trait(card.title, name, n);
    el.style.setProperty('--kb-x', `${(pick('kb-x', 7) - 3) * 1.4 || 3}%`);
    el.style.setProperty('--kb-y', `${(pick('kb-y', 5) - 2) * 1.2 || 2}%`);
    if (pick('zoom-out', 2)) el.classList.add('zoom-out');
    const tone = pick('tone', PALETTE_SIZE);
    el.dataset.pal = String(tone);
    // Captions get a different tone from the card's own, and sit higher or lower from
    // card to card, centred 10–30% of the way up from the top of the bar (all cards).
    el.dataset.cap = String((tone + 1 + pick('caption-tone', PALETTE_SIZE - 1)) % PALETTE_SIZE);
    // Three cards in five show their captions word by word. Half of those keep a box behind each
    // word as it appears ("boxes"); the other half show every line's box up front and fill it
    // word by word ("lines"). ?words=lines or ?words=boxes forces one on every card.
    el.dataset.words = FORCED_WORD_LOOK || pick('words', 5) < 3 ? '1' : '';
    el.dataset.wordLook = FORCED_WORD_LOOK ?? (pick('word-look', 2) ? 'lines' : 'boxes');
    // One card in four has outlined letters instead of a coloured box.
    el.dataset.outline = pick('outline', 4) === 0 ? '1' : '';
    el.autoCaption = { words: el.dataset.words, wordLook: el.dataset.wordLook, outline: el.dataset.outline };
    // (percent of the space above the bar, from its top edge: nine steps from 10% to 30%)
    const up = (10 + pick('caption-height', 9) * 2.5) / 100;
    el.style.setProperty('--sub-top', `calc((100% - var(--bar-h)) * ${1 - up})`);
    const subtitle = document.createElement('div');
    subtitle.className = 'subtitle';
    subtitle.setAttribute('aria-hidden', 'true');
    subtitle.append(document.createElement('span'));
    el.subtitle = subtitle;
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Open article: ${card.title}`);

    el.card = card;
    const textOnly = () => {
      el.lead = null;
      el.slideshow?.stop();
      el.classList.remove('has-image');
      delete el.dataset.heading;
      el.replaceChildren(textEl('h2', card.title));
      if (card.description) el.append(textEl('p', card.description));
      // Typographic treatment, chosen from the title (?text=0, 1, 2 or 3 forces one, to compare).
      el.dataset.type = FORCED_TEXT_STYLE ?? String(pick('text-type', 4));
      if (el.dataset.type === '2') stackWords(el.querySelector('h2'), card.title);
      if (el.dataset.type === '3') el.querySelector('h2').replaceChildren(textEl('span', card.title));
      el.dataset.long = card.title.length > 28 ? '1' : '';
      el.autoTitle = titleStyleOf(el);
      if (el.saveButton) el.append(el.saveButton, el.catsButton);
      el.append(subtitle);
    };

    if (card.image) {
      el.classList.add('has-image');
      const lead = makeSlide({ ...card.image, onError: textOnly });
      lead.classList.add('show');
      el.lead = lead;
      const caption = document.createElement('div');
      caption.className = 'card-caption';
      const heading = textEl('h2', card.title);
      caption.append(heading);
      if (card.description) caption.append(textEl('p', card.description));
      // The title's typography, chosen from the title like the text-only cards' (the original
      // look is two of the six slots; ?heading=poster (or stacked, marker, index) forces one).
      const style = FORCED_PHOTO_HEADING ?? PHOTO_HEADINGS[pick('photo-heading', PHOTO_HEADINGS.length)];
      el.dataset.heading = style;
      if (style === 'stacked') stackWords(heading, card.title);
      if (style === 'marker') heading.replaceChildren(textEl('span', card.title));
      el.dataset.long = card.title.length > 28 ? '1' : '';
      el.autoTitle = titleStyleOf(el);
      el.append(lead, caption);
    } else {
      textOnly();
    }

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'card-save';
    save.dataset.pageid = card.pageid;
    save.addEventListener('click', (e) => {
      e.stopPropagation();
      // In the saved pages feed, unsaving removes the card (after asking).
      if (this.feed?.kind === 'saved' && isPageSaved(card.pageid)) {
        if (!window.confirm(`Remove “${card.title}” from saved pages?`)) return;
        togglePage(card);
        this.removeCard(card);
        return;
      }
      togglePage(card);
    });
    save.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); // not the card's open-article keys
    });
    setSaveButton(save, isPageSaved(card.pageid), card.title);
    const cats = document.createElement('button');
    cats.type = 'button';
    cats.className = 'card-cats';
    cats.setAttribute('aria-label', 'Page details');
    cats.title = 'Page details';
    cats.innerHTML =
      '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>';
    cats.addEventListener('click', (e) => {
      e.stopPropagation(); // never falls through to the card (which would open the article)
      this.onCategories(card, el);
    });
    cats.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
    el.append(save, cats, subtitle);
    el.saveButton = save;
    el.catsButton = cats;

    el.addEventListener('click', () => this.onOpen(card.title));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.onOpen(card.title);
      }
    });
    // A look picked for this page in the look menu stays picked while the app is open.
    const picked = CARD_LOOK.get(card.title);
    if (picked?.caption) setCaptionLook(el, picked.caption);
    if (picked?.title) setTitleLook(el, picked.title);
    this.cardEls.set(card.uid, el);
    return el;
  }

  // What the look menu shows for the card on screen, or null when there is none.
  lookInfo() {
    const el = this.activeEl;
    if (!el?.card) return null;
    const picked = CARD_LOOK.get(el.card.title) ?? {};
    return {
      title: el.card.title,
      hasImage: el.classList.contains('has-image'),
      caption: picked.caption ?? 'auto',
      titleStyle: picked.title ?? 'auto',
      // What Auto means for this page (its own pick from the title), whatever is shown now.
      autoCaption: captionModeOf(el.autoCaption),
      autoTitle: el.autoTitle,
    };
  }

  // patch: { caption?, title? }, each a style name or 'auto' (back to the title's own choice).
  setCardLook(patch) {
    const el = this.activeEl;
    if (!el?.card) return;
    const picked = { ...CARD_LOOK.get(el.card.title) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === 'auto') delete picked[key];
      else picked[key] = value;
    }
    if (Object.keys(picked).length) CARD_LOOK.set(el.card.title, picked);
    else CARD_LOOK.delete(el.card.title);
    setCaptionLook(el, picked.caption ?? 'auto');
    setTitleLook(el, picked.title ?? 'auto');
    if (patch.caption !== undefined) this.restartCaptions();
  }

  // The look menu changed a setting: captions pick up the new speed, or stop and start.
  applyLookSettings() {
    this.restartCaptions();
  }

  async restartCaptions() {
    this.captions.stop();
    const el = this.activeEl;
    if (!el) return;
    if (!el.chunks) await this.loadCaptions(el);
    if (el === this.activeEl) this.playCaptions(el);
  }

  // The loop reached its end: captions begin again, and a card with a single picture starts its
  // zoom over (slideshows go back to their first slide by themselves, from the clock).
  restartLoop() {
    const el = this.activeEl;
    if (!el) return;
    this.captions.stop();
    this.playCaptions(el);
    music.restart(this);
    if (el.lead && !el.slideshow?.running) {
      el.lead.classList.remove('show');
      void el.lead.offsetWidth;
      el.lead.classList.add('show');
    }
  }

  // The card settled on screen: start its Ken Burns zoom (CSS, via .active) and, after a
  // short pause so fast scrolling doesn't fetch for every card, its captions.
  activate(el) {
    if (el === this.activeEl) return;
    const previous = this.activeEl;
    this.activeEl = el;
    this.onCurrent?.(this);
    // Let the old card finish scrolling out before its photo is reset, so it doesn't jump.
    setTimeout(() => {
      if (previous === this.activeEl) return;
      previous?.classList.remove('active');
      previous?.musicCredit?.remove(); // it stays with its card while the card scrolls out
      this.stopSlides(previous);
    }, 700);
    el.classList.add('active');
    this.captions.stop();
    this.loop.stop();
    music.stop(this);
    this.cardTicket++; // a beginCard still waiting for an earlier card must not start anything
    clearTimeout(this.captionTimer);
    this.captionTimer = setTimeout(() => this.beginCard(el), 600);
  }

  // Once the card's slides and captions are known, its loop starts: as long as its slides
  // need, or about 15 seconds when there is nothing to cross-fade between.
  async beginCard(el) {
    const ticket = ++this.cardTicket;
    await Promise.all([this.loadCaptions(el), this.startSlides(el)]);
    // Another card took over, or the feed was quieted (the dice) or hidden, while we waited.
    if (ticket !== this.cardTicket || el !== this.activeEl) return;
    this.loop.start(this.loopLength(el));
    this.playCaptions(el);
    music.start(this, el.dataset.title, () => ticket === this.cardTicket);
    // The next cards' tracks start loading now, so swiping on has no wait.
    const near = [el.nextElementSibling, el.nextElementSibling?.nextElementSibling, el.previousElementSibling];
    music.prefetch(near.filter((n) => n?.classList.contains('card')).map((n) => n.dataset.title));
  }

  // Sound is only allowed while the loop runs: not while a finger is down, an article or panel
  // is open, or the feed is off screen (music.js starts a track paused otherwise; the loop's
  // clock resumes it).
  musicMayPlay() {
    return this.captionsMayRun() && !this.captions.held;
  }

  loopLength(el) {
    return loopMs(el.slideshow ? el.slideshow.slides.length : 1, el.dataset.title);
  }

  // Cards with more slides available (photos, GIFs, short clips) cross-fade through them; see
  // slideshow.js. The extra slides are fetched once the card has settled.
  async startSlides(el) {
    try {
      // A page with no lead image may still have photos further down: use the biggest as the lead.
      if (!el.lead && !el.imageLookedUp) {
        el.imageLookedUp = true;
        const found = await extraImages(Number(el.dataset.pageid), null);
        const best = found.find((slide) => slide.kind === 'image');
        if (best) this.adoptImage(el, best);
      }
      if (!el.lead) return;
      if (!el.slideshow) {
        const lead = el.lead;
        el.slideshow = new Slideshow(el, lead, {
          canRun: () => this.captionsMayRun(),
          isHeld: () => this.captions.held,
          slideMs: slideMsFor(el.dataset.title),
          onChange: () => {
            if (el === this.activeEl) this.loop.setDuration(this.loopLength(el));
          },
        });
        const found = await extraImages(Number(el.dataset.pageid), lead.media.getAttribute('src'));
        if (found.length) {
          const slides = found.map((slide) => makeSlide(slide));
          lead.after(...slides.slice().reverse()); // keep DOM order = play order
          el.slideshow.add(slides);
        }
      }
      if (el === this.activeEl) el.slideshow.start();
    } catch (err) {
      console.warn('No extra slides', err);
    }
  }

  // Turn a text-only card into an image card, fading the photo in over the gradient.
  adoptImage(el, image) {
    const caption = document.createElement('div');
    caption.className = 'card-caption';
    const [title, description] = [el.querySelector('h2'), el.querySelector(':scope > p')];
    caption.append(...[title, description].filter(Boolean));
    const lead = makeSlide({
      ...image,
      onError: () => {
        // Back to text: put the title and description back as they were.
        el.lead = null;
        el.slideshow?.stop();
        el.classList.remove('has-image');
        lead.remove();
        el.prepend(...caption.childNodes);
        caption.remove();
      },
    });
    el.lead = lead;
    el.classList.add('has-image');
    el.prepend(lead, caption);
    void lead.offsetWidth; // start the fade from opacity 0
    lead.classList.add('show');
  }

  stopSlides(el) {
    el?.slideshow?.stop();
  }

  // Fetch the card's caption lines (once). Nothing is fetched while captions are off.
  async loadCaptions(el) {
    if (look.captions === 'off') return [];
    if (el.chunks) return el.chunks;
    try {
      el.chunks = chunkCaptions(await introText(Number(el.dataset.pageid)));
    } catch (err) {
      console.warn('No captions', err);
      el.chunks = [];
    }
    return el.chunks;
  }

  playCaptions(el) {
    if (look.captions === 'off' || !el.chunks) return;
    this.captions.play(el.subtitle, el.chunks, el.dataset.words === '1', el.dataset.title, this.loop.duration - this.loop.elapsed);
  }

  // Captions only advance while this feed is showing and nothing covers the card.
  captionsMayRun() {
    return (
      this.visible &&
      !this.article.isOpen &&
      !document.querySelector('.panel-scrim.open')
    );
  }

  removeCard(card) {
    // The saved feed loops, so a page can be on screen more than once: drop every copy.
    if (this.feed.kind === 'saved') {
      this.feed.dropPage(card.pageid);
      for (const copy of this.feed.cards.filter((c) => c.pageid === card.pageid)) this.removeOne(copy);
    } else {
      this.removeOne(card);
    }
    if (!this.feed.cards.length) {
      this.labelText.textContent = '';
      this.showStatus('No saved pages left');
    }
  }

  removeOne(card) {
    const el = this.cardEls.get(card.uid);
    if (!el) return;
    if (el === this.activeEl) {
      this.captions.stop();
      this.loop.stop();
      music.stop(this);
      this.activeEl = null;
    }
    this.observer.unobserve(el);
    el.remove();
    this.cardEls.delete(card.uid);
    this.feed.remove(card.uid);
  }

  // Called when the saved list changes: refresh the bookmark on each card.
  refreshSaved() {
    for (const button of this.el.querySelectorAll('.card-save')) {
      const title = button.closest('.card')?.querySelector('h2')?.textContent ?? '';
      setSaveButton(button, isPageSaved(Number(button.dataset.pageid)), title);
    }
  }

  // The card or edge marker at the top of the viewport.
  visibleItem() {
    const top = this.el.scrollTop;
    for (const el of this.el.querySelectorAll(':scope > .card, :scope > .edge')) {
      if (el.offsetTop + el.offsetHeight > top) return el;
    }
    return null;
  }

  scrollToCurrent() {
    const el = this.feed && this.cardEls.get(this.feed.current?.uid);
    if (el) {
      this.log('scrollToCurrent', { uid: this.feed.current.uid, to: el.offsetTop, from: this.el.scrollTop });
      this.el.scrollTop = el.offsetTop;
    }
  }

  // Debugging aid for the wrong-card bug (spec section 14): keep the last events, and once
  // scrolling has settled warn if the card on screen is not the one the feed thinks is current.
  log(type, data = {}) {
    this.trace.push({ t: Math.round(performance.now()), type, ...data });
    if (this.trace.length > 20) this.trace.shift();
  }

  // The tracked card follows the screen, so a jump shows up as a change of more than one
  // card, or a reversal of direction right after cards were inserted or we scrolled ourselves.
  traceCurrent(before, entry) {
    const delta = this.feed.index - before;
    this.log('current', { uid: entry.target.dataset.uid, ratio: +entry.intersectionRatio.toFixed(2), delta, scrollTop: this.el.scrollTop });
    if (!delta) return;
    const now = performance.now();
    const ours = this.trace.some(
      (e) => ['insert', 'compensated', 'scrollToCurrent'].includes(e.type) && now - e.t < 600,
    );
    const reversed = this.lastDelta && Math.sign(delta) !== Math.sign(this.lastDelta);
    this.lastDelta = delta;
    if (Math.abs(delta) > 1 || (reversed && ours)) {
      console.warn('Card jump?', { delta, reversed, ours }, JSON.stringify(this.trace));
    }
  }

  checkLanding() {
    if (!this.visible || !this.feed?.current) return;
    const shown = this.visibleItem();
    const uid = shown?.dataset.uid;
    if (uid === undefined || Number(uid) === this.feed.current.uid) return;
    console.warn('Wrong card? on screen:', uid ?? shown?.dataset.edge, 'current:', this.feed.current.uid, this.trace);
  }

  step(delta) {
    // To the neighbour of the card nearest the top, at its exact position: scrolling by a screen
    // height from mid-swipe would land that far off a card boundary.
    const items = [...this.el.querySelectorAll(':scope > .card, :scope > .edge')];
    const top = this.el.scrollTop;
    let at = 0;
    items.forEach((el, i) => {
      if (Math.abs(el.offsetTop - top) < Math.abs(items[at].offsetTop - top)) at = i;
    });
    const target = items[at + delta];
    if (target) this.el.scrollTo({ top: target.offsetTop, behavior: 'smooth' });
  }

  // Another feed is about to replace this one (the dice, a new category): the soundtrack and its
  // credit go now, not when the old feed is finally removed.
  quiet() {
    this.stopCard();
  }

  // Everything the active card is playing stops, including a start that is still being prepared.
  stopCard() {
    this.cardTicket++;
    clearTimeout(this.captionTimer);
    this.loop.stop();
    this.captions.stop();
    music.stop(this);
    this.activeEl?.musicCredit?.remove();
  }

  // Back on screen (or the replacement was cancelled): the active card plays again from its start.
  resumeMusic() {
    if (this.activeEl && this.visible) this.beginCard(this.activeEl);
  }

  show() {
    this.visible = true;
    this.root.hidden = false;
    this.resumeMusic();
    this.article.restoreScroll();
    requestAnimationFrame(() => this.scrollToCurrent());
  }

  hide() {
    this.visible = false;
    this.stopCard();
    this.article.saveScroll();
    this.root.hidden = true;
  }

  destroy() {
    music.stop(this);
    music.offChange(this.syncMusic);
    for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, this.release);
    this.observer?.disconnect();
    cancelAnimationFrame(this.diceFrame);
    this.root.remove();
  }
}

// The small link to the track in Apple Music at the bottom of a card (see syncMusic). A tap on it
// must not fall through to the card, which would open the article.
function makeCredit() {
  const link = document.createElement('a');
  link.className = 'music-credit';
  link.target = '_blank';
  link.rel = 'noopener';
  link.title = 'Open in Apple Music';
  for (const type of ['click', 'keydown']) link.addEventListener(type, (e) => e.stopPropagation());
  return link;
}

// ?text=N (before the #, or tacked onto the end of a permanent link) forces one text-only style.
// Read once at load: the address bar is rewritten as the cards change.
const FORCED_TEXT_STYLE =
  new URLSearchParams(location.search).get('text') ?? location.hash.match(/[?&]text=(\d)/)?.[1] ?? null;

// ?words=lines|boxes (like ?text=) forces word-by-word captions in one look on every card.
const FORCED_WORD_LOOK = (() => {
  const wanted = new URLSearchParams(location.search).get('words') ?? location.hash.match(/[?&]words=(\w+)/)?.[1];
  return wanted === 'lines' || wanted === 'boxes' ? wanted : null;
})();

// How a photo card sets its title (data-heading; styles.css): the original, plus the text-only
// cards' poster, stacked-words and highlighter looks, and a ruled index.
const PHOTO_HEADINGS = ['classic', 'classic', 'poster', 'stacked', 'marker', 'index'];
const FORCED_PHOTO_HEADING = (() => {
  const wanted = new URLSearchParams(location.search).get('heading') ?? location.hash.match(/[?&]heading=(\w+)/)?.[1];
  return PHOTO_HEADINGS.includes(wanted) ? wanted : null;
})();

// Looks picked in the look menu, by page title (kept until the page is closed).
const CARD_LOOK = new Map();

// A caption look ({ outline, words, wordLook }, as on a card's dataset) as one name: whole,
// boxes, lines or outline.
function captionModeOf({ outline, words, wordLook }) {
  if (outline === '1') return 'outline';
  return words === '1' ? wordLook : 'whole';
}

// mode: whole, boxes, lines, outline, or auto (what the title picked).
function setCaptionLook(el, mode) {
  const auto = el.autoCaption;
  if (mode === 'auto') {
    Object.assign(el.dataset, auto);
    return;
  }
  el.dataset.outline = mode === 'outline' ? '1' : '';
  el.dataset.words = mode === 'boxes' || mode === 'lines' ? '1' : mode === 'outline' ? auto.words : '';
  if (mode === 'boxes' || mode === 'lines') el.dataset.wordLook = mode;
}

// Photo cards name their title look in data-heading; text-only cards number theirs in data-type.
const TEXT_TYPES = { poster: '0', index: '1', stacked: '2', marker: '3' };
const titleStyleOf = (el) =>
  el.classList.contains('has-image') ? el.dataset.heading : (Object.keys(TEXT_TYPES).find((k) => TEXT_TYPES[k] === el.dataset.type) ?? 'poster');

// style: classic (photo cards only), poster, index, stacked, marker, or auto.
function setTitleLook(el, style) {
  const wanted = style === 'auto' ? el.autoTitle : style;
  if (!wanted || wanted === titleStyleOf(el)) return;
  const photo = el.classList.contains('has-image');
  if (!photo && !(wanted in TEXT_TYPES)) return;
  const h2 = el.querySelector('h2');
  if (!h2) return;
  const title = el.card.title;
  h2.replaceChildren(title);
  h2.removeAttribute('aria-label');
  if (photo) el.dataset.heading = wanted;
  else el.dataset.type = TEXT_TYPES[wanted];
  if (wanted === 'stacked') stackWords(h2, title);
  if (wanted === 'marker') h2.replaceChildren(textEl('span', title));
}

// The "stacked words" style: the title in at most four lines, one or two words each, each
// line its own span (styled by position in styles.css). Short words (of, the, D.) join the next.
function stackWords(h2, title) {
  const words = title.split(/\s+/).filter(Boolean);
  const joined = [];
  for (let i = 0; i < words.length; i++) {
    let line = words[i];
    while (line.length <= 3 && i + 1 < words.length) line += ` ${words[++i]}`;
    joined.push(line);
  }
  const lines = [];
  const per = Math.ceil(joined.length / 4);
  for (let i = 0; i < joined.length; i += per) lines.push(joined.slice(i, i + per).join(' '));
  h2.replaceChildren(...lines.map((line) => textEl('span', line)));
  h2.setAttribute('aria-label', title);
}

function textEl(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function button(label, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}
