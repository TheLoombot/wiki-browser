#!/usr/bin/env node
// One-off analysis for the photo blocklist (BOILERPLATE_FILES in src/wiki.js): which files turn
// up on many different pages? Banner, maintenance and navigation templates put the same few
// icons on page after page, so a file used by many unrelated articles is almost never a photo
// of the article. Samples pages from every source in data/sources.json, lists the files each
// page uses (prop=images, so template icons are included), and counts pages per file.
//
//   node scripts/icon-census.mjs [pagesPerSource=30] [out=icon-census.json]
//
// Prints files seen on at least MIN_PAGES pages that the blocklist does not catch yet, and which
// blocklist patterns matched nothing or only a rarely used file. Read the output, then edit the
// blocklist by hand: a file can be common because it is an icon, or because it is a genuinely
// popular picture (a national flag, a famous portrait).
import { readFile, writeFile } from 'node:fs/promises';
import { isBoilerplateFile } from '../src/wiki.js';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) icon-census';
const PER_SOURCE = Number(process.argv[2]) || 30;
const OUT = process.argv[3] || 'icon-census.json';
const MIN_PAGES = 3;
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

// A deterministic shuffle, so a rerun samples the same pages.
function shuffled(items, seed = 7) {
  const a = [...items];
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function categoryTitles(category) {
  const titles = [];
  let cont = {};
  do {
    const data = await api({ action: 'query', list: 'categorymembers', cmtitle: category, cmnamespace: 0, cmlimit: 500, ...cont });
    titles.push(...data.query.categorymembers.map((m) => m.title));
    cont = data.continue ?? null;
  } while (cont && titles.length < 2000);
  return titles;
}

async function sampleFor(source) {
  if (source.type === 'list') {
    const list = JSON.parse(await readFile(new URL(`../data/lists/${source.id}.json`, import.meta.url), 'utf8'));
    return shuffled(list.items.map((i) => i[1])).slice(0, PER_SOURCE);
  }
  return shuffled(await categoryTitles(source.id)).slice(0, PER_SOURCE);
}

// Files used on each page, with continuation (imlimit caps at 500 per call).
async function filesOf(titles) {
  const files = new Map(titles.map((t) => [t, new Set()]));
  const alias = new Map();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    let cont = {};
    do {
      const data = await api({ action: 'query', titles: batch.join('|'), redirects: 1, prop: 'images', imlimit: 500, ...cont });
      for (const n of [...(data.query.normalized ?? []), ...(data.query.redirects ?? [])]) alias.set(n.to, alias.get(n.from) ?? n.from);
      for (const p of data.query.pages) {
        const key = alias.get(p.title) ?? p.title;
        const set = files.get(key) ?? files.get(p.title);
        for (const im of p.images ?? []) set?.add(im.title.replace(/^File:/, ''));
      }
      cont = data.continue ?? null;
    } while (cont);
  }
  return files;
}

const { sources } = JSON.parse(await readFile(new URL('../data/sources.json', import.meta.url), 'utf8'));
const seen = new Map(); // file -> { pages: Set, sources: Set }
let pageTotal = 0;
for (const source of sources) {
  const titles = await sampleFor(source);
  const byPage = await filesOf(titles);
  for (const [title, set] of byPage) {
    pageTotal++;
    for (const f of set) {
      const e = seen.get(f) ?? { pages: new Set(), sources: new Set() };
      e.pages.add(title);
      e.sources.add(source.id);
      seen.set(f, e);
    }
  }
  console.log(`${source.title}: ${titles.length} pages`);
}

const rows = [...seen].map(([file, e]) => ({ file, pages: e.pages.size, sources: e.sources.size, blocked: isBoilerplateFile(file) }));
rows.sort((a, b) => b.pages - a.pages || b.sources - a.sources);
await writeFile(OUT, JSON.stringify({ pages: pageTotal, calls, rows }, null, 1));

const show = (r) => `${String(r.pages).padStart(4)} pages ${String(r.sources).padStart(3)} sources  ${r.file}`;
console.log(`\n${pageTotal} pages, ${seen.size} distinct files, ${calls} API calls. Full table: ${OUT}`);
console.log(`\nNOT blocked, on >= ${MIN_PAGES} pages (candidates):`);
for (const r of rows.filter((r) => !r.blocked && r.pages >= MIN_PAGES).slice(0, 80)) console.log(show(r));
console.log('\nBlocked, most common (confirms the blocklist is catching real repeats):');
for (const r of rows.filter((r) => r.blocked).slice(0, 40)) console.log(show(r));
console.log('\nBlocked but on fewer than 2 pages here (may be fine, just rare):');
console.log(rows.filter((r) => r.blocked && r.pages < 2).length, 'files');
