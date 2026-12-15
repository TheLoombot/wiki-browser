#!/usr/bin/env node
// One-off crawl for the photo blocklist: the picture each Wikipedia stub template puts in its
// "This article is a stub" box. Those boxes are hidden in our article view (.metadata), but their
// icons are among the page's files, so they turn up as slideshow slides and borrowed photos
// (the painting stub shows Fragonard's "The Bolt"; the shoot-'em-up stub shows Kasteroids).
//
// 1. Every template that transcludes Template:Asbox (the stub-box wrapper): list=embeddedin.
// 2. The files each of those template pages lists (prop=images), 50 templates per call.
// 3. Size, type and mime of each distinct file (prop=imageinfo).
//
//   node scripts/stub-icon-census.mjs [out=stub-icons.json]
//
// Prints a summary and writes the full table. A file is "auto" (safe to blocklist: a drawing, or
// the icon of two or more stub templates) or "review" (a single template's photo or painting,
// which may be a real picture on the page where it belongs). Nothing is added to the blocklist
// here: read the output, then generate src/stub-icons.js from the files you accept.
import { writeFile } from 'node:fs/promises';
import { isBoilerplateFile } from '../src/wiki.js';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) stub-icon-census';
const OUT = process.argv[2] || 'stub-icons.json';
const PAUSE_MS = 150;
const BATCH = 50;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let calls = 0;
async function api(params, attempt = 0) {
  const url = new URL(API);
  url.search = new URLSearchParams({ format: 'json', formatversion: '2', action: 'query', ...params });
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

// 1. The stub templates.
const templates = [];
let cont = {};
do {
  const data = await api({ list: 'embeddedin', eititle: 'Template:Asbox', einamespace: 10, eilimit: 500, ...cont });
  templates.push(...data.query.embeddedin.map((t) => t.title));
  cont = data.continue ?? null;
} while (cont);
// Sandboxes, test cases and the wrapper's own pieces are not stubs a page can carry.
const stubs = templates.filter((t) => !/\/(sandbox|testcases|doc|documentation)\b|^Template:Asbox\b/i.test(t));
console.log(`${templates.length} templates transclude Asbox; ${stubs.length} after dropping sandboxes and docs (${calls} calls)`);

// 2. Their files.
const usedBy = new Map(); // file title -> Set of templates
for (let i = 0; i < stubs.length; i += BATCH) {
  const batch = stubs.slice(i, i + BATCH);
  let c = {};
  do {
    const data = await api({ titles: batch.join('|'), prop: 'images', imlimit: 'max', ...c });
    for (const p of data.query.pages) {
      for (const f of p.images ?? []) {
        if (!usedBy.has(f.title)) usedBy.set(f.title, new Set());
        usedBy.get(f.title).add(p.title);
      }
    }
    c = data.continue ?? null;
  } while (c);
  if ((i / BATCH) % 20 === 0) console.log(`  templates ${i + batch.length}/${stubs.length}, ${usedBy.size} distinct files`);
}

// 3. What each file is.
const files = [...usedBy.keys()];
const info = new Map();
for (let i = 0; i < files.length; i += BATCH) {
  const data = await api({ titles: files.slice(i, i + BATCH).join('|'), prop: 'imageinfo', iiprop: 'size|mime|mediatype' });
  for (const p of data.query.pages) info.set(p.title, p.imageinfo?.[0] ?? null);
}

const rows = files
  .map((title) => {
    const i = info.get(title);
    const name = title.replace(/^File:/, '');
    const templatesUsing = usedBy.get(title).size;
    const drawing = i?.mediatype === 'DRAWING';
    return {
      file: name,
      templates: templatesUsing,
      example: [...usedBy.get(title)][0].replace(/^Template:/, ''),
      mime: i?.mime ?? null,
      mediatype: i?.mediatype ?? null,
      width: i?.width ?? null,
      height: i?.height ?? null,
      size: i?.size ?? null,
      blocked: isBoilerplateFile(name),
      group: drawing || templatesUsing >= 2 ? 'auto' : 'review',
    };
  })
  .sort((a, b) => b.templates - a.templates || a.file.localeCompare(b.file));
await writeFile(OUT, JSON.stringify({ stubTemplates: stubs.length, calls, rows }, null, 1));

const fresh = rows.filter((r) => !r.blocked);
const auto = fresh.filter((r) => r.group === 'auto');
const review = fresh.filter((r) => r.group === 'review');
console.log(`\n${stubs.length} stub templates, ${rows.length} distinct files, ${calls} API calls. Full table: ${OUT}`);
console.log(`${rows.length - fresh.length} already blocked; ${auto.length} auto (drawings or 2+ templates); ${review.length} to review.`);
const show = (r) =>
  `${String(r.templates).padStart(5)} tpl  ${String(r.width ?? '?').padStart(5)}x${String(r.height ?? '?').padEnd(5)} ${(r.mediatype ?? '?').padEnd(7)} ${r.file}   (e.g. ${r.example})`;
console.log('\nAUTO, most used (top 40):');
for (const r of auto.slice(0, 40)) console.log(show(r));
console.log('\nREVIEW (single-template raster files, largest first):');
for (const r of review.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0)).slice(0, 60)) console.log(show(r));
