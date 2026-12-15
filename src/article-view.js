// Full-article sheet over the feed (spec sections 5.5, 12): a bottom sheet the width
// of the card column, with a strip of the card still visible above it.
import { articleHtml, pageWithCategories, isBoilerplateFile } from './wiki.js';
import { PhotoViewer, describePhoto } from './photo-viewer.js';
import { isPageSaved, togglePage, setSaveButton } from './saved.js';
import { classifyLink } from './links.js';
import { attachSheetDrag } from './sheet-drag.js';

const WIKI_BASE = 'https://en.wikipedia.org/wiki/';
const MAX_CACHED = 10;
const MIN_ZOOMABLE = 24; // photos shown narrower than this (the tiniest inline glyphs) are not enlargeable
const SLIDE_MS = 320; // keep in sync with the transitions in styles.css

const viewer = new PhotoViewer(); // one for the page: it covers every column's article
export { viewer as photoViewer };

export class ArticleView {
  // onFollow(title): an internal article link was tapped. onRequestClose(): close button,
  // tap on the card strip, or a drag down.
  constructor(root, { onFollow, onRequestClose, onChange = () => {} }) {
    this.onFollow = onFollow;
    this.onChange = onChange;
    this.onRequestClose = onRequestClose;
    this.openTitle = null;
    this.token = 0;
    this.hideTimer = null;
    // Parsed articles and where the reader was in them, so an article we followed a link
    // away from reopens instantly, at the same spot, when we come back to it.
    this.articles = new Map();
    this.scrolls = new Map();

    this.layer = document.createElement('div');
    this.layer.className = 'sheet-layer';
    this.layer.hidden = true;

    // Tapping the strip of the card above the sheet closes it.
    this.scrim = document.createElement('div');
    this.scrim.className = 'sheet-scrim';
    this.scrim.addEventListener('click', onRequestClose);

    this.el = document.createElement('div');
    this.el.className = 'article';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');

    const header = document.createElement('header');
    this.header = header;
    this.heading = document.createElement('h1');
    // Tapping the header (not its buttons) scrolls back to the top; iOS's status-bar tap can't
    // reach this inner scroller.
    header.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'article-close';
    close.setAttribute('aria-label', 'Close article');
    close.title = 'Close article';
    // An SVG, not a × character: a glyph sits off-centre because of the font's metrics.
    close.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    close.addEventListener('click', onRequestClose);
    this.saveButton = document.createElement('button');
    this.saveButton.type = 'button';
    this.saveButton.className = 'article-save';
    this.resetSaveButton();
    this.saveButton.addEventListener('click', () => this.toggleSave());
    this.wikiLink = document.createElement('a');
    this.wikiLink.className = 'article-wiki';
    this.wikiLink.target = '_blank';
    this.wikiLink.rel = 'noopener noreferrer';
    this.wikiLink.title = 'Open on Wikipedia';
    this.wikiLink.setAttribute('aria-label', 'Open on Wikipedia');
    this.wikiLink.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>';
    header.append(this.heading, this.wikiLink, this.saveButton, close);

    this.body = document.createElement('div');
    this.body.className = 'article-body';
    this.body.addEventListener('click', (e) => this.onClick(e));

    this.el.append(header, this.body);
    this.layer.append(this.scrim, this.el);
    root.append(this.layer);
    this.closeButton = close;

    attachSheetDrag(this.el, {
      dir: 1,
      handle: 'header',
      canDragBody: () => this.el.scrollTop <= 0,
      onMove: (distance) => {
        this.layer.classList.add('dragging');
        this.el.style.transform = `translateY(${distance}px)`;
        this.scrim.style.opacity = String(Math.max(0, 1 - distance / (this.el.clientHeight || 1)));
      },
      onRelease: (commit) => {
        this.layer.classList.remove('dragging');
        if (commit) {
          // Finish the slide from where the finger left it; close() then tidies up.
          this.el.style.transform = 'translateY(100%)';
          this.scrim.style.opacity = '0';
          this.onRequestClose();
        } else {
          this.clearDrag();
        }
      },
    });
  }

  get isOpen() {
    return this.layer.classList.contains('open');
  }

  // The page shown, for saving. Saving needs its card (image, description), fetched on demand.
  async toggleSave() {
    const page = this.page;
    if (!page) return;
    if (!isPageSaved(page.pageid)) {
      const found = await pageWithCategories(page.title).catch(() => null);
      togglePage(found?.card ?? { pageid: page.pageid, title: page.title });
    } else {
      togglePage({ pageid: page.pageid });
    }
    this.refreshSaved();
  }

  // The star is always in the header (so nothing shifts when the article arrives); it is
  // inactive until there is a page to save.
  resetSaveButton() {
    const b = this.saveButton;
    b.disabled = true;
    b.textContent = '☆';
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', 'Save');
    b.title = 'Save this page';
  }

  refreshSaved() {
    if (!this.page) return;
    setSaveButton(this.saveButton, isPageSaved(this.page.pageid), this.page.title);
  }

  // Browsers forget the scroll position of an element while it is display:none, which is what
  // happens when its column is hidden; the column saves it on hide and restores it on show.
  saveScroll() {
    if (this.isOpen) this.hiddenAt = this.el.scrollTop;
  }

  restoreScroll() {
    if (this.isOpen && this.hiddenAt !== undefined) this.el.scrollTop = this.hiddenAt;
  }

  clearDrag() {
    this.el.style.transform = '';
    this.scrim.style.opacity = '';
  }

  // restore: come back to where the reader left off (history back) rather than the top.
  async open(title, { restore = false } = {}) {
    if (this.isOpen && this.openTitle === title) return;
    const token = ++this.token;
    this.openTitle = title;
    clearTimeout(this.hideTimer);
    this.heading.textContent = title;
    this.wikiLink.href = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    this.page = null;
    this.resetSaveButton();
    this.body.replaceChildren(message('Loading…'));
    this.el.scrollTop = 0;

    if (!this.isOpen) {
      this.clearDrag();
      this.layer.hidden = false;
      void this.layer.offsetWidth; // start the slide from the closed position
      this.layer.classList.add('open');
    }
    this.closeButton.focus({ preventScroll: true });
    this.onChange();

    try {
      let data = this.articles.get(title);
      if (!data) {
        data = await articleHtml(title);
        if (token !== this.token) return;
        this.articles.set(title, data);
        if (this.articles.size > MAX_CACHED) this.articles.delete(this.articles.keys().next().value);
      }
      this.render(data);
      if (restore) this.el.scrollTop = this.scrolls.get(title) ?? 0;
    } catch (err) {
      if (token !== this.token) return;
      console.error(err);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => {
        this.openTitle = null;
        this.open(title);
      });
      this.body.replaceChildren(message(err.message || 'Couldn’t load the article'), retry);
    }
  }

  close() {
    if (!this.isOpen) return;
    this.token++;
    if (this.openTitle) this.scrolls.set(this.openTitle, this.el.scrollTop);
    this.openTitle = null;
    this.layer.classList.remove('open');
    this.onChange();
    // Keep the content while the sheet slides away.
    this.hideTimer = setTimeout(() => {
      this.layer.hidden = true;
      this.body.replaceChildren();
      this.page = null;
      this.resetSaveButton();
      this.clearDrag();
    }, SLIDE_MS + 30);
  }

  render({ pageid, title, displaytitle, html }) {
    this.page = pageid ? { pageid, title } : null;
    this.saveButton.disabled = !this.page;
    this.refreshSaved();
    const purify = window.DOMPurify;
    // Never insert article HTML unsanitized.
    if (!purify) throw new Error('The HTML sanitizer failed to load');

    this.heading.replaceChildren(purify.sanitize(displaytitle || title, { RETURN_DOM_FRAGMENT: true }));
    const frag = purify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'textarea', 'select'],
    });

    // What the stylesheet hides (stub and message boxes, navboxes) is removed outright: hidden
    // images would still be found by the photo viewer, and would load for nothing.
    for (const el of frag.querySelectorAll(HIDDEN_BOXES)) el.remove();

    for (const img of frag.querySelectorAll('img')) {
      img.loading = 'lazy';
      const src = img.getAttribute('src');
      if (src?.startsWith('//')) img.setAttribute('src', `https:${src}`);
      const srcset = img.getAttribute('srcset');
      if (srcset) img.setAttribute('srcset', srcset.replace(/(^|,\s*)\/\//g, '$1https://'));
      // Photos (not icons or template art) open in the viewer when tapped.
      const photo = describePhoto(img);
      const shown = Number(img.getAttribute('width')) || 0;
      if (photo && shown >= MIN_ZOOMABLE && !isBoilerplateFile(photo.filename, title)) img.classList.add('zoomable');
    }

    for (const a of frag.querySelectorAll('a')) {
      const link = classifyLink(a.getAttribute('href'), [...a.classList]);
      if (link.kind === 'article') {
        a.dataset.title = link.title;
        a.setAttribute('href', WIKI_BASE + encodeURIComponent(link.title.replace(/ /g, '_')));
      } else if (link.kind === 'anchor') {
        a.dataset.anchor = link.id ?? '';
      } else if (link.kind === 'external' && !a.querySelector('img')) {
        // (An image's own link to its File: page stays dead: a tap on a photo opens the viewer.)
        // Leaves the app: a new tab, and no referrer so the site cannot see which article this was.
        a.setAttribute('href', link.url);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.classList.add('ext-link');
      } else {
        // Red links, image wrappers and unusable addresses (mailto:, tel: ...) do nothing.
        a.removeAttribute('href');
        a.classList.add('dead-link');
      }
    }

    reformat(frag);
    this.body.replaceChildren(frag);
    this.el.scrollTop = 0;
  }

  onClick(e) {
    const img = e.target.closest('img.zoomable');
    if (img && this.body.contains(img)) {
      e.preventDefault();
      this.openPhoto(img);
      return;
    }
    const a = e.target.closest('a');
    if (!a || !this.body.contains(a)) return;
    if (a.classList.contains('ext-link')) return; // the browser opens it in a new tab
    e.preventDefault();
    if (a.dataset.title) {
      this.onFollow(a.dataset.title);
    } else if (a.dataset.anchor) {
      this.scrollToAnchor(a.dataset.anchor);
    }
  }

  openPhoto(img) {
    const photos = [];
    let index = 0;
    for (const el of this.body.querySelectorAll('img.zoomable')) {
      const photo = describePhoto(el);
      if (!photo) continue;
      if (el === img) index = photos.length;
      photos.push(photo);
    }
    viewer.show(photos, index);
  }

  // The header is sticky, so scrollIntoView would park the target underneath it. Jump
  // instantly: a smooth scroll drifts when lazy images above the target load and push it down.
  scrollToAnchor(id) {
    const target = this.body.querySelector(`#${CSS.escape(id)}`);
    if (!target) return;
    const inside = target.getBoundingClientRect().top - this.el.getBoundingClientRect().top;
    const top = this.el.scrollTop + inside - this.header.offsetHeight - 12;
    this.el.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  }
}

// Reading layout: drop the notices that sit above the text, then move the infobox and
// other side tables below the first paragraph, in a "Quick facts" disclosure that starts open.
// Keep in step with the `display: none` rule in styles.css (".article-body .metadata" ...).
const HIDDEN_BOXES = '.metadata, .navbox, .noprint, .mw-empty-elt, .mw-editsection';
const NOISE = '.hatnote, .dablink, .ambox, .shortdescription, .sistersitebox, .toc, #toc';
const SIDE_TABLES = 'table.infobox, table.sidebar, table.vertical-navbox, table.infobox_v2';

function reformat(frag) {
  for (const el of frag.querySelectorAll(NOISE)) el.remove();
  const root = frag.querySelector('.mw-parser-output') ?? frag;

  const tables = [...root.querySelectorAll(SIDE_TABLES)].filter((t) => !t.parentElement.closest(SIDE_TABLES));
  if (!tables.length) return;
  const facts = document.createElement('details');
  facts.className = 'quick-facts';
  facts.open = true;
  facts.append(document.createElement('summary'), ...tables);
  facts.firstChild.textContent = 'Quick facts';

  const lead = [...root.children].find((el) => el.tagName === 'P' && el.textContent.trim().length > 40);
  if (lead) lead.after(facts);
  else root.prepend(facts);
}

function message(text) {
  const p = document.createElement('p');
  p.className = 'article-message';
  p.textContent = text;
  return p;
}
