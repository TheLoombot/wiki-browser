// One vertical, snap-scrolling feed of cards (spec sections 4, 5.2).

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
};

export class FeedView {
  // load: () => Promise<Feed>; onOpen(title) opens the article view;
  // onLabel() is the tap on the category label at the top left (opens the panel).
  constructor(container, { load, onOpen, onLabel }) {
    this.onOpen = onOpen;
    this.feed = null;
    this.cardEls = new Map();
    this.visible = false;

    // root holds the label and status outside the scroller, so the root can
    // slide sideways (panel gesture) without breaking the label's position.
    this.root = document.createElement('section');
    this.root.className = 'feed-wrap';
    this.root.hidden = true;
    this.label = document.createElement('button');
    this.label.type = 'button';
    this.label.className = 'feed-label';
    this.label.hidden = true;
    this.label.addEventListener('click', onLabel);
    this.status = document.createElement('div');
    this.status.className = 'feed-status';
    this.el = document.createElement('div');
    this.el.className = 'feed';
    this.root.append(this.el, this.label, this.status);
    container.append(this.root);

    this.start(load);
  }

  async start(load) {
    this.showStatus('Loading…');
    try {
      this.mount(await load());
    } catch (err) {
      console.error(err);
      this.showStatus(err.message || 'Something went wrong', () => this.start(load));
    }
  }

  showStatus(text, retry) {
    this.status.hidden = false;
    this.status.replaceChildren(textEl('p', text));
    if (retry) this.status.append(button('Retry', retry));
  }

  mount(feed) {
    this.feed = feed;
    this.status.hidden = true;
    this.label.hidden = !feed.label;
    this.label.setAttribute('aria-label', `${feed.label}: explore`);
    this.label.replaceChildren(textEl('span', feed.label), textEl('span', '▾'));
    this.label.lastChild.setAttribute('aria-hidden', 'true');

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
    if (event.side === 'fwd') {
      this.edges.fwd.before(...els);
    } else {
      // Keep the card on screen in place while cards are inserted above it.
      // Set the position absolutely rather than adding the inserted height:
      // browsers may also adjust (scroll anchoring, re-snapping) and the two would add up.
      const anchor = this.visibleItem();
      const offset = anchor ? this.el.scrollTop - anchor.offsetTop : 0;
      this.edges.back.after(...els);
      if (anchor) this.el.scrollTop = anchor.offsetTop + offset;
    }
    for (const el of els) this.observer.observe(el);
  }

  onIntersect(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const side = entry.target.dataset.edge;
      if (side) {
        if (this.feed[side].state === 'idle') this.feed.load(side);
      } else {
        this.feed.setCurrent(Number(entry.target.dataset.uid));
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
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Open article: ${card.title}`);

    const textOnly = () => {
      el.classList.remove('has-image');
      el.style.setProperty('--hue', hue(card.title));
      el.replaceChildren(textEl('h2', card.title));
      if (card.description) el.append(textEl('p', card.description));
    };

    if (card.image) {
      el.classList.add('has-image');
      const img = document.createElement('img');
      img.src = card.image.src;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.draggable = false;
      img.addEventListener('error', textOnly, { once: true });
      const caption = document.createElement('div');
      caption.className = 'card-caption';
      caption.append(textEl('h2', card.title));
      if (card.description) caption.append(textEl('p', card.description));
      el.append(img, caption);
    } else {
      textOnly();
    }

    el.addEventListener('click', () => this.onOpen(card.title));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.onOpen(card.title);
      }
    });
    this.cardEls.set(card.uid, el);
    return el;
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
    if (el) this.el.scrollTop = el.offsetTop;
  }

  step(delta) {
    this.el.scrollBy({ top: delta * this.el.clientHeight, behavior: 'smooth' });
  }

  show() {
    this.visible = true;
    this.root.hidden = false;
    requestAnimationFrame(() => this.scrollToCurrent());
  }

  hide() {
    this.visible = false;
    this.root.hidden = true;
  }

  destroy() {
    this.observer?.disconnect();
    this.root.remove();
  }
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

// Stable background hue per title for cards without an image.
function hue(title) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)) % 360;
  return String(h);
}
