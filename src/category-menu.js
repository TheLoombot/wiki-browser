// The "other categories for this page" menu: a small list that drops down near the details
// button, over the page. Categories load when the menu opens (one call, cached by the caller's
// wiki module), so cards that are never asked cost nothing.
import { pageWithCategories, categoryCounts, placeDetails } from './wiki.js';
import { formatDegrees, describeRegion, describeRelative, otherWorld, shortDistance } from './place.js';

export class CategoryMenu {
  // onPick(card, category) is called when a category is chosen.
  constructor({ stage, onPick, onOpenPage, onSubcategory, onSubcategoriesOpen }) {
    this.stage = stage;
    this.onPick = onPick;
    this.onSubcategoriesOpen = onSubcategoriesOpen; // (open): the subcategory list opened or closed
    this.onSubcategory = onSubcategory; // (category): a subcategory was chosen from the category bar
    this.onOpenPage = onOpenPage; // (title): open a nearby page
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
    this.show(card.title, 'Loading…');
    this.stage.append(this.scrim, this.el);
    document.addEventListener('keydown', this.onKey);
    this.load(card, current, token);
  }

  // The subcategories of the category being browsed, opened from its name in the bar. The list
  // is already loaded (the bar only offers it once there is something to show).
  showSubcategories(category, subs) {
    this.close();
    ++this.token;
    this.scrim = document.createElement('div');
    this.scrim.className = 'menu-scrim';
    this.scrim.addEventListener('click', this.close);
    this.el = document.createElement('div');
    this.el.className = 'cat-menu from-bar';
    this.subsOpen = true;
    this.onSubcategoriesOpen?.(true);
    this.el.setAttribute('role', 'menu');
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
    const title = document.createElement('h3');
    title.textContent = 'Sub-Categories';
    const list = document.createElement('ul');
    for (const sub of subs) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      const name = document.createElement('span');
      name.className = 'panel-category-name';
      name.textContent = sub.title.replace(/^Category:/, '');
      const count = document.createElement('span');
      count.className = 'panel-category-count';
      count.textContent = `${sub.pages.toLocaleString()} ${sub.pages === 1 ? 'page' : 'pages'}`;
      button.append(name, count);
      button.addEventListener('click', () => {
        this.close();
        this.onSubcategory?.(sub);
      });
      item.append(button);
      list.append(item);
    }
    this.el.append(title, list);
    this.stage.append(this.scrim, this.el);
    document.addEventListener('keydown', this.onKey);
  }

  show(heading, status) {
    const title = document.createElement('h3');
    title.textContent = heading;
    const note = document.createElement('p');
    note.textContent = status;
    this.el.replaceChildren(title, note);
  }

  // The sheet: where the page is (if it has coordinates), its other categories, and the pages
  // around it. Categories come first and fill in at once; the place and nearby pages follow.
  async load(card, current, token) {
    try {
      const found = await pageWithCategories(card.title);
      if (token !== this.token || !this.el) return;
      const sections = [];
      const place = found?.coords ? this.placeSection(found) : null;
      if (place) sections.push(place.section);
      const categories = (found?.categories ?? []).filter((c) => c.title !== current);
      const cats = categories.length ? this.categorySection(card, categories) : null;
      if (cats) sections.push(cats.section);
      if (!sections.length) {
        this.el.lastChild.textContent = 'Nothing more to show';
        return;
      }
      this.el.lastChild.replaceWith(...sections);
      // The rest is nice-to-have, and each part works without the others.
      if (place) {
        placeDetails(found).then(
          (details) => {
            if (token !== this.token || !this.el) return;
            place.fill(details);
            const list = place.nearbyList(details);
            if (list) this.el.append(list);
          },
          () => {},
        );
      }
      if (cats) {
        const result = await categoryCounts(categories.map((c) => c.title)).catch(() => null);
        if (token !== this.token || !result) return;
        for (const [title, el] of cats.counts) {
          const n = result.get(title);
          if (n !== undefined) el.textContent = `${n.toLocaleString()} ${n === 1 ? 'page' : 'pages'}`;
        }
      }
    } catch (err) {
      if (token !== this.token || !this.el) return;
      console.error(err);
      this.el.lastChild.textContent = err.message || 'Couldn’t load';
    }
  }

  label(text) {
    const h = document.createElement('h4');
    h.textContent = text;
    return h;
  }

  // "Place": the degrees at once; the region and the nearest known place when they arrive.
  placeSection(found) {
    const { coords } = found;
    const world = otherWorld(coords.globe);
    const section = document.createElement('section');
    const lines = document.createElement('div');
    lines.className = 'place';
    const where = document.createElement('p');
    where.className = 'place-where';
    where.hidden = true;
    const near = document.createElement('p');
    near.className = 'place-near';
    near.hidden = true;
    const degrees = document.createElement('p');
    degrees.className = 'place-degrees';
    degrees.textContent = `${world ? `On ${world} · ` : ''}${formatDegrees(coords.lat, coords.lon, coords.dim)}`;
    lines.append(where, near, degrees);
    section.append(this.label('Place'), lines);
    return {
      section,
      fill: ({ region, country, near: pages }) => {
        const text = describeRegion({ region, country });
        if (text) {
          where.textContent = text;
          where.hidden = false;
        }
        // The nearest town or city, for "about 4 km south-west of …".
        const town = pages.find((p) => p.type === 'city' && p.dist >= 1500) ?? null;
        if (town) {
          near.textContent = describeRelative(coords, town);
          near.hidden = false;
        }
      },
      nearbyList: ({ near: pages }) => {
        if (!pages.length) return null;
        const wrap = document.createElement('section');
        const list = document.createElement('ul');
        for (const page of pages.slice(0, 6)) {
          const item = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          const name = document.createElement('span');
          name.className = 'panel-category-name';
          name.textContent = page.title;
          const dist = document.createElement('span');
          dist.className = 'panel-category-count';
          dist.textContent = shortDistance(page.dist);
          button.append(name, dist);
          button.addEventListener('click', () => {
            this.close();
            this.onOpenPage?.(page.title);
          });
          item.append(button);
          list.append(item);
        }
        wrap.append(this.label('Nearby'), list);
        return wrap;
      },
    };
  }

  categorySection(card, categories) {
    const section = document.createElement('section');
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
    section.append(this.label(`Other categories containing ${card.title}`), list);
    return { section, counts };
  }

  close() {
    if (this.subsOpen) {
      this.subsOpen = false;
      this.onSubcategoriesOpen?.(false);
    }
    this.token++;
    this.el?.remove();
    this.scrim?.remove();
    this.el = null;
    this.scrim = null;
    document.removeEventListener('keydown', this.onKey);
  }
}
