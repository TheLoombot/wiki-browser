// The "other categories for this page" menu: a small list that drops down near the layers
// button, over the page. Categories load when the menu opens (one call, cached by the caller's
// wiki module), so cards that are never asked cost nothing.
import { pageWithCategories, categoryCounts } from './wiki.js';

export class CategoryMenu {
  // onPick(card, category) is called when a category is chosen.
  constructor({ stage, onPick }) {
    this.stage = stage;
    this.onPick = onPick;
    this.el = null;
    this.scrim = null;
    this.token = 0;
    this.close = this.close.bind(this);
    this.onKey = (e) => {
      if (e.key === 'Escape') this.close();
    };
  }

  get isOpen() {
    return Boolean(this.el);
  }

  // card: the card; current: the category being browsed (left out of the list). The menu and
  // a dimming scrim go over the whole stage, like the search popover: nothing behind can be
  // touched or scrolled, and a tap on the scrim only closes the menu.
  toggle(card, current) {
    this.close();
    const token = ++this.token;
    this.scrim = document.createElement('div');
    this.scrim.className = 'menu-scrim';
    this.scrim.addEventListener('click', this.close);
    this.el = document.createElement('div');
    this.el.className = 'cat-menu';
    this.el.setAttribute('role', 'menu');
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
    this.show(`Other Categories Containing ${card.title}`, 'Loading…');
    this.stage.append(this.scrim, this.el);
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
    this.scrim?.remove();
    this.el = null;
    this.scrim = null;
    document.removeEventListener('keydown', this.onKey);
  }
}
