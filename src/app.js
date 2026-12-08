// Wires feeds, the article modal, the right panel and the back stack together
// (spec sections 5.6, 11).
import { CONFIG } from './config.js';
import * as wiki from './wiki.js';
import { onStatus } from './api.js';
import { Feed, SearchFeed } from './feed.js';
import { FeedView } from './feed-view.js';
import { ArticleView } from './article-view.js';
import { PanelView } from './panel-view.js';
import { attachPanelGestures } from './gestures.js';

const stage = document.getElementById('stage');
const toast = document.getElementById('toast');

wiki.setThumbWidth(wiki.pickThumbWidth(stage.clientWidth, window.devicePixelRatio || 1));
onStatus((status) => {
  toast.hidden = status !== 'waiting';
});

// views[depth] is the feed at that point in the back stack; null once dropped.
const views = [];
let depth = 0;

const article = new ArticleView(document.body, {
  onFollow: (title) => openFeed(() => Feed.openAt(wiki, CONFIG, title)),
  onRequestClose: () => history.back(),
});

const panel = new PanelView(stage, {
  getContext: () => {
    const feed = views[depth]?.feed;
    return { card: feed?.current ?? null, category: feed?.category ?? null };
  },
  onSearch: (query) => openFeed(() => SearchFeed.start(wiki, CONFIG, query)),
  onCategory: (card, category) => openFeed(() => Feed.openInCategory(wiki, CONFIG, card, category)),
  onRequestClose: () => history.back(),
});

attachPanelGestures(stage, panel, {
  canOpen: () => !article.isOpen && Boolean(views[depth]?.feed?.current),
  open: openPanel,
  close: () => history.back(),
});

const randomFeed = () => Feed.startRandom(wiki, CONFIG);

function makeView(load) {
  return new FeedView(stage, { load, onOpen: openArticle });
}

function openArticle(title) {
  article.open(title);
  history.pushState({ depth, modal: title, panel: false }, '');
}

function openPanel() {
  if (panel.isOpen) return;
  panel.show();
  history.pushState({ depth, modal: null, panel: true }, '');
}

// Push a new feed onto the back stack. Called from an overlay (article modal or
// panel): its history entry is reused, so back returns to the previous feed directly.
function openFeed(load) {
  article.close();
  panel.hide();
  views[depth]?.hide();
  for (let d = depth + 1; d < views.length; d++) views[d]?.destroy();
  views.length = depth + 1;
  depth += 1;
  history.replaceState({ depth, modal: null, panel: false }, '');
  views[depth] = makeView(load);
  views[depth].show();

  const oldest = depth - CONFIG.maxFeedsInStack;
  if (oldest >= 0 && views[oldest]) {
    views[oldest].destroy();
    views[oldest] = null;
  }
}

window.addEventListener('popstate', (e) => {
  const state = e.state ?? { depth: 0, modal: null, panel: false };
  if (state.depth !== depth) {
    views[depth]?.hide();
    depth = state.depth;
    // A feed dropped from the stack (or lost on reload) is replaced by a fresh random one.
    if (!views[depth]) views[depth] = makeView(randomFeed);
    views[depth].show();
  }
  if (state.modal) article.open(state.modal);
  else article.close();
  if (state.panel && !panel.isOpen) panel.show();
  else if (!state.panel && panel.isOpen) panel.hide();
});

window.addEventListener('keydown', (e) => {
  if (article.isOpen) {
    if (e.key === 'Escape') history.back();
    return;
  }
  if (panel.isOpen) {
    const typing = e.target.closest?.('input, textarea');
    if (e.key === 'Escape' || (!typing && e.key === 'ArrowRight')) history.back();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'j') {
    e.preventDefault();
    views[depth]?.step(1);
  } else if (e.key === 'ArrowUp' || e.key === 'k') {
    e.preventDefault();
    views[depth]?.step(-1);
  } else if (e.key === 'ArrowLeft' && views[depth]?.feed?.current) {
    // Mirrors the gesture: the panel comes in from the right as content moves left.
    e.preventDefault();
    openPanel();
  }
});

history.replaceState({ depth: 0, modal: null, panel: false }, '');
views[0] = makeView(randomFeed);
views[0].show();
