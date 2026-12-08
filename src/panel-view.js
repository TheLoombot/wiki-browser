// Right panel: search, and the current card's other categories (spec section 11).
import { pageWithCategories, categoryCounts } from './wiki.js';

export class PanelView {
  // getContext() returns { card, category } for the card on screen.
  // onSearch(query); onCategory(card, category); onRequestClose().
  constructor(stage, { getContext, onSearch, onCategory, onRequestClose }) {
    this.stage = stage;
    this.getContext = getContext;
    this.onCategory = onCategory;
    this.isOpen = false;
    this.key = null;
    this.token = 0;

    this.el = document.createElement('aside');
    this.el.className = 'panel';
    this.el.setAttribute('aria-label', 'Explore');
    this.el.inert = true;

    const header = document.createElement('header');
    const title = textEl('h2', 'Explore');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'panel-close';
    close.setAttribute('aria-label', 'Close panel');
    close.textContent = '×';
    close.addEventListener('click', onRequestClose);
    header.append(title, close);

    const form = document.createElement('form');
    form.className = 'panel-search';
    form.setAttribute('role', 'search');
    this.input = document.createElement('input');
    this.input.type = 'search';
    this.input.placeholder = 'Search Wikipedia';
    this.input.enterKeyHint = 'search';
    this.input.setAttribute('aria-label', 'Search Wikipedia');
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Search';
    form.append(this.input, submit);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const query = this.input.value.trim();
      if (query) onSearch(query);
    });

    const section = document.createElement('section');
    section.className = 'panel-categories';
    this.heading = document.createElement('h3');
    this.list = document.createElement('ul');
    this.status = document.createElement('p');
    this.status.className = 'panel-status';
    section.append(this.heading, this.status, this.list);

    this.el.append(header, form, section);
    stage.append(this.el);
  }

  // progress: 0 closed, 1 open. While dragging, transitions are off so it follows the finger.
  setProgress(progress, dragging = false) {
    this.stage.classList.toggle('dragging', dragging);
    this.stage.style.setProperty('--panel', String(Math.min(1, Math.max(0, progress))));
  }

  show() {
    this.prepare();
    this.isOpen = true;
    this.el.inert = false;
    this.setProgress(1);
  }

  hide() {
    this.isOpen = false;
    this.el.inert = true;
    this.input.blur();
    this.setProgress(0);
  }

  // Load the categories for the card on screen; reuses the last result for the same card.
  async prepare() {
    const { card, category } = this.getContext();
    const key = `${card?.uid ?? ''}|${card?.pageid ?? ''}|${category ?? ''}`;
    if (key === this.key) return;
    this.key = key;
    const token = ++this.token;
    this.list.replaceChildren();

    if (!card) {
      this.heading.textContent = 'Categories';
      this.setStatus('No card on screen');
      return;
    }
    this.heading.textContent = `Other categories for ${card.title}`;
    this.setStatus('Loading…');

    try {
      const found = await pageWithCategories(card.title);
      if (token !== this.token) return;
      const categories = (found?.categories ?? []).filter((c) => c.title !== category);
      if (!categories.length) {
        this.setStatus('No other categories');
        return;
      }
      this.setStatus(null);
      const counts = new Map();
      for (const c of categories) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const name = textEl('span', c.title.replace(/^Category:/, ''));
        name.className = 'panel-category-name';
        const count = textEl('span', '');
        count.className = 'panel-category-count';
        counts.set(c.title, count);
        button.append(name, count);
        button.addEventListener('click', () => this.onCategory(card, c));
        item.append(button);
        this.list.append(item);
      }
      // Page counts are a nice-to-have: one extra call, and the list works without them.
      const result = await categoryCounts(categories.map((c) => c.title)).catch(() => null);
      if (token !== this.token || !result) return;
      for (const [title, el] of counts) {
        const n = result.get(title);
        if (n !== undefined) el.textContent = `${n.toLocaleString()} ${n === 1 ? 'page' : 'pages'}`;
      }
    } catch (err) {
      if (token !== this.token) return;
      console.error(err);
      this.key = null;
      this.setStatus(err.message || 'Couldn’t load categories');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => this.prepare());
      this.status.append(' ', retry);
    }
  }

  setStatus(text) {
    this.status.hidden = !text;
    this.status.textContent = text ?? '';
  }
}

function textEl(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
