#!/usr/bin/env node
// Builds the list of starter categories: the visible categories of Wikipedia's Vital Articles
// (levels 4 and 5), filtered to ones that make a good feed. Run by hand, then commit the output:
//
//   node scripts/build-starters.mjs                 full run, writes data/starter-categories.json
//   node scripts/build-starters.mjs --sample 300    dry run on the first 300 articles
//
// Options: --levels 4,5  --sample N  --min-count 2  --min-pages 30  --max-pages 3000  --out FILE
// Calls are sequential, as the app's are, and the run prints how many it made.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const LEVELS = (args.levels ?? '4,5').split(',');
const SAMPLE = args.sample ? Number(args.sample) : Infinity;
const MIN_COUNT = Number(args['min-count'] ?? 2); // appears in at least this many vital articles
const MIN_PAGES = Number(args['min-pages'] ?? 30);
const MAX_PAGES = Number(args['max-pages'] ?? 3000);
const OUT = args.out ?? 'data/starter-categories.json';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) build-starters';

// Categories that make poor starting points (checked against the name without "Category:").
const EXCLUDE = [
  /\b(births|deaths)\b/i,
  /^living people$/i,
  /^\d{1,4}s?( in |$| establishments| disestablishments)/i,
  /\b(centur(y|ies)|millennium|decades?)\b/i,
  /\bMPs\b|\b(suicides?|perpetrators|victims|murder|murders|murdered|assassinated|massacres?|rape|abuse|criminals?|convicts?|prisoners?|executed|serial killers?|burials?|war crimes|terror\w*)\b/i,
  /alumni|faculty|people from|people educated|players? of|expatriate|emigrants|immigrants|diaspora|descent$/i,
  /\b(stubs?|redirects?|disambiguation|lists? of|navigational|templates?|wikipedia|wikiproject|articles?|pages?)\b/i,
  /\b(by country|by nationality|by occupation|by year|by century|by location|by type)\b/i,
];

// Subpages of the vital article lists that are not lists of articles.
const SKIP_PAGES = /\/(Article alerts|Removed|Archive)\b/i;

let calls = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params, attempt = 0) {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, maxlag: 5, ...params })) {
    url.searchParams.set(k, v);
  }
  calls++;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT } });
  if (res.status === 429 || res.status === 503) {
    if (attempt >= 5) throw new Error(`HTTP ${res.status} after retries`);
    const wait = Number(res.headers.get('retry-after')) || 5 * 2 ** attempt;
    console.error(`  HTTP ${res.status}, waiting ${wait}s`);
    await sleep(wait * 1000);
    return api(params, attempt + 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const data = await res.json();
  if (data.error?.code === 'maxlag') {
    await sleep(5000);
    return api(params, attempt + 1);
  }
  if (data.error) throw new Error(`${data.error.code}: ${data.error.info}`);
  await sleep(250);
  return data;
}

// Runs a query to its end, following continuation, and calls onPage for each page object.
async function queryAll(params, onPage) {
  let cont = {};
  do {
    const data = await api({ action: 'query', ...params, ...cont });
    for (const page of data.query?.pages ?? []) onPage(page);
    cont = data.continue ?? null;
  } while (cont);
}

const chunks = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

// 1. The vital articles: every main-namespace link on the level pages.
async function vitalArticles() {
  const titles = new Set();
  for (const level of LEVELS) {
    const pages = [];
    let cont = {};
    do {
      const data = await api({ action: 'query', list: 'allpages', apnamespace: 4, apprefix: `Vital articles/Level ${level}`, aplimit: 'max', apfilterredir: 'nonredirects', ...cont });
      pages.push(...data.query.allpages.map((p) => p.title).filter((t) => !SKIP_PAGES.test(t)));
      cont = data.continue ?? null;
    } while (cont);
    console.log(`Level ${level}: ${pages.length} list pages`);
    for (const group of chunks(pages, 50)) {
      await queryAll({ titles: group.join('|'), prop: 'links', plnamespace: 0, pllimit: 'max' }, (page) => {
        for (const link of page.links ?? []) titles.add(link.title);
      });
    }
  }
  // A sample is drawn at random so a dry run covers every topic, not just the first lists.
  const all = [...titles];
  if (all.length <= SAMPLE) return all;
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, SAMPLE);
}

// 2. Visible categories of each article, counted.
async function categoryCounts(titles) {
  const counts = new Map();
  let done = 0;
  for (const group of chunks(titles, 50)) {
    const seen = new Map(); // title -> Set of categories (continuation can repeat a page)
    await queryAll({ titles: group.join('|'), redirects: 1, prop: 'categories', clshow: '!hidden', cllimit: 'max' }, (page) => {
      if (!seen.has(page.title)) seen.set(page.title, new Set());
      for (const c of page.categories ?? []) seen.get(page.title).add(c.title);
    });
    for (const cats of seen.values()) for (const c of cats) counts.set(c, (counts.get(c) ?? 0) + 1);
    done += group.length;
    if (done % 500 < 50) console.log(`  categories for ${done}/${titles.length} articles`);
  }
  return counts;
}

// 3. Size of each surviving category.
async function pageCounts(titles) {
  const sizes = new Map();
  for (const group of chunks(titles, 50)) {
    await queryAll({ titles: group.join('|'), prop: 'categoryinfo' }, (page) => {
      if (page.categoryinfo) sizes.set(page.title, page.categoryinfo.pages);
    });
  }
  return sizes;
}

const articles = await vitalArticles();
console.log(`${articles.length} vital articles`);
const counts = await categoryCounts(articles);
console.log(`${counts.size} distinct visible categories`);

const named = [...counts].filter(([title]) => !EXCLUDE.some((re) => re.test(title.replace(/^Category:/, ''))));
console.log(`${named.length} after name filters`);
const frequent = named.filter(([, n]) => n >= MIN_COUNT);
console.log(`${frequent.length} in at least ${MIN_COUNT} articles`);

const sizes = await pageCounts(frequent.map(([title]) => title));
const result = frequent
  .map(([title, count]) => ({ title, count, pages: sizes.get(title) ?? 0 }))
  .filter((c) => c.pages >= MIN_PAGES && c.pages <= MAX_PAGES)
  .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
console.log(`${result.length} with ${MIN_PAGES}–${MAX_PAGES} pages`);

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(result, null, 1)}\n`);
console.log(`Wrote ${OUT} (${result.length} categories) using ${calls} API calls.`);
console.log('Sample:', result.slice(0, 8).map((c) => c.title.replace(/^Category:/, '')).join('; '));
