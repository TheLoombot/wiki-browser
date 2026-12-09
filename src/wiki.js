// Wikipedia calls used by the app (spec section 5.1, calls A–D).
import { CONFIG } from './config.js';
import { request, queryAll } from './api.js';

const EXTRACT_LIMIT = 20; // exlimit max (verified)
const PAGEIDS_LIMIT = 50; // pageids per call for anonymous users

// Smallest standard width at or above the card's device-pixel width, capped (spec section 4).
export function pickThumbWidth(cardCssWidth, devicePixelRatio) {
  const needed = cardCssWidth * devicePixelRatio;
  const width = CONFIG.imageWidths.find((w) => w >= needed) ?? CONFIG.imageWidths.at(-1);
  return Math.min(width, CONFIG.imageWidthCap);
}

let thumbWidth = CONFIG.imageWidths[0];

export function setThumbWidth(width) {
  thumbWidth = width;
}

const imageParams = () => ({
  piprop: 'thumbnail|name',
  pithumbsize: thumbWidth,
  pilicense: CONFIG.allowNonfreeImages ? 'any' : 'free',
  pilimit: 'max',
});

// Call A1: one page of category members in sort-key order.
// Returns { members: [{ pageid, title, sortkey }], cont } where cont is null at the end.
export async function listMembers(category, { dir = 'asc', cont = null, startHex = null, startPrefix = null, limit }) {
  const params = {
    action: 'query',
    list: 'categorymembers',
    cmtitle: category,
    cmnamespace: 0,
    cmtype: 'page',
    cmprop: 'ids|title|sortkey',
    cmlimit: limit,
    cmdir: dir,
  };
  if (cont) Object.assign(params, cont);
  else if (startHex) params.cmstarthexsortkey = startHex;
  else if (startPrefix) params.cmstartsortkeyprefix = startPrefix;

  const data = await request(params);
  const members = (data.query?.categorymembers ?? []).map((m) => ({
    pageid: m.pageid,
    title: m.title,
    sortkey: m.sortkey,
  }));
  return { members, cont: data.continue ?? null };
}

// Call A2 (+ C): card data for members, returned in the members' order.
// Members deleted since they were listed are skipped.
export async function cardDetails(members) {
  const byId = new Map();
  for (let i = 0; i < members.length; i += PAGEIDS_LIMIT) {
    const ids = members.slice(i, i + PAGEIDS_LIMIT).map((m) => m.pageid);
    const pages = await queryAll({ pageids: ids.join('|'), prop: 'pageimages|description', ...imageParams() });
    for (const page of pages) if (!page.missing) byId.set(page.pageid, toCard(page));
  }
  const cards = members
    .filter((m) => byId.has(m.pageid))
    .map((m) => ({ ...byId.get(m.pageid), sortkey: m.sortkey }));
  await addFallbackSummaries(cards);
  return cards;
}

// Call B: one page's card data plus its visible categories and sort keys.
// Returns null when the page doesn't exist.
export async function pageWithCategories(title) {
  const pages = await queryAll({
    titles: title,
    redirects: 1,
    prop: 'pageimages|description|categories',
    ...imageParams(),
    clshow: '!hidden',
    clprop: 'sortkey',
    cllimit: 'max',
  });
  const page = pages[0];
  if (!page || page.missing || page.invalid) return null;
  const card = toCard(page);
  await addFallbackSummaries([card]);
  const categories = (page.categories ?? []).map((c) => ({ title: c.title, sortkey: c.sortkey }));
  return { card, categories };
}

// Right panel: title search, results in relevance order (same shape as listMembers).
export async function searchTitles(query, { cont = null, limit }) {
  const params = {
    action: 'query',
    list: 'search',
    srsearch: query,
    srnamespace: 0,
    srlimit: limit,
    srprop: '',
    srinfo: '',
  };
  if (cont) Object.assign(params, cont);
  const data = await request(params);
  const members = (data.query?.search ?? []).map((r) => ({ pageid: r.pageid, title: r.title, sortkey: null }));
  return { members, cont: data.continue ?? null };
}

// Right panel: page counts for categories. Returns Map title -> count.
export async function categoryCounts(titles) {
  const counts = new Map();
  for (let i = 0; i < titles.length; i += PAGEIDS_LIMIT) {
    const pages = await queryAll({ titles: titles.slice(i, i + PAGEIDS_LIMIT).join('|'), prop: 'categoryinfo' });
    for (const page of pages) {
      if (page.categoryinfo) counts.set(page.title, page.categoryinfo.pages);
    }
  }
  return counts;
}

// Call D: article HTML for the modal.
export async function articleHtml(title) {
  const data = await request({
    action: 'parse',
    page: title,
    redirects: 1,
    prop: 'text|displaytitle',
    disableeditsection: 1,
    disabletoc: 1,
  });
  return { pageid: data.parse.pageid, title: data.parse.title, displaytitle: data.parse.displaytitle, html: data.parse.text };
}

// The start of a page's intro as plain text, for captions. Cached; '' when there is none.
const intros = new Map();

export async function introText(pageid) {
  if (intros.has(pageid)) return intros.get(pageid);
  // The whole intro; we cut it ourselves, at a sentence end (exchars cuts mid-sentence and
  // makes the API warn).
  const pages = await queryAll({ pageids: pageid, prop: 'extracts', exintro: 1, explaintext: 1 });
  const text = trimToSentences(pages[0]?.extract ?? '', INTRO_MAX_CHARS);
  intros.set(pageid, text);
  return text;
}

const INTRO_MAX_CHARS = 1500;
const ABBREVIATIONS = /(?:^|[\s.])(?:[A-Z]|Dr|Mr|Mrs|Ms|St|Jr|Sr|vs|No|Mt|Inc|Ltd|Co|Prof|Gen|Col|Lt|Sgt|Rev|Hon|c|ca)\.$/;

// The longest run of whole sentences within max characters (always at least the first one).
export function trimToSentences(text, max) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const ends = [];
  const re = /[.!?]["”')\]]*(?=\s+["“(\[]?[A-Z0-9]|$)/g;
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    const end = m.index + m[0].length;
    if (!ABBREVIATIONS.test(clean.slice(0, m.index + 1))) ends.push(end);
  }
  if (!ends.length) return clean.length <= max ? clean : '';
  const fits = ends.filter((e) => e <= max);
  return clean.slice(0, fits.length ? fits.at(-1) : ends[0]);
}

// Further photos from a page for the Ken Burns slideshow: up to three large photographs
// other than the card's own image (given as its URL). Cached; [] when there are none.
const extras = new Map();
const NOT_PHOTO = /flag|logo|icon|seal|coat[ _]of|map|signature|symbol|diagram|chart|commons/i;

export const fileName = (url) => {
  const parts = url.split('/');
  const name = url.includes('/thumb/') ? parts[parts.length - 2] : parts.at(-1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

export async function extraImages(pageid, mainSrc) {
  if (!extras.has(pageid)) {
    const pages = await queryAll({
      pageids: pageid,
      generator: 'images',
      gimlimit: 15,
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      iiurlwidth: thumbWidth,
    });
    const urls = pages
      .map((p) => ({ title: p.title ?? '', info: p.imageinfo?.[0] }))
      .filter(({ title, info }) => info && /^image\/(jpeg|webp|png)$/.test(info.mime))
      .filter(({ title, info }) => info.width >= 700 && info.height >= 450 && !NOT_PHOTO.test(title))
      .map(({ info }) => info.thumburl ?? info.url);
    extras.set(pageid, urls);
  }
  const main = mainSrc ? fileName(mainSrc) : null;
  return extras.get(pageid).filter((u) => fileName(u) !== main).slice(0, 3);
}

function toCard(page) {
  return {
    pageid: page.pageid,
    title: page.title,
    image: page.thumbnail
      ? { src: page.thumbnail.source, width: page.thumbnail.width, height: page.thumbnail.height }
      : null,
    description: page.description ?? null,
  };
}

// Call C: first sentence, only for cards with no image and no description.
async function addFallbackSummaries(cards) {
  const needing = cards.filter((c) => !c.image && !c.description);
  for (let i = 0; i < needing.length; i += EXTRACT_LIMIT) {
    const chunk = needing.slice(i, i + EXTRACT_LIMIT);
    const pages = await queryAll({
      pageids: chunk.map((c) => c.pageid).join('|'),
      prop: 'extracts',
      exintro: 1,
      exsentences: 1,
      explaintext: 1,
      exlimit: 'max',
    });
    const extracts = new Map(pages.map((p) => [p.pageid, p.extract?.trim() || null]));
    for (const card of chunk) card.description = extracts.get(card.pageid) ?? null;
  }
}
