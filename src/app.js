// Wires feeds, the article sheet, the explore panel and the back stack together
// (spec sections 5.6, 11, 12).
import { CONFIG } from './config.js';
import * as wiki from './wiki.js';
import { onStatus } from './api.js';
import { CategoryMenu } from './category-menu.js';
import { Feed, SearchFeed, SavedFeed } from './feed.js';
import { savedPages, onSavedChange } from './saved.js';
import { FeedView } from './feed-view.js';
import { PanelView } from './panel-view.js';
import { attachGestures } from './gestures.js';
import { routeFor, parseRoute } from './route.js';

const stage = document.getElementById('stage');
const toast = document.getElementById('toast');

wiki.setThumbWidth(wiki.pickThumbWidth(stage.clientWidth, window.devicePixelRatio || 1));
onStatus((status) => {
  toast.hidden = status !== 'waiting';
});

// views[depth] is the feed at that point in the back stack; null once dropped.
const views = [];
let depth = 0;

// The article sheet belongs to each column (FeedView), so it stays open, with its scroll
// position, while we are in a later column. These helpers look at the column on screen.
const article = {
  get isOpen() {
    return Boolean(views[depth]?.article.isOpen);
  },
};

// Page scrolling is locked while the sheet of the column on screen is open.
function syncModal() {
  document.body.classList.toggle('modal-open', article.isOpen);
}

const panel = new PanelView(stage, {
  onSearch: (query) => openFeed(() => SearchFeed.start(wiki, CONFIG, query)),
  onSavedPages: () => openFeed(async () => SavedFeed.start(wiki, CONFIG, savedPages())),
  onRequestClose: () => history.back(),
});

// Swipe back and forward: the feeds form a strip. The neighbouring feed sits just off one
// edge and both move together while dragging, positioned by CSS from --back or --fwd
// (0 to 1). Forward is only possible to feeds we backed out of; they are kept in memory,
// mirroring the browser's forward history.
const SLIDE_MS = 320;
let preview = null; // { view, timer }: the neighbour shown during a slide

function makeSlide(dir) {
  const target = () => views[dir === 'back' ? depth - 1 : depth + 1];
  const [incoming, outgoing] = dir === 'back' ? ['back-in', 'back-out'] : ['fwd-in', 'fwd-out'];
  const property = dir === 'back' ? '--back' : '--fwd';
  return {
    can: () => !article.isOpen && !panel.isOpen && Boolean(target()?.feed),
    start() {
      preview = target();
      preview.show();
      preview.root.classList.add(incoming);
      views[depth].root.classList.add(outgoing);
    },
    setProgress(progress, dragging) {
      stage.classList.toggle('dragging', dragging);
      stage.style.setProperty(property, String(Math.min(1, Math.max(0, progress))));
    },
    // Finish the slide, then let browser history do the real switch (popstate).
    commit() {
      this.setProgress(1, false);
      setTimeout(() => (dir === 'back' ? history.back() : history.forward()), SLIDE_MS);
    },
    cancel() {
      this.setProgress(0, false);
      const view = preview;
      setTimeout(() => {
        if (preview === view) {
          view.hide();
          resetSlide();
        }
      }, SLIDE_MS);
    },
  };
}

const backGesture = makeSlide('back');
const forwardGesture = makeSlide('forward');

function resetSlide() {
  preview = null;
  for (const view of views) view?.root.classList.remove('back-in', 'back-out', 'fwd-in', 'fwd-out');
  // No animation while snapping the variables back.
  stage.classList.add('dragging');
  stage.style.setProperty('--back', '0');
  stage.style.setProperty('--fwd', '0');
  requestAnimationFrame(() => stage.classList.remove('dragging'));
}

// A left drag with no next feed: the content nudges a few pixels, then springs back.
const nudgeGesture = {
  setPx(px, dragging) {
    stage.classList.toggle('dragging', dragging);
    views[depth]?.root.classList.add('nudge');
    stage.style.setProperty('--nudge', String(px));
  },
  release() {
    const view = views[depth];
    this.setPx(0, false);
    setTimeout(() => view?.root.classList.remove('nudge'), SLIDE_MS);
  },
};

attachGestures(stage, {
  blocked: () => article.isOpen || panel.isOpen,
  back: backGesture,
  forward: forwardGesture,
  nudge: nudgeGesture,
});

onSavedChange(() => {
  for (const view of views) view?.refreshSaved();
  for (const view of views) view?.article.refreshSaved();
});

const randomFeed = () => Feed.startRandom(wiki, CONFIG);

const categoryMenu = new CategoryMenu({
  onPick: (card, category) => swapFeed(() => Feed.openInCategory(wiki, CONFIG, card, category)),
});

// The address bar follows the card on screen (replaceState: no history entries, no events).
function syncUrl(view) {
  if (view !== views[depth] || !view.feed?.current) return;
  const route = routeFor(view.feed, view.feed.current);
  if (route && route !== location.hash) history.replaceState(history.state, '', route);
  document.title = view.feed.current.title;
}

// The feed a route points at. Anything that can't be found falls back, as the spec says: a
// page missing from its category opens in one of its own; a missing page opens the category
// at a random page; a missing category is a random starter category.
async function feedForRoute(route) {
  try {
    if (route?.kind === 'saved') return SavedFeed.start(wiki, CONFIG, savedPages());
    if (route?.kind === 'search') return await SearchFeed.start(wiki, CONFIG, route.query);
    if (route?.kind === 'alone') return await Feed.openAt(wiki, CONFIG, route.page);
    if (route?.kind === 'category') {
      const title = `Category:${route.category}`;
      if (route.page) {
        const found = await wiki.pageWithCategories(route.page);
        if (found) {
          const known = found.categories.find((c) => c.title === title);
          const feed = await Feed.locate(wiki, CONFIG, found.card, known ?? { title });
          return feed ?? (await Feed.openAt(wiki, CONFIG, route.page));
        }
      }
      const feed = await Feed.startIn(wiki, CONFIG, title);
      if (feed) return feed;
    }
  } catch (err) {
    console.warn('Could not open the link', err);
  }
  return randomFeed();
}

function makeView(load) {
  const view = new FeedView(stage, {
    load,
    onRandom: () => openFeed(randomFeed),
    onCurrent: syncUrl,
    onCategories: (card, host) => categoryMenu.toggle(card, views[depth]?.feed?.category ?? null, host),
    onOpen: openArticle,
    onSearch: openPanel,
    onFollow: (title) => openFeed(() => Feed.openAt(wiki, CONFIG, title)),
    onRequestClose: () => history.back(),
    onArticleChange: syncModal,
  });
  return view;
}

// Pushing a history entry discards the browser's forward history, so the feeds we
// could have gone forward to are dropped with it.
function dropForwardViews() {
  for (let d = depth + 1; d < views.length; d++) views[d]?.destroy();
  views.length = depth + 1;
}

// Entering a new feed scrolls the strip sideways: the old feed slides off to the left
// while the new one comes in from the right (the same layout as a forward swipe).
let enterTimer = null;
let enterPrevious = null; // the feed sliding out, hidden once the slide ends

function slideIntoNew(previous, view) {
  finishEnter();
  if (preview) resetSlide();
  enterPrevious = previous;
  previous?.root.classList.add('fwd-out');
  view.root.classList.add('fwd-in');
  stage.classList.add('dragging'); // start from --fwd: 0 without animating
  stage.style.setProperty('--fwd', '0');
  view.show();
  void stage.offsetWidth; // commit the starting position
  stage.classList.remove('dragging');
  stage.style.setProperty('--fwd', '1');
  enterTimer = setTimeout(() => {
    finishEnter();
    resetSlide();
  }, SLIDE_MS);
}

function finishEnter() {
  clearTimeout(enterTimer);
  if (enterPrevious && enterPrevious !== views[depth]) enterPrevious.hide();
  enterPrevious = null;
}

function openArticle(title) {
  dropForwardViews();
  views[depth].article.open(title);
  history.pushState({ depth, modal: title, panel: false }, '');
}

function openPanel() {
  if (panel.isOpen || article.isOpen || !views[depth]?.feed?.current) return;
  dropForwardViews();
  panel.show();
  history.pushState({ depth, modal: null, panel: true }, '');
  panel.focusSearch(); // ready to type (the focus handler selects any previous query)
}

// Push a new feed onto the back stack. Called from the panel, its history entry is reused,
// so back returns to the previous feed directly. Called from the article, the article's
// entry is kept: back returns to the previous feed with the article open as we left it.
// reuseEntry: the current history entry is not one of the column we are leaving, so it can
// be replaced. True when the panel is open (it pushed its own entry) or when the address bar
// was edited (the browser already made an entry). Otherwise (the dice, say) we push, so back
// returns to the column we left.
function openFeed(load, { reuseEntry = panel.isOpen } = {}) {
  const fromArticle = article.isOpen; // its sheet stays open in the column we leave
  panel.hide();
  const previous = views[depth];
  dropForwardViews();
  depth += 1;
  const state = { depth, modal: null, panel: false };
  if (fromArticle || !reuseEntry) history.pushState(state, '');
  else history.replaceState(state, '');
  views[depth] = makeView(load);
  slideIntoNew(previous, views[depth]);
  syncModal();

  const oldest = depth - CONFIG.maxFeedsInStack;
  if (oldest >= 0 && views[oldest]) {
    views[oldest].destroy();
    views[oldest] = null;
  }
}

// Picking another category replaces the feed in this column instead of adding one. The old
// feed stays (dimmed) until the new one has loaded, then the new one fades in over it. Back
// still goes to the previous column: the panel's history entry is reused, as in openFeed.
let swapToken = 0;

async function swapFeed(load) {
  const old = views[depth];
  const at = depth;
  const token = ++swapToken;
  panel.hide();
  history.replaceState({ depth, modal: null, panel: false }, '');
  old.root.classList.add('loading-swap');
  const view = makeView(load);
  await view.ready;
  if (token !== swapToken || depth !== at || views[at] !== old) {
    old.root.classList.remove('loading-swap');
    view.destroy();
    return;
  }
  // The old feed stays dimmed until the new one fully covers it, so it never brightens
  // mid-fade; it is removed when the fade-in ends (not on a timer that could cut it short).
  views[at] = view;
  syncUrl(view);
  view.root.classList.add('swap-in');
  view.show();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    old.destroy();
    view.root.classList.remove('swap-in');
  };
  view.root.addEventListener('animationend', finish, { once: true });
  setTimeout(finish, SLIDE_MS * 2);
}

window.addEventListener('popstate', (e) => {
  // An entry we didn't create: the address bar was edited, so open what it now points at.
  if (!e.state) {
    openFeed(() => feedForRoute(parseRoute(location.hash)), { reuseEntry: true });
    return;
  }
  const state = e.state ?? { depth: 0, modal: null, panel: false };
  if (state.depth !== depth) {
    finishEnter();
    views[depth]?.hide();
    depth = state.depth;
    // A feed dropped from the stack (or lost on reload) is replaced by a fresh random one.
    if (!views[depth]) views[depth] = makeView(randomFeed);
    views[depth].show();
    resetSlide();
  }
  // The column's own sheet is normally still open (or closed) as we left it; this makes
  // it match the history entry, which matters for entries reached by forward or reload.
  if (state.modal) views[depth]?.article.open(state.modal, { restore: true });
  else views[depth]?.article.close();
  syncModal();
  if (state.panel && !panel.isOpen) panel.show();
  else if (!state.panel && panel.isOpen) panel.hide();
});

window.addEventListener('keydown', (e) => {
  if (article.isOpen) {
    if (e.key === 'Escape') history.back();
    return;
  }
  if (panel.isOpen) {
    if (e.key === 'Escape') history.back();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'j') {
    e.preventDefault();
    views[depth]?.step(1);
  } else if (e.key === 'ArrowUp' || e.key === 'k') {
    e.preventDefault();
    views[depth]?.step(-1);
  } else if (e.key === '/' && views[depth]?.feed?.current) {
    e.preventDefault();
    openPanel();
    panel.focusSearch();
  } else if (e.key === 'ArrowRight' && backGesture.can()) {
    e.preventDefault();
    history.back();
  } else if (e.key === 'ArrowLeft' && forwardGesture.can()) {
    e.preventDefault();
    history.forward();
  }
});

history.replaceState({ depth: 0, modal: null, panel: false }, '');
views[0] = makeView(() => feedForRoute(parseRoute(location.hash)));
views[0].show();
