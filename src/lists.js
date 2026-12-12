// Sources for the dice: the registry (data/sources.json) and the lists it points at
// (data/lists/<id>.json, built by scripts/build-lists.mjs). See Feed.startRandom. The app only
// reads these files and Wikipedia: nothing here calls another site.
const dataUrl = (path) => new URL(`../data/${path}`, import.meta.url);

async function getJson(path) {
  const res = await fetch(dataUrl(path));
  if (!res.ok) throw new Error(`Couldn’t load ${path} (HTTP ${res.status})`);
  return res.json();
}

let sources = null;

// [{ type: 'category' | 'list', id, title, weight }]
export function loadSources() {
  sources ??= getJson('sources.json')
    .then((data) => data.sources)
    .catch((err) => {
      sources = null; // allow a retry
      throw err;
    });
  return sources;
}

// A source chosen at random in proportion to its weight (weight 0 = never).
export function pickSource(list, rand = Math.random) {
  const pool = list.filter((s) => s.weight > 0);
  const total = pool.reduce((sum, s) => sum + s.weight, 0);
  let r = rand() * total;
  for (const s of pool) {
    r -= s.weight;
    if (r < 0) return s;
  }
  return pool.at(-1) ?? null;
}

const lists = new Map();

// { id, title, items: [{ pageid, title, date }] }, in file order (newest first for dated lists;
// the feed shuffles them). Cached for the session.
export function loadList(id) {
  if (!lists.has(id)) {
    const loading = loadFile(id).catch((err) => {
      lists.delete(id);
      throw err;
    });
    lists.set(id, loading);
  }
  return lists.get(id);
}

async function loadFile(id) {
  const data = await getJson(`lists/${id}.json`);
  return {
    id: data.id,
    title: data.title,
    items: data.items.map(([pageid, title, date]) => ({ pageid, title, date: date ?? null })),
  };
}
