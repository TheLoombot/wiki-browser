#!/usr/bin/env node
// One-off look at what the app misses by showing only the pages directly in each category:
// walks each category source's subcategory tree and counts the pages found at each depth.
// Read-only: it changes nothing in the repo.
//
//   node scripts/subcategory-census.mjs [maxDepth=2] [maxCategories=60] [out=subcategory-census.json]
//
// Per source it prints: pages directly in the category, subcategories, and how many NEW
// pages (not already found) each further level adds, plus the biggest first-level
// subcategories and a few sample titles from the deeper levels, to judge whether they are
// still on topic. maxCategories caps the walk per source (breadth-first, so the nearest
// subcategories come first); a source that hits the cap is marked "capped".
import { readFile, writeFile } from 'node:fs/promises';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) subcategory-census';
const MAX_DEPTH = Number(process.argv[2]) || 2;
const MAX_CATEGORIES = Number(process.argv[3]) || 60;
const OUT = process.argv[4] || 'subcategory-census.json';
const PAUSE_MS = 150;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let calls = 0;
async function api(params, attempt = 0) {
  const url = new URL(API);
  url.search = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  await sleep(PAUSE_MS);
  calls++;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`HTTP ${res.status}`);
    await sleep(5000 * 2 ** attempt);
    return api(params, attempt + 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(`${data.error.code}: ${data.error.info}`);
  return data;
}

// The main-namespace pages and the subcategories directly in a category.
async function members(category) {
  const pages = [];
  const subcats = [];
  let cont = {};
  do {
    const data = await api({ action: 'query', list: 'categorymembers', cmtitle: category, cmtype: 'page|subcat', cmlimit: 500, ...cont });
    for (const m of data.query.categorymembers) {
      if (m.ns === 14) subcats.push(m.title);
      else if (m.ns === 0) pages.push(m.title);
    }
    cont = data.continue ?? null;
  } while (cont);
  return { pages, subcats };
}

// Page counts of categories (direct pages only), 50 titles a call.
async function sizes(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const data = await api({ action: 'query', titles: titles.slice(i, i + 50).join('|'), prop: 'categoryinfo' });
    for (const p of data.query.pages) out.set(p.title, p.categoryinfo?.pages ?? 0);
  }
  return out;
}

const pick = (items, n) => {
  const a = [...items];
  let s = 11;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    const j = Math.floor((s / 4294967296) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
};

async function walk(root) {
  const seenPages = new Set();
  const seenCats = new Set([root]);
  const perDepth = []; // { categories, newPages, samples }
  let level = [root];
  let capped = false;
  let firstLevel = [];
  for (let depth = 0; depth <= MAX_DEPTH && level.length; depth++) {
    const next = [];
    const fresh = [];
    for (const cat of level) {
      const { pages, subcats } = await members(cat);
      for (const p of pages) if (!seenPages.has(p)) (seenPages.add(p), fresh.push(p));
      for (const c of subcats) {
        if (seenCats.has(c)) continue;
        if (seenCats.size >= MAX_CATEGORIES) {
          capped = true;
          continue;
        }
        seenCats.add(c);
        next.push(c);
      }
    }
    perDepth.push({ depth, categories: level.length, newPages: fresh.length, samples: pick(fresh, 6) });
    if (depth === 0) firstLevel = next;
    level = next;
  }
  const biggest = [];
  if (firstLevel.length) {
    const size = await sizes(firstLevel);
    biggest.push(...[...size].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, pages]) => ({ name, pages })));
  }
  return { perDepth, categoriesVisited: seenCats.size, totalPages: seenPages.size, capped, subcategories: firstLevel.length, biggest };
}

const { sources } = JSON.parse(await readFile(new URL('../data/sources.json', import.meta.url), 'utf8'));
const results = [];
// (the big Featured and Good categories hold tens of thousands of pages: not worth walking)
for (const source of sources.filter((s) => s.type === 'category' && !/^Category:(Featured|Good) /.test(s.id))) {
  const r = await walk(source.id);
  results.push({ source: source.id, ...r });
  const direct = r.perDepth[0].newPages;
  const adds = r.perDepth.slice(1).map((d) => `+${d.newPages}`).join(' ');
  console.log(`${source.title}: ${direct} direct, ${r.subcategories} subcats; deeper ${adds || 'none'} => ${r.totalPages} total${r.capped ? ' (capped)' : ''}`);
}
await writeFile(OUT, JSON.stringify({ maxDepth: MAX_DEPTH, maxCategories: MAX_CATEGORIES, calls, results }, null, 1));

console.log(`\n${calls} API calls. Details (largest subcategories, sample titles per level): ${OUT}`);
