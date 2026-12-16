// Wires feeds, the article sheet, the explore panel and the back stack together
// (spec sections 5.6, 11, 12).
import { CONFIG } from './config.js';
import * as wiki from './wiki.js';
import { onStatus } from './api.js';
import { CategoryMenu } from './category-menu.js';
import { Feed, SearchFeed, SavedFeed, ListFeed } from './feed.js';
import { loadList } from './lists.js';
import { savedPages, onSavedChange } from './saved.js';
import { FeedView } from './feed-view.js';
import { photoViewer } from './article-view.js';
import { LookMenu } from './look-menu.js';
import { onLookChange } from './look-settings.js';
import { PanelView } from './panel-view.js';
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
  // The search runs before the column opens: a search with no results says so under the box and
  // leaves you where you were, instead of opening a dead page.
  onSearch: async (query) => {
    try {
      const feed = await SearchFeed.start(wiki, CONFIG, query);
      openFeed(async () => feed);
      return null;
    } catch (err) {
      console.error(err);
      return { error: err.noRetry ? err.message : 'Search failed. Check your connection and try again.' };
    }
  },
  onSavedPages: () => openFeed(async () => SavedFeed.start(wiki, CONFIG, savedPages())),
  onRequestClose: () => panel.hide(),
});

// Back and forward are the browser's own (buttons, edge swipe, trackpad swipe, Alt+arrows);
// the app only animates the move. The feeds form a strip: the neighbouring feed sits just off
// one edge and both slide together, positioned by CSS from --back or --fwd (0 to 1). Forward
// is only possible to feeds we backed out of; they are kept in memory, mirroring the
// browser's forward history.
const SLIDE_MS = 320;

function resetSlide() {
  for (const view of views) view?.root.classList.remove('back-in', 'back-out', 'fwd-in', 'fwd-out');
  // No animation while snapping the variables back.
  stage.classList.add('dragging');
  stage.style.setProperty('--back', '0');
  stage.style.setProperty('--fwd', '0');
  requestAnimationFrame(() => stage.classList.remove('dragging'));
}

onSavedChange(() => {
  for (const view of views) view?.refreshSaved();
  for (const view of views) view?.article.refreshSaved();
});

const randomFeed = () => Feed.startRandom(wiki, CONFIG);

const categoryMenu = new CategoryMenu({
  stage,
  onPick: (card, category) => swapFeed(() => Feed.openInCategory(wiki, CONFIG, card, category)),
  onOpenPage: (title) => openFeed(() => Feed.openAt(wiki, CONFIG, title)),
  onSubcategoriesOpen: (open) => views[depth]?.setSubsOpen(open),
  // A subcategory opens as a new column (a category of its own, at a random page), so Back goes
  // to the parent category, where you were.
  onSubcategory: (sub) =>
    openFeed(async () => {
      const feed = await Feed.startIn(wiki, CONFIG, sub.title);
      if (!feed) throw new Error(`${sub.title.replace(/^Category:/, '')} has no pages`);
      return feed;
    }),
});

// The look menu (palette, caption and title styles) opens from the bar and acts on the column on screen.
const lookMenu = new LookMenu({ stage, getView: () => views[depth] });
// Caption speed or on/off changed: the caption on screen starts again with it.
onLookChange((patch) => {
  if ('pace' in patch || 'captions' in patch) views[depth]?.applyLookSettings();
});

// The address bar follows the card on screen (replaceState: no history entries, no events).
function syncUrl(view) {
  if (view !== views[depth] || !view.feed?.current) return;
  const route = routeFor(view.feed, view.feed.current);
  if (route && route !== location.hash) history.replaceState(history.state, '', route);
  // The tab title, and the entry's name in the browser's back/forward menu: the column's name.
  document.title = view.feed.alone ? view.feed.current.title : (view.feed.label ?? view.feed.current.title);
}

// The feed a route points at. Anything that can't be found falls back, as the spec says: a
// page missing from its category opens in one of its own; a missing page opens the category
// at a random page; a missing category is a random source (the dice).
async function feedForRoute(route) {
  try {
    if (route?.kind === 'saved') return SavedFeed.start(wiki, CONFIG, savedPages());
    if (route?.kind === 'search') return await SearchFeed.start(wiki, CONFIG, route.query);
    if (route?.kind === 'list') {
      const feed = await ListFeed.start(wiki, CONFIG, await loadList(route.id), { page: route.page });
      if (feed) return feed;
    }
    if (route?.kind === 'page') return await Feed.openAt(wiki, CONFIG, route.page);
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

let rolling = false; // a dice roll is in progress

function makeView(load) {
  const view = new FeedView(stage, {
    load,
    onRandom: () => {
      // One roll at a time: until the new feed has faded in, the dice are inert (a second roll
      // would start from a feed that has not loaded, and pile up history entries and requests).
      if (rolling) return;
      rolling = true;
      // Never roll the source we are in (read now: by the time the feed loads, the view has changed).
      const here = views[depth]?.feed?.sourceId ?? null;
      openFeed(() => Feed.startRandom(wiki, CONFIG, Math.random, here), { inPlace: true }).finally(() => {
        rolling = false;
      });
    },
    onCurrent: syncUrl,
    onCategories: (card) => categoryMenu.toggle(card, views[depth]?.feed?.category ?? null),
    onSubcategories: (category, subs) => categoryMenu.showSubcategories(category, subs),
    onOpen: openArticle,
    onSearch: openPanel,
    onLook: () => lookMenu.toggle(),
    onFollow: (title) => openFeed(() => Feed.openAt(wiki, CONFIG, title)),
    onRequestClose: () => view.article.close(),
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

// Moving between feeds scrolls the strip sideways. Going forward (a new feed, or browser
// forward) the old feed slides off to the left while the new one comes in from the right;
// going back it is the other way round.
let enterTimer = null;
let enterPrevious = null; // the feed sliding out, hidden once the slide ends

function slideIntoNew(previous, view, dir = 'fwd') {
  finishEnter();
  resetSlide();
  const property = dir === 'back' ? '--back' : '--fwd';
  enterPrevious = previous;
  previous?.root.classList.add(`${dir}-out`);
  view.root.classList.add(`${dir}-in`);
  stage.classList.add('dragging'); // start from 0 without animating
  stage.style.setProperty(property, '0');
  view.show();
  void stage.offsetWidth; // commit the starting position
  stage.classList.remove('dragging');
  stage.style.setProperty(property, '1');
  enterTimer = setTimeout(() => {
    finishEnter();
    resetSlide();
  }, SLIDE_MS);
}

// A new column that appears where the old one was, without sliding: the old feed's cards are
// hidden (the bar stays) while the new one loads, then the new one fades in.
async function fadeIntoNew(previous, view, at) {
  finishEnter();
  resetSlide();
  previous?.root.classList.add('loading-blank');
  previous?.quiet();
  await view.ready;
  if (views[at] !== view || depth !== at) {
    previous?.root.classList.remove('loading-blank', 'roll-done'); // we went back meanwhile
    previous?.resumeMusic();
    return;
  }
  previous?.root.classList.add('roll-done'); // the dice stop rolling now, not after the fade-in
  view.root.classList.add('swap-in');
  view.show();
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      view.root.classList.remove('swap-in');
      if (views[depth] !== previous) previous?.hide();
      previous?.root.classList.remove('loading-blank', 'roll-done');
      resolve();
    };
    view.root.addEventListener('animationend', finish, { once: true });
    setTimeout(finish, SLIDE_MS * 2);
  });
}

function finishEnter() {
  clearTimeout(enterTimer);
  if (enterPrevious && enterPrevious !== views[depth]) enterPrevious.hide();
  enterPrevious = null;
}

// History holds columns only: one entry per column (feed), nothing for the article sheet or
// the search popover. Back and forward therefore only ever move between columns; the overlays
// close with their own controls (x, Esc, a tap outside, a drag down).
function openArticle(title) {
  views[depth].article.open(title);
}

function openPanel() {
  if (panel.isOpen || article.isOpen || !(views[depth]?.feed?.current || views[depth]?.failed)) return;
  panel.show();
  panel.focusSearch(); // ready to type (the focus handler selects any previous query)
}

// Open a new column: push a history entry and slide the new feed in. If the article sheet
// is open it stays open in the column we leave, as we left it, for when we come back.
// reuseEntry: the browser already made the entry (the address bar was edited), so use it.
function openFeed(load, { reuseEntry = false, inPlace = false } = {}) {
  panel.hide();
  categoryMenu.close();
  lookMenu.close();
  const previous = views[depth];
  dropForwardViews();
  depth += 1;
  const state = { depth };
  if (reuseEntry) history.replaceState(state, '');
  else history.pushState(state, '');
  views[depth] = makeView(load);
  let settled = Promise.resolve();
  if (inPlace) settled = fadeIntoNew(previous, views[depth], depth);
  else slideIntoNew(previous, views[depth]);
  syncModal();

  const oldest = depth - CONFIG.maxFeedsInStack;
  if (oldest >= 0 && views[oldest]) {
    views[oldest].destroy();
    views[oldest] = null;
  }
  return settled; // resolves when an in-place swap has finished fading in
}

// Picking another category replaces the feed in this column instead of adding one. The old
// feed stays (dimmed) until the new one has loaded, then the new one fades in over it. Back
// still goes to the previous column (the entry is kept, not added to).
let swapToken = 0;

async function swapFeed(load) {
  const old = views[depth];
  const at = depth;
  const token = ++swapToken;
  panel.hide();
  history.replaceState({ depth }, '');
  old.root.classList.add('loading-swap');
  old.quiet();
  const view = makeView(load);
  await view.ready;
  if (token !== swapToken || depth !== at || views[at] !== old) {
    old.root.classList.remove('loading-swap');
    if (views[at] === old) old.resumeMusic();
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
  // The photo viewer covers everything: back or forward (buttons, edge swipe, a touchpad swipe)
  // only closes it, and the history position goes back to where it was, so the feed under it
  // does not move. (The viewer has no history entry of its own, which would cut off the
  // forward history.)
  const viewerWasOpen = photoViewer.isOpen;
  if (viewerWasOpen) photoViewer.hide();
  // An entry we didn't create: the address bar was edited, so open what it now points at.
  if (!e.state) {
    openFeed(() => feedForRoute(parseRoute(location.hash)), { reuseEntry: true });
    return;
  }
  const target = e.state.depth;
  if (viewerWasOpen) {
    if (target !== depth) history.go(depth - target);
    return;
  }
  if (target === depth) return;
  finishEnter();
  panel.hide();
  categoryMenu.close();
  lookMenu.close();
  const from = views[depth];
  const dir = target > depth ? 'fwd' : 'back';
  depth = target;
  // A feed dropped from the stack (or lost on reload) is replaced by a fresh random one.
  if (!views[depth]) views[depth] = makeView(randomFeed);
  slideIntoNew(from, views[depth], dir);
  syncModal(); // each column keeps its own sheet, open or closed as we left it
});

window.addEventListener('keydown', (e) => {
  if (article.isOpen) {
    if (e.key === 'Escape') views[depth].article.close();
    return;
  }
  if (panel.isOpen) {
    if (e.key === 'Escape') panel.hide();
    return;
  }
  if (categoryMenu.isOpen || lookMenu.isOpen) return; // Esc closes it (the menu listens itself)
  if (e.key === 'ArrowDown' || e.key === 'j') {
    e.preventDefault();
    views[depth]?.step(1);
  } else if (e.key === 'ArrowUp' || e.key === 'k') {
    e.preventDefault();
    views[depth]?.step(-1);
  } else if ((e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
    e.preventDefault();
    views[depth]?.onRandom(); // the dice (it ignores a second roll while one is under way)
  } else if (e.key === '/' && views[depth]?.feed?.current) {
    e.preventDefault();
    openPanel();
    panel.focusSearch();
  }
});

history.replaceState({ depth: 0 }, '');
views[0] = makeView(() => feedForRoute(parseRoute(location.hash)));
views[0].show();

// iOS Safari can still zoom on a quick second tap that lands on something that is not a
// control, even with touch-action: manipulation (tapping the dice while it ignores taps, say).
// Swallow the second tap of a double tap everywhere except on controls, which just click twice,
// and in the photo viewer, whose own double-tap zoom needs that second click (the viewer's
// touch-action already stops the browser zooming).
let lastTouchEnd = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const now = e.timeStamp;
    if (now - lastTouchEnd < 350 && !e.target.closest?.('button, a, input, textarea, select, [role="button"], .photo-viewer')) e.preventDefault();
    lastTouchEnd = now;
  },
  { passive: false },
);

// Touch feedback: a button lights while it is held and for a moment after, so even a quick tap
// shows (:active alone is too brief, and iOS Safari doesn't always apply it).
document.addEventListener('pointerdown', (e) => {
  const button = e.target.closest?.('.bar-btn, .card-save, .card-cats');
  if (!button) return;
  button.classList.add('pressed');
  const release = () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    setTimeout(() => button.classList.remove('pressed'), 180);
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
});
