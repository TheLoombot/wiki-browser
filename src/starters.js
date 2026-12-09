// The starter categories: built offline by scripts/build-starters.mjs into
// data/starter-categories.json (category titles with their page counts).
let loading = null;

// Resolves to an array of category titles ("Category:…").
export function loadStarterCategories() {
  loading ??= fetch(new URL('../data/starter-categories.json', import.meta.url))
    .then((res) => {
      if (!res.ok) throw new Error(`Couldn’t load the starter categories (HTTP ${res.status})`);
      return res.json();
    })
    .then((list) => list.map((c) => c.title))
    .catch((err) => {
      loading = null; // allow a retry
      throw err;
    });
  return loading;
}
