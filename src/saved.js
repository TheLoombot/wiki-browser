// Saved pages and categories, kept in this browser's localStorage (no account or sync).
const KEY = 'wiki-cards-saved';

let data = load();
const listeners = new Set();

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    return { pages: parsed?.pages ?? [], categories: parsed?.categories ?? [] };
  } catch {
    return { pages: [], categories: [] };
  }
}

function commit() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Could not save', err);
  }
  for (const listener of listeners) listener();
}

export function onSavedChange(listener) {
  listeners.add(listener);
}

// Newest first.
export const savedPages = () => data.pages.slice();
export const savedCategories = () => data.categories.slice();
export const isPageSaved = (pageid) => data.pages.some((p) => p.pageid === pageid);
export const isCategorySaved = (title) => data.categories.some((c) => c.title === title);

// card: { pageid, title, description, image }. Returns whether the page is now saved.
export function togglePage(card) {
  if (isPageSaved(card.pageid)) {
    data.pages = data.pages.filter((p) => p.pageid !== card.pageid);
    commit();
    return false;
  }
  const { pageid, title, description = null, image = null } = card;
  data.pages.unshift({ pageid, title, description, image, savedAt: Date.now() });
  commit();
  return true;
}

export function toggleCategory(title) {
  if (isCategorySaved(title)) {
    data.categories = data.categories.filter((c) => c.title !== title);
    commit();
    return false;
  }
  data.categories.unshift({ title, savedAt: Date.now() });
  commit();
  return true;
}

// A ☆/★ toggle button for a page.
export function setSaveButton(button, saved, title) {
  button.textContent = saved ? '★' : '☆';
  button.setAttribute('aria-pressed', String(saved));
  button.setAttribute('aria-label', `${saved ? 'Unsave' : 'Save'} ${title}`);
}
