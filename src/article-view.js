// Full-article modal over the feed (spec section 5.5).
import { articleHtml } from './wiki.js';
import { classifyLink } from './links.js';

const WIKI_BASE = 'https://en.wikipedia.org/wiki/';

export class ArticleView {
  // onFollow(title): an internal article link was tapped. onRequestClose(): close button or Esc.
  constructor(root, { onFollow, onRequestClose }) {
    this.onFollow = onFollow;
    this.openTitle = null;
    this.token = 0;

    this.el = document.createElement('div');
    this.el.className = 'article';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');

    const header = document.createElement('header');
    this.heading = document.createElement('h1');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'article-close';
    close.setAttribute('aria-label', 'Close article');
    close.textContent = '×';
    close.addEventListener('click', onRequestClose);
    header.append(this.heading, close);

    this.body = document.createElement('div');
    this.body.className = 'article-body';
    this.body.addEventListener('click', (e) => this.onClick(e));

    this.el.append(header, this.body);
    root.append(this.el);
    this.closeButton = close;
  }

  get isOpen() {
    return !this.el.hidden;
  }

  async open(title) {
    if (this.isOpen && this.openTitle === title) return;
    const token = ++this.token;
    this.openTitle = title;
    this.el.hidden = false;
    document.body.classList.add('modal-open');
    this.heading.textContent = title;
    this.body.replaceChildren(message('Loading…'));
    this.el.scrollTop = 0;
    this.closeButton.focus();

    try {
      const data = await articleHtml(title);
      if (token !== this.token) return;
      this.render(data);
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
    this.token++;
    this.openTitle = null;
    this.el.hidden = true;
    this.body.replaceChildren();
    document.body.classList.remove('modal-open');
  }

  render({ title, displaytitle, html }) {
    const purify = window.DOMPurify;
    // Never insert article HTML unsanitized.
    if (!purify) throw new Error('The HTML sanitizer failed to load');

    this.heading.replaceChildren(purify.sanitize(displaytitle || title, { RETURN_DOM_FRAGMENT: true }));
    const frag = purify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'textarea', 'select'],
    });

    for (const img of frag.querySelectorAll('img')) {
      img.loading = 'lazy';
      const src = img.getAttribute('src');
      if (src?.startsWith('//')) img.setAttribute('src', `https:${src}`);
      const srcset = img.getAttribute('srcset');
      if (srcset) img.setAttribute('srcset', srcset.replace(/(^|,\s*)\/\//g, '$1https://'));
    }

    for (const a of frag.querySelectorAll('a')) {
      const link = classifyLink(a.getAttribute('href'), [...a.classList]);
      if (link.kind === 'article') {
        a.dataset.title = link.title;
        a.setAttribute('href', WIKI_BASE + encodeURIComponent(link.title.replace(/ /g, '_')));
      } else if (link.kind === 'anchor') {
        a.dataset.anchor = link.id ?? '';
      } else {
        // Red links, other namespaces and external links do nothing.
        a.removeAttribute('href');
        a.classList.add('dead-link');
      }
    }

    this.body.replaceChildren(frag);
    this.el.scrollTop = 0;
  }

  onClick(e) {
    const a = e.target.closest('a');
    if (!a || !this.body.contains(a)) return;
    e.preventDefault();
    if (a.dataset.title) {
      this.onFollow(a.dataset.title);
    } else if (a.dataset.anchor) {
      const target = this.body.querySelector(`#${CSS.escape(a.dataset.anchor)}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

function message(text) {
  const p = document.createElement('p');
  p.className = 'article-message';
  p.textContent = text;
  return p;
}
