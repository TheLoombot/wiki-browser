#!/usr/bin/env node
// Builds the editorial lists the dice can land on (data/lists/<id>.json). Run by hand, then
// commit the output. Calls are sequential, as the app's are, with a short pause between them.
//
//   node scripts/build-lists.mjs                  both lists
//   node scripts/build-lists.mjs depths unusual   just those
//
//   depths   every English Wikipedia page linked from the Depths of Wikipedia Bluesky account
//            (the whole history, replies included: it posts a screenshot, then the link in a reply)
//   unusual  the entries on Wikipedia:Unusual articles (the bold links in its subpages)
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fetchAuthorFeed, linksInFeed } from './bsky.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser) build-lists';
const ACTOR = 'depthsofwikipedia.bsky.social';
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

// Title -> { pageid, title } for the main-namespace pages that exist (redirects followed).
export async function resolveTitles(titles) {
  const unique = [...new Set(titles)];
  const out = new Map();
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const data = await api({ action: 'query', titles: batch.join('|'), redirects: 1, prop: 'info' });
    const hop = new Map();
    for (const n of data.query?.normalized ?? []) hop.set(n.from, n.to);
    for (const r of data.query?.redirects ?? []) hop.set(r.from, r.to);
    const pages = new Map((data.query?.pages ?? []).filter((p) => !p.missing && !p.invalid && p.ns === 0).map((p) => [p.title, p]));
    for (const title of batch) {
      let t = title;
      for (let hops = 0; hop.has(t) && hops < 4; hops++) t = hop.get(t);
      const page = pages.get(t);
      if (page) out.set(title, { pageid: page.pageid, title: page.title });
    }
    if ((i / 50) % 10 === 9) console.log(`  resolved ${Math.min(i + 50, unique.length)} of ${unique.length}`);
  }
  return out;
}

async function buildDepths() {
  console.log('Depths of Wikipedia: reading the Bluesky feed…');
  const links = [];
  let cursor = null;
  let posts = 0;
  for (let page = 0; page < 200; page++) {
    const feed = await fetchAuthorFeed(ACTOR, cursor);
    posts += (feed.feed ?? []).filter((i) => !i.reason).length;
    links.push(...linksInFeed(feed, ACTOR));
    cursor = feed.cursor;
    if (!cursor) break;
    await sleep(PAUSE_MS);
  }
  console.log(`  ${posts} posts and replies, ${links.length} English Wikipedia links`);
  const resolved = await resolveTitles(links.map((l) => l.title));
  const byId = new Map();
  for (const link of links) {
    const page = resolved.get(link.title);
    if (!page || byId.has(page.pageid)) continue; // the feed is newest first: keep the newest date
    byId.set(page.pageid, [page.pageid, page.title, link.date]);
  }
  const items = [...byId.values()];
  const dropped = links.length - items.length;
  console.log(`  ${items.length} pages (${dropped} links were repeats, redirects to repeats, or not articles)`);
  return { id: 'depths', title: 'Depths of Wikipedia', source: { type: 'bluesky', actor: ACTOR }, items };
}

// The entries on Wikipedia:Unusual articles are the bold links in its subpages' tables. (Every
// link on the page would also pick up the ordinary pages mentioned in the descriptions.)
export function unusualEntries(wikitext) {
  const bold = /'''\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]'''/g;
  return [...wikitext.matchAll(bold)].map((m) => m[1].trim());
}

const UNUSUAL_SKIP = /\/(Categories|Removed|Questions)$/;

async function buildUnusual() {
  console.log('Unusual articles: reading the subpages of Wikipedia:Unusual articles…');
  const listing = await api({ action: 'query', list: 'allpages', apnamespace: 4, apprefix: 'Unusual articles/', aplimit: 'max' });
  const subpages = listing.query.allpages.map((p) => p.title).filter((t) => !UNUSUAL_SKIP.test(t));
  const titles = [];
  for (let i = 0; i < subpages.length; i += 20) {
    const data = await api({ action: 'query', titles: subpages.slice(i, i + 20).join('|'), prop: 'revisions', rvprop: 'content', rvslots: 'main' });
    for (const page of data.query?.pages ?? []) {
      const found = unusualEntries(page.revisions?.[0]?.slots?.main?.content ?? '');
      console.log(`  ${page.title.replace('Wikipedia:Unusual articles/', '')}: ${found.length}`);
      titles.push(...found);
    }
  }
  const resolved = await resolveTitles(titles);
  const items = [...new Map([...resolved.values()].map((p) => [p.pageid, [p.pageid, p.title, null]])).values()];
  const some = items.filter((_, i) => i % Math.ceil(items.length / 8) === 0).map((i) => i[1]);
  console.log(`  ${titles.length} entries, ${items.length} distinct pages. A few: ${some.join(' | ')}`);
  return { id: 'unusual', title: 'Unusual articles', source: null, items };
}

async function write(list) {
  await mkdir('data/lists', { recursive: true });
  const body = [
    '{',
    ` "id": ${JSON.stringify(list.id)},`,
    ` "title": ${JSON.stringify(list.title)},`,
    ` "source": ${JSON.stringify(list.source)},`,
    ` "generated": ${JSON.stringify(new Date().toISOString())},`,
    ' "items": [',
    list.items.map((i) => `  ${JSON.stringify(i)}`).join(',\n'),
    ' ]',
    '}',
    '',
  ].join('\n');
  await writeFile(`data/lists/${list.id}.json`, body);
  console.log(`  wrote data/lists/${list.id}.json (${(body.length / 1024).toFixed(0)} KB)`);
}

async function main() {
  const args = process.argv.slice(2);
  const wanted = args.filter((a) => !a.startsWith('--'));
  const builders = { depths: buildDepths, unusual: buildUnusual };
  for (const id of wanted.length ? wanted : Object.keys(builders)) {
    if (!builders[id]) throw new Error(`Unknown list "${id}" (depths, unusual)`);
    await write(await builders[id]());
  }
  console.log(`Done: ${calls} Wikipedia calls.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
