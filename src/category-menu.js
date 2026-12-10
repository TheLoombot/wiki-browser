// The "other categories for this page" menu: a small list that drops down from the layers
// button on a card. Categories load when the menu opens (one call, cached by the caller's
// wiki module), so cards that are never asked cost nothing.
import { pageWithCategories, categoryCounts } from './wiki.js';

export class CategoryMenu {
  // onPick(card, category) is called when a category is chosen.
  constructor({ onPick }) {
    this.onPick = onPick;
    this.el = null;
    this.token = 0;
    this.close = this.close.bind(this);
    this.onKey = (e) => {
      if (e.key === 'Escape') this.close();
    };
    this.onOutside = (e) => {
      if (!this.el || this.el.contains(e.target) || e.target.closest?.('.card-cats')) return;
      this.close();
      // The tap that dismisses the menu must not also reach the card (which would open the
      // article). If no click follows (a scroll, say), stop listening shortly after.
      const swallow = (click) => {
        click.stopPropagation();
        click.preventDefault();
      };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 400);
    };
  }

  get isOpen() {
    return Boolean(this.el);
  }

  // card: the card; current: the category being browsed (left out of the list); host: the
  // card element the menu sits in.
  toggle(card, current, host) {
    const wasOpenHere = this.el?.parentNode === host;
    this.close();
    if (wasOpenHere) return;
    const token = ++this.token;
    this.el = document.createElement('div');
    this.el.className = 'cat-menu';
    this.el.setAttribute('role', 'menu');
    // Clicks in the menu must not reach the card (which opens the article).
    this.el.addEventListener('click', (e) => e.stopPropagation());
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
    clearTimeout(this.unlockTimer);
    this.host = host;
    this.wrap = host.closest('.feed-wrap');
    host.classList.add('menu-host');
    this.wrap?.classList.add('menu-open');
    this.show(`Other Categories Containing ${card.title}`, 'Loading…');
    host.append(this.el);
    document.addEventListener('pointerdown', this.onOutside, true);
    document.addEventListener('keydown', this.onKey);
    this.load(card, current, token);
  }

  show(heading, status) {
    const title = document.createElement('h3');
    title.textContent = heading;
    const note = document.createElement('p');
    note.textContent = status;
    this.el.replaceChildren(title, note);
  }

  async load(card, current, token) {
    try {
      const found = await pageWithCategories(card.title);
      if (token !== this.token || !this.el) return;
      const categories = (found?.categories ?? []).filter((c) => c.title !== current);
      if (!categories.length) {
        this.el.lastChild.textContent = 'No other categories';
        return;
      }
      const list = document.createElement('ul');
      const counts = new Map();
      for (const c of categories) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        const name = document.createElement('span');
        name.className = 'panel-category-name';
        name.textContent = c.title.replace(/^Category:/, '');
        const count = document.createElement('span');
        count.className = 'panel-category-count';
        counts.set(c.title, count);
        button.append(name, count);
        button.addEventListener('click', () => {
          this.close();
          this.onPick(card, c);
        });
        item.append(button);
        list.append(item);
      }
      this.el.lastChild.replaceWith(list);
      // Page counts are a nice-to-have: one extra call, and the list works without them.
      const result = await categoryCounts(categories.map((c) => c.title)).catch(() => null);
      if (token !== this.token || !result) return;
      for (const [title, el] of counts) {
        const n = result.get(title);
        if (n !== undefined) el.textContent = `${n.toLocaleString()} ${n === 1 ? 'page' : 'pages'}`;
      }
    } catch (err) {
      if (token !== this.token || !this.el) return;
      console.error(err);
      this.el.lastChild.textContent = err.message || 'Couldn’t load categories';
    }
  }

  close() {
    this.token++;
    this.el?.remove();
    this.el = null;
    this.host?.classList.remove('menu-host');
    // The page stays locked a moment longer, so the touch that dismissed the menu can't
    // also start a scroll.
    const wrap = this.wrap;
    this.unlockTimer = setTimeout(() => wrap?.classList.remove('menu-open'), 350);
    this.host = null;
    this.wrap = null;
    document.removeEventListener('pointerdown', this.onOutside, true);
    document.removeEventListener('keydown', this.onKey);
  }
}
