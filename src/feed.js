// Feed model: an ordered window of cards from one category, loaded outward
// from a start card in both directions (spec sections 5.2–5.4). At the end
// (or start) of the category, loading wraps around to the other end.
// `wiki` is injected (listMembers, cardDetails, pageWithCategories) so the
// logic can be tested without the network.

import { loadSources, loadList, pickSource } from './lists.js';

// Direction states: idle | loading | end | limit | error
// Category feeds always wrap, even a one-page category, which repeats its one
// card. 'end' only happens before the first search result.
const SIDES = { fwd: 'asc', back: 'desc' };
const MAX_DUPLICATE_ROUNDS = 5;
const MAX_START_TRIES = 10;

export class Feed {
  constructor(wiki, config, category) {
    this.kind = 'category';
    this.wiki = wiki;
    this.config = config;
    this.category = category;
    this.cards = [];
    this.ids = new Set();
    this.index = 0;
    this.fwd = newSide();
    this.back = newSide();
    this.nextUid = 0;
    this.listener = () => {};
  }

  // listener({ type: 'add', side, cards }) or ({ type: 'state', side })
  on(listener) {
    this.listener = listener;
  }

  get current() {
    return this.cards[this.index];
  }

  // The id this feed has in data/sources.json (a category title or a list id), or null for
  // feeds that are not a source (search, saved pages, a page alone).
  get sourceId() {
    return this.kind === 'category' ? this.category : null;
  }

  get label() {
    if (this.alone) return 'Only this page';
    return (this.category ?? '').replace(/^Category:/, '');
  }

  // Cards are identified by uid: after wrapping, the same page can appear more than once.
  setCurrent(uid) {
    const i = this.cards.findIndex((c) => c.uid === uid);
    if (i !== -1) this.index = i;
  }

  // Drop a card (used when a page is unsaved from the saved pages feed).
  remove(uid) {
    const i = this.cards.findIndex((c) => c.uid === uid);
    if (i === -1) return;
    this.cards.splice(i, 1);
    if (i < this.index) this.index--;
    else if (this.index >= this.cards.length) this.index = Math.max(0, this.cards.length - 1);
  }

  // Indices of loaded cards that should trigger a prefetch.
  wantsMore() {
    const d = this.config.prefetchDistance;
    return {
      fwd: this.index >= this.cards.length - 1 - d,
      back: this.index <= d,
    };
  }

  async load(side) {
    const d = this[side];
    if (d.state !== 'idle' && d.state !== 'error') return;
    if (d.count >= this.config.maxCardsPerDirection) {
      this.setState(side, 'limit');
      return;
    }
    this.setState(side, 'loading');
    try {
      // A long run of pages sharing one sort key can return only cards we already have.
      for (let round = 0; round < MAX_DUPLICATE_ROUNDS; round++) {
        const { members, cont } = await this.fetchBatch(side);
        d.cont = cont;
        // Before wrapping, drop cards we already have (start keys are inclusive).
        // After wrapping, repeats are the point.
        const fresh = d.wrapped ? members : members.filter((m) => !this.ids.has(m.pageid));
        if (fresh.length) {
          const room = this.config.maxCardsPerDirection - d.count;
          this.add(side, await this.wiki.cardDetails(fresh.slice(0, room)));
        }
        if (!cont) this.reachedEdge(side);
        if (fresh.length || d.done) break;
      }
      let next = 'idle';
      if (d.done) next = 'end';
      else if (d.count >= this.config.maxCardsPerDirection) next = 'limit';
      this.setState(side, next);
    } catch (err) {
      d.error = err;
      this.setState(side, 'error');
    }
  }

  // One batch of members in this direction. After wrapping there is no start
  // key: list from the start (asc) or the end (desc).
  fetchBatch(side) {
    const d = this[side];
    return this.wiki.listMembers(this.category, {
      dir: SIDES[side],
      cont: d.cont,
      startHex: d.cont || d.wrapped ? null : d.startHex,
      limit: this.config.batchSize,
    });
  }

  // The next load in this direction wraps to the other end of the category.
  reachedEdge(side) {
    this[side].cont = null;
    this[side].wrapped = true;
  }

  add(side, cards) {
    // `ids` tracks only pre-wrap cards, so the other direction doesn't skip pages
    // that this direction has already repeated after wrapping.
    const wrapped = this[side].wrapped;
    if (!wrapped) cards = cards.filter((c) => !this.ids.has(c.pageid));
    if (!cards.length) return;
    cards = cards.map((c) => this.withUid(c));
    if (!wrapped) for (const c of cards) this.ids.add(c.pageid);
    this[side].count += cards.length;
    if (side === 'fwd') {
      this.cards.push(...cards);
    } else {
      // Backward batches arrive in descending order.
      const ordered = cards.slice().reverse();
      this.cards.unshift(...ordered);
      this.index += ordered.length;
      cards = ordered;
    }
    this.listener({ type: 'add', side, cards });
  }

  setState(side, state) {
    this[side].state = state;
    if (state !== 'error') this[side].error = null;
    this.listener({ type: 'state', side });
  }

  // Initial direction states once a new feed is seeded.
  settle() {
    for (const side of Object.keys(SIDES)) this[side].state = this[side].done ? 'end' : 'idle';
  }

  withUid(card) {
    return { ...card, uid: ++this.nextUid };
  }

  // Set the initial cards: before (ascending order), the start card, after.
  seed(before, start, after) {
    this.cards = [...before, start, ...after].map((c) => this.withUid(c));
    this.ids = new Set(this.cards.map((c) => c.pageid));
    this.index = before.length;
    this.back.count = before.length;
    this.fwd.count = after.length;
  }

  // 5.3 First load (and the dice): a source picked at random by weight from the registry
  // (data/sources.json): a featured category, or a list. Anything that comes up empty or fails
  // (a list that has not been built yet, say) just means trying another.
  // `exclude`: the source the dice were rolled from, so a roll never lands where you already are.
  static async startRandom(wiki, config, rand = Math.random, exclude = null) {
    const all = await (config.loadSources ?? loadSources)();
    const others = all.filter((s) => s.id !== exclude);
    const sources = others.some((s) => s.weight > 0) ? others : all;
    let lastError = null;
    for (let attempt = 0; attempt < MAX_START_TRIES; attempt++) {
      const source = pickSource(sources, rand);
      if (!source) break;
      try {
        let feed = null;
        if (source.type === 'list') {
          feed = await ListFeed.start(wiki, config, await (config.loadList ?? loadList)(source.id), { rand });
        } else {
          feed = await Feed.startIn(wiki, config, source.id, rand);
        }
        if (feed) return feed;
      } catch (err) {
        lastError = err;
        console.warn(`Could not start ${source.title}`, err);
      }
    }
    throw lastError ?? new Error('None of the sources has any pages');
  }

  // A random start within one category; null if the category has no pages.
  static async startIn(wiki, config, category, rand = Math.random) {
    // Preferably a random sample of the whole category; sort-key order is the fallback.
    if (wiki.randomMembers) {
      try {
        const feed = await RandomFeed.start(wiki, config, category, rand);
        if (feed) return feed;
      } catch (err) {
        console.warn(`Random sample of ${category} failed, using sort-key order`, err);
      }
    }
    const limit = config.batchSize;
    const letter = String.fromCharCode(65 + Math.floor(rand() * 26));
    let { members, cont } = await wiki.listMembers(category, { dir: 'asc', startPrefix: letter, limit });
    let fromStart = false;
    if (!members.length) {
      // Prefix past the end of the category: start from the beginning.
      ({ members, cont } = await wiki.listMembers(category, { dir: 'asc', limit }));
      fromStart = true;
    }
    if (!members.length) return null;
    const cards = await wiki.cardDetails(members);
    if (!cards.length) return null;

    const feed = new Feed(wiki, config, category);
    const i = Math.floor(rand() * cards.length);
    feed.seed(cards.slice(0, i), cards[i], cards.slice(i + 1));
    feed.fwd.cont = cont;
    if (!cont) feed.reachedEdge('fwd');
    feed.back.startHex = cards[0].sortkey;
    if (fromStart) feed.reachedEdge('back');
    feed.settle();
    return feed;
  }

  // Right panel: open a chosen category positioned at the current card.
  // If the card can't be located there, start the category at random instead.
  static async openInCategory(wiki, config, card, category) {
    const feed = await Feed.locate(wiki, config, card, category);
    if (feed) return feed;
    const fallback = await Feed.startIn(wiki, config, category.title);
    if (!fallback) throw new Error(`${category.title.replace(/^Category:/, '')} has no pages`);
    return fallback;
  }

  // 5.4 Open article P in a random one of its visible categories, positioned at P.
  static async openAt(wiki, config, title, rand = Math.random) {
    const found = await wiki.pageWithCategories(title);
    if (!found) throw new Error(`No article named “${title}”`);
    const { card, categories } = found;
    const tried = shuffle(categories, rand).slice(0, config.maxCategoriesTried);
    for (const category of tried) {
      const feed = await Feed.locate(wiki, config, card, category);
      if (feed) return feed;
    }
    // No visible categories, or P wasn't found in any tried: show P alone.
    const feed = new SingleFeed(wiki, config, card);
    feed.seed([], card, []);
    feed.settle();
    return feed;
  }

  // Opens `category` on `card`. The rest of the category follows in random order, like every other
  // way into a category (Wikipedia's own order is only the fallback). Null if the card is not in it.
  static async locate(wiki, config, card, category) {
    // A category taken from the page's own list is one it is in (it has a sort key): no need to check.
    const known = Boolean(category.sortkey);
    const random = async () => {
      if (!wiki.randomMembers) return null;
      try {
        return await RandomFeed.start(wiki, config, category.title, Math.random, card);
      } catch (err) {
        console.warn(`Random sample of ${category.title} failed, using sort-key order`, err);
        return null;
      }
    };
    if (known) {
      const feed = await random();
      if (feed) return feed;
    }
    const inOrder = await Feed.locateInOrder(wiki, config, card, category);
    if (!inOrder || known) return inOrder;
    return (await random()) ?? inOrder; // it is in the category, as the search just showed
  }

  // Wikipedia's own (sort-key) order, positioned at `card`; null if the card is not found.
  static async locateInOrder(wiki, config, card, category) {
    const limit = config.batchSize;
    if (category.sortkey) {
      // Sort-key jump: P's own key for this category, then neighbours in both directions.
      const { members, cont } = await wiki.listMembers(category.title, {
        dir: 'asc',
        startHex: category.sortkey,
        limit,
      });
      const at = members.findIndex((m) => m.pageid === card.pageid);
      if (at !== -1) {
        const after = await wiki.cardDetails(members.slice(at + 1));
        const feed = new Feed(wiki, config, category.title);
        feed.seed([], { ...card, sortkey: members[at].sortkey }, after);
        feed.fwd.cont = cont;
        if (!cont) feed.reachedEdge('fwd');
        feed.back.startHex = members[at].sortkey;
        feed.settle();
        return feed;
      }
    }

    // Fallback: scan from the start of the category, capped.
    let cont = null;
    let previous = [];
    for (let call = 0; call < config.fallbackScanMaxCalls; call++) {
      const res = await wiki.listMembers(category.title, { dir: 'asc', cont, limit: config.fallbackScanBatch });
      const at = res.members.findIndex((m) => m.pageid === card.pageid);
      if (at !== -1) {
        const all = previous.concat(res.members);
        const pos = previous.length + at;
        const beforeMembers = all.slice(Math.max(0, pos - limit), pos);
        const afterMembers = all.slice(pos + 1, pos + 1 + limit);
        const details = await wiki.cardDetails([...beforeMembers, ...afterMembers]);
        const beforeIds = new Set(beforeMembers.map((m) => m.pageid));
        const feed = new Feed(wiki, config, category.title);
        feed.seed(
          details.filter((c) => beforeIds.has(c.pageid)),
          { ...card, sortkey: all[pos].sortkey },
          details.filter((c) => !beforeIds.has(c.pageid)),
        );
        const reachedEnd = pos + 1 + limit >= all.length && !res.cont;
        feed.fwd.startHex = (afterMembers.at(-1) ?? all[pos]).sortkey;
        if (reachedEnd) feed.reachedEdge('fwd');
        const reachedStart = call === 0 && pos - limit <= 0;
        feed.back.startHex = (beforeMembers[0] ?? all[pos]).sortkey;
        if (reachedStart) feed.reachedEdge('back');
        feed.settle();
        return feed;
      }
      if (!res.cont) break;
      previous = res.members;
      cont = res.cont;
    }
    return null;
  }
}

// An article shown alone because it has no usable category. Like a one-page
// category, scrolling either way repeats its card (no network calls).
export class SingleFeed extends Feed {
  constructor(wiki, config, card) {
    super(wiki, config, null);
    this.alone = true;
    this.single = card;
    this.fwd.wrapped = this.back.wrapped = true;
  }

  async load(side) {
    const d = this[side];
    if (d.state !== 'idle') return;
    const room = this.config.maxCardsPerDirection - d.count;
    if (room <= 0) {
      this.setState(side, 'limit');
      return;
    }
    this.add(side, Array.from({ length: Math.min(this.config.batchSize, room) }, () => ({ ...this.single })));
    this.setState(side, d.count >= this.config.maxCardsPerDirection ? 'limit' : 'idle');
  }
}

// Search results as a feed (right panel). Starts at the first result; at the
// end of the results, wraps to the first again.
export class SearchFeed extends Feed {
  constructor(wiki, config, query) {
    super(wiki, config, null);
    this.kind = 'search';
    this.query = query;
  }

  get label() {
    return `Search: ${this.query}`;
  }

  fetchBatch(side) {
    return this.wiki.searchTitles(this.query, { cont: this.fwd.cont, limit: this.config.batchSize });
  }

  static async start(wiki, config, query) {
    const { members, cont } = await wiki.searchTitles(query, { limit: config.batchSize });
    const cards = members.length ? await wiki.cardDetails(members) : [];
    if (!cards.length) throw Object.assign(new Error(`No results for “${query}”`), { noRetry: true });
    const feed = new SearchFeed(wiki, config, query);
    feed.seed([], cards[0], cards.slice(1));
    feed.fwd.cont = cont;
    if (!cont) feed.reachedEdge('fwd');
    // Results can't be listed from the end, so there is nothing before the first.
    feed.back.done = true;
    feed.settle();
    return feed;
  }
}

// The saved pages as a feed: a fixed list, nothing to load in either direction.
// Saved pages, newest first, browsed in that order starting at the most recent. All the data
// is local, so loading is synchronous: past the oldest page it wraps to the newest, and
// scrolling back from the newest goes to the oldest (like a category, it loops).
export class SavedFeed extends Feed {
  constructor(wiki, config) {
    super(wiki, config, null);
    this.kind = 'saved';
    this.pages = [];
  }

  get label() {
    return 'Saved pages';
  }

  async load(side) {
    const d = this[side];
    if (d.state !== 'idle' || !this.pages.length) return;
    const room = this.config.maxCardsPerDirection - d.count;
    if (room <= 0) {
      this.setState(side, 'limit');
      return;
    }
    const n = this.pages.length;
    const batch = [];
    for (let i = 0; i < Math.min(this.config.batchSize, room); i++) {
      // fwd walks towards older pages, back towards newer ones, both wrapping around.
      d.at = (d.at + (side === 'fwd' ? 1 : n - 1)) % n;
      batch.push({ ...this.pages[d.at] });
    }
    // add() expects backward batches in descending order, which is how we built it.
    this.add(side, batch);
    this.setState(side, d.count >= this.config.maxCardsPerDirection ? 'limit' : 'idle');
  }

  // Forget a page (unsaved): drop every copy of it, and stop cycling through it.
  dropPage(pageid) {
    this.pages = this.pages.filter((p) => p.pageid !== pageid);
    const n = this.pages.length;
    for (const side of ['fwd', 'back']) this[side].at = n ? this[side].at % n : 0;
  }

  static start(wiki, config, pages) {
    if (!pages.length) throw new Error('No saved pages yet');
    const feed = new SavedFeed(wiki, config);
    feed.pages = pages.map(({ pageid, title, description, image }) => ({ pageid, title, description, image }));
    feed.seed([], feed.pages[0], []);
    feed.fwd.wrapped = feed.back.wrapped = true; // repeats are the point
    feed.fwd.at = 0; // the start card is page 0; fwd continues from page 1
    feed.back.at = 0; // back continues from the oldest
    feed.settle();
    return feed;
  }
}

// An editorial list (data/lists): a fixed set of pages, loaded in batches as you scroll.
// Every list is shuffled afresh each time it is opened (categories, by contrast, keep Wikipedia's
// own order). Past either end it wraps, like a category, so repeats are the point.
export class ListFeed extends Feed {
  constructor(wiki, config, list, items) {
    super(wiki, config, null);
    this.kind = 'list';
    this.list = list;
    this.items = items;
  }

  get sourceId() {
    return this.list.id;
  }

  get label() {
    return this.list.title;
  }

  async load(side) {
    const d = this[side];
    if (d.state !== 'idle' && d.state !== 'error') return;
    const room = this.config.maxCardsPerDirection - d.count;
    if (room <= 0) {
      this.setState(side, 'limit');
      return;
    }
    this.setState(side, 'loading');
    try {
      const n = this.items.length;
      const want = Math.min(this.config.batchSize, room);
      const members = [];
      let at = d.at;
      for (let i = 0; i < want; i++) {
        // fwd walks down the list, back walks up it, both wrapping around.
        at = (at + (side === 'fwd' ? 1 : n - 1)) % n;
        members.push(this.items[at]);
      }
      const cards = await this.wiki.cardDetails(members);
      d.at = at;
      // add() expects backward batches nearest-first, which is how they were walked.
      this.add(side, cards);
      this.setState(side, d.count >= this.config.maxCardsPerDirection ? 'limit' : 'idle');
    } catch (err) {
      d.error = err;
      this.setState(side, 'error');
    }
  }

  // Opens the list at `page` (a title) if it is in the list, else at a random place.
  static async start(wiki, config, list, { page = null, rand = Math.random } = {}) {
    if (!list.items.length) return null;
    const items = shuffle(list.items, rand);
    let start = page ? items.findIndex((i) => i.title === page) : -1;
    if (start === -1) start = Math.floor(rand() * items.length);
    // The start card, and the first one that has details (pages deleted since the list was built are skipped).
    let cards = [];
    for (let k = 0; k < Math.min(items.length, 8) && !cards.length; k++) {
      start = (start + (k ? 1 : 0)) % items.length;
      cards = await wiki.cardDetails([items[start]]);
    }
    if (!cards.length) return null;
    const feed = new ListFeed(wiki, config, list, items);
    feed.seed([], cards[0], []);
    feed.fwd.wrapped = feed.back.wrapped = true; // repeats are the point
    feed.fwd.at = start;
    feed.back.at = start;
    feed.settle();
    return feed;
  }
}

// A category browsed in random order: one random sample of up to RANDOM_SAMPLE pages (the whole
// category when it is smaller), walked like a list. Each time the category is opened the sample
// is new. A category too big for one sample is not exhausted, but a direction stops at
// maxCardsPerDirection cards (500) anyway.
const RANDOM_SAMPLE = 500;

export class RandomFeed extends ListFeed {
  constructor(wiki, config, category, items) {
    super(wiki, config, { id: category, title: category.replace(/^Category:/, '') }, items);
    this.kind = 'category';
    this.category = category;
  }

  get sourceId() {
    return this.category;
  }

  get label() {
    return this.category.replace(/^Category:/, '');
  }

  // first: a card to start on (it is shown first, the rest follow in random order).
  static async start(wiki, config, category, rand = Math.random, first = null) {
    const { members } = await wiki.randomMembers(category, { limit: RANDOM_SAMPLE });
    if (!members.length) return null;
    // already random; this keeps tests seedable
    const items = shuffle(members.filter((m) => !first || m.pageid !== first.pageid), rand);
    if (first) items.unshift({ pageid: first.pageid, title: first.title, sortkey: null });
    let start = first ? 0 : Math.floor(rand() * items.length);
    let cards = first ? [{ ...first }] : [];
    for (let k = 0; k < Math.min(items.length, 8) && !cards.length; k++) {
      start = (start + (k ? 1 : 0)) % items.length;
      cards = await wiki.cardDetails([items[start]]);
    }
    if (!cards.length) return null;
    const feed = new RandomFeed(wiki, config, category, items);
    feed.seed([], cards[0], []);
    feed.fwd.wrapped = feed.back.wrapped = true;
    feed.fwd.at = start;
    feed.back.at = start;
    feed.settle();
    return feed;
  }
}

function newSide() {
  return { cont: null, startHex: null, wrapped: false, done: false, state: 'idle', count: 0, error: null, at: 0 };
}

export function shuffle(items, rand = Math.random) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
