#!/usr/bin/env node
// Shows exactly what the app gets when it asks for the images of one page, and what it does with
// each file. The request is the one extraImages() in src/wiki.js makes: the page's files as a
// generator (up to 50), each with imageinfo and videoinfo. Prints the request, every file's raw
// record as the API sent it, and the verdict: kept as a slide, or dropped and why.
//
//   node scripts/page-files.mjs "Beats of Rage" [thumbWidth=500]
import { isBoilerplateFile } from '../src/wiki.js';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) page-files';
const title = process.argv[2];
const width = process.argv[3] || '500';
if (!title) {
  console.error('usage: node scripts/page-files.mjs "Page title" [thumbWidth]');
  process.exit(1);
}
// The same limits as src/wiki.js.
const MIN_WIDTH = 48;
const MIN_HEIGHT = 48;
const MIN_MOTION_WIDTH = 240;

const params = {
  format: 'json',
  formatversion: '2',
  action: 'query',
  titles: title,
  redirects: '1',
  generator: 'images',
  gimlimit: '50',
  prop: 'imageinfo|videoinfo',
  iiprop: 'url|size|mime|mediatype',
  iiurlwidth: width,
  viprop: 'derivatives',
};
const url = new URL(API);
url.search = new URLSearchParams(params);
console.log('REQUEST');
console.log(`  GET ${url}\n`);

const pages = [];
let cont = {};
let calls = 0;
do {
  const u = new URL(API);
  u.search = new URLSearchParams({ ...params, ...cont });
  const res = await fetch(u, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  calls++;
  pages.push(...(data.query?.pages ?? []));
  cont = data.continue ?? null;
} while (cont && calls < 10);

console.log(`RESPONSE: ${pages.length} files in ${calls} call(s)\n`);

const verdict = (p) => {
  const info = p.imageinfo?.[0];
  if (!info) return 'DROPPED: no imageinfo (missing or not a file)';
  const name = p.title.replace(/^File:/, '');
  if (isBoilerplateFile(name, title)) return 'DROPPED: icon blocklist (isBoilerplateFile)';
  if (info.mediatype === 'VIDEO') {
    if (info.width < MIN_MOTION_WIDTH) return `DROPPED: video narrower than ${MIN_MOTION_WIDTH}px`;
    return 'KEPT: video clip';
  }
  if (info.mime === 'image/gif') {
    if (info.width < MIN_MOTION_WIDTH) return `DROPPED: GIF narrower than ${MIN_MOTION_WIDTH}px`;
    return 'KEPT: animated GIF slide';
  }
  if (!info.mime?.startsWith('image/')) return `DROPPED: not an image (${info.mime})`;
  if (info.width < MIN_WIDTH || info.height < MIN_HEIGHT) return `DROPPED: smaller than ${MIN_WIDTH}x${MIN_HEIGHT}px`;
  return 'KEPT: still image slide';
};

for (const p of pages.sort((a, b) => a.title.localeCompare(b.title))) {
  console.log(`${p.title}`);
  console.log(`  ${verdict(p)}`);
  console.log(`  ${JSON.stringify(p)}\n`);
}
const kept = pages.filter((p) => verdict(p).startsWith('KEPT')).length;
console.log(`${kept} kept, ${pages.length - kept} dropped.`);
