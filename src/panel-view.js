// Explore panel: search and saved items (spec sections 11, 12).
// It drops down from the top over the card, which stays visible below it under a scrim.
import { attachSheetDrag } from './sheet-drag.js';
import { savedPages, savedCategories, isCategorySaved, toggleCategory } from './saved.js';

export class PanelView {
  // getContext() returns { card, category } for the card on screen.
  // onSearch(query); onSavedPages(); onSavedCategory(title);
  // onRequestClose().
  constructor(stage, { getContext, onSearch, onSavedPages, onSavedCategory, onRequestClose }) {
    this.onSavedPages = onSavedPages;
    this.onSavedCategory = onSavedCategory;
    this.stage = stage;
    this.getContext = getContext;
    this.isOpen = false;

    // Tapping the card below the panel closes it.
    this.scrim = document.createElement('div');
    this.scrim.className = 'panel-scrim';
    this.scrim.addEventListener('click', onRequestClose);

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
    // Focusing the box highlights any previous query so typing replaces it.
    let justFocused = false;
    this.input.addEventListener('focus', () => {
      this.input.select();
      justFocused = true;
    });
    // The mouse-up that finishes a click would otherwise collapse the selection.
    this.input.addEventListener('mouseup', (e) => {
      if (justFocused) e.preventDefault();
      justFocused = false;
    });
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
    this.saved = document.createElement('div');
    this.saved.className = 'panel-saved';
    section.append(this.saved);

    const handle = document.createElement('div');
    handle.className = 'panel-handle';

    this.el.append(header, form, section, handle);
    stage.append(this.scrim, this.el);

    // Drag up (from the header or the handle) to close.
    attachSheetDrag(this.el, {
      dir: -1,
      handle: 'header, .panel-handle',
      onMove: (distance) => this.setProgress(1 - distance / (this.el.offsetHeight || 1), true),
      onRelease: (commit, distance) => {
        // Finish from where the finger left it.
        this.setProgress(1 - distance / (this.el.offsetHeight || 1), false);
        if (commit) onRequestClose();
        else this.setProgress(1);
      },
    });
  }

  focusSearch() {
    this.input.focus({ preventScroll: true });
  }

  // progress: 0 closed, 1 open. While dragging, transitions are off so it follows the finger.
  setProgress(progress, dragging = false) {
    this.stage.classList.toggle('dragging', dragging);
    this.stage.style.setProperty('--panel', String(Math.min(1, Math.max(0, progress))));
  }

  show() {
    this.renderSaved();
    this.isOpen = true;
    this.el.inert = false;
    this.scrim.classList.add('open');
    this.setProgress(1);
  }

  hide() {
    this.isOpen = false;
    this.el.inert = true;
    this.scrim.classList.remove('open');
    this.input.blur();
    this.setProgress(0);
  }

  // Saved items sit above the card's categories: save/unsave this category, the saved
  // pages, and the saved categories as quick picks.
  renderSaved() {
    const { category } = this.getContext();
    const rows = [];
    if (category) {
      const name = category.replace(/^Category:/, '');
      const saved = isCategorySaved(category);
      const toggle = rowButton(`${saved ? '★ Saved' : '☆ Save'} this category`, name);
      toggle.addEventListener('click', () => {
        toggleCategory(category);
        this.renderSaved();
      });
      rows.push(toggle);
    }
    const pages = savedPages();
    if (pages.length) {
      const open = rowButton('Saved pages', `${pages.length.toLocaleString()} ${pages.length === 1 ? 'page' : 'pages'}`);
      open.addEventListener('click', () => this.onSavedPages());
      rows.push(open);
    }
    const categories = savedCategories();
    if (categories.length) {
      const heading = textEl('h3', 'Saved categories');
      const list = document.createElement('ul');
      for (const c of categories) {
        const item = document.createElement('li');
        const button = rowButton(c.title.replace(/^Category:/, ''), '');
        button.addEventListener('click', () => this.onSavedCategory(c.title));
        item.append(button);
        list.append(item);
      }
      rows.push(heading, list);
    }
    const wrap = document.createElement('ul');
    const plain = rows.filter((r) => r.tagName === 'BUTTON').map((b) => {
      const li = document.createElement('li');
      li.append(b);
      return li;
    });
    wrap.append(...plain);
    this.saved.replaceChildren(wrap, ...rows.filter((r) => r.tagName !== 'BUTTON'));
  }
}

function rowButton(label, detail) {
  const button = document.createElement('button');
  button.type = 'button';
  button.append(textEl('span', label), textEl('span', detail));
  button.lastChild.className = 'panel-category-count';
  return button;
}

function textEl(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
