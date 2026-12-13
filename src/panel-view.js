// Explore panel: search and saved items (spec sections 11, 12).
// A popover over the card, styled like the category menu; a tap on the card behind closes it.
import { savedPages } from './saved.js';

export class PanelView {
  // onSearch(query) may return a promise of { error } to show under the box; onSavedPages();
  // onRequestClose().
  constructor(stage, { onSearch, onSavedPages, onRequestClose }) {
    this.onSavedPages = onSavedPages;
    this.stage = stage;
    this.isOpen = false;

    // Tapping the card behind the panel closes it (the scrim is invisible).
    this.scrim = document.createElement('div');
    this.scrim.className = 'panel-scrim';
    this.scrim.addEventListener('click', onRequestClose);

    this.el = document.createElement('aside');
    this.el.className = 'panel';
    this.el.setAttribute('aria-label', 'Explore');
    this.el.inert = true;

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
    // Why a search found nothing, shown under the box so the panel stays usable.
    this.note = document.createElement('p');
    this.note.className = 'panel-note';
    this.note.hidden = true;
    this.input.addEventListener('input', () => this.setNote(''));
    let searching = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const query = this.input.value.trim();
      if (!query || searching) return;
      searching = true;
      submit.disabled = true;
      submit.classList.add('busy'); // a spinner in place of the label
      submit.setAttribute('aria-busy', 'true');
      this.setNote('');
      try {
        const result = await onSearch(query);
        if (result?.error) {
          this.setNote(result.error);
          this.focusSearch();
        }
      } finally {
        searching = false;
        submit.disabled = false;
        submit.classList.remove('busy');
        submit.removeAttribute('aria-busy');
      }
    });

    const section = document.createElement('section');
    section.className = 'panel-categories';
    this.saved = document.createElement('div');
    this.saved.className = 'panel-saved';
    section.append(this.saved);

    this.el.append(form, this.note, section);
    stage.append(this.scrim, this.el);
  }

  setNote(text) {
    this.note.textContent = text;
    this.note.hidden = !text;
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
    this.setNote('');
    this.isOpen = false;
    this.el.inert = true;
    this.scrim.classList.remove('open');
    this.input.blur();
    this.setProgress(0);
  }

  // The saved pages row (only once something is saved).
  renderSaved() {
    const pages = savedPages();
    if (!pages.length) {
      this.saved.replaceChildren();
      return;
    }
    const open = rowButton('Saved pages', `${pages.length.toLocaleString()} ${pages.length === 1 ? 'page' : 'pages'}`);
    open.addEventListener('click', () => this.onSavedPages());
    const item = document.createElement('li');
    item.append(open);
    const list = document.createElement('ul');
    list.append(item);
    this.saved.replaceChildren(list);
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
