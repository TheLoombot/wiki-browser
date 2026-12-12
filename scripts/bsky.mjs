// Reading a Bluesky account's posts for the Wikipedia pages they link to (the Depths of
// Wikipedia list). Used only by scripts/build-lists.mjs: the app itself never calls Bluesky
// (or anything other than Wikipedia's own sites).

export const API = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed';

// The account posts a screenshot and then replies to itself with the link, so replies are
// included (filter posts_with_replies).
export async function fetchAuthorFeed(actor, cursor = null, limit = 100) {
  const url = new URL(API);
  url.search = new URLSearchParams({ actor, limit: String(limit), filter: 'posts_with_replies', ...(cursor ? { cursor } : {}) });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Bluesky HTTP ${res.status}`);
  return res.json();
}

const WIKI_URL = /^https?:\/\/en(?:\.m)?\.wikipedia\.org\/wiki\/([^#?]+)/i;

// The English Wikipedia titles a post links to (link card, then link facets), with spaces.
export function wikiTitles(post) {
  const urls = [];
  if (post.embed?.external?.uri) urls.push(post.embed.external.uri);
  for (const facet of post.record?.facets ?? []) {
    for (const feature of facet.features ?? []) if (feature.uri) urls.push(feature.uri);
  }
  const titles = [];
  for (const url of urls) {
    const m = WIKI_URL.exec(url);
    if (!m) continue;
    let title = m[1];
    try {
      title = decodeURIComponent(title);
    } catch {
      // keep the raw text
    }
    title = title.replace(/_/g, ' ').trim();
    if (title && !titles.includes(title)) titles.push(title);
  }
  return titles;
}

// [{ title, date }] for a page of the author feed: the account's own posts only (not reposts).
export function linksInFeed(feed, actor) {
  const out = [];
  for (const item of feed.feed ?? []) {
    if (item.reason) continue;
    const post = item.post;
    if (post.author?.handle !== actor) continue;
    for (const title of wikiTitles(post)) out.push({ title, date: post.record?.createdAt ?? null });
  }
  return out;
}
