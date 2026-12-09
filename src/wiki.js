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
  // The whole intro, cut ourselves at a sentence end (exchars cuts mid-sentence).
  const pages = await queryAll({ pageids: pageid, prop: 'extracts', exintro: 1, explaintext: 1 });
  const text = firstSentences(pages[0]?.extract ?? '', INTRO_SENTENCES);
  intros.set(pageid, text);
  return text;
}

const INTRO_SENTENCES = 4;
const ABBREVIATIONS = /(?:^|[\s.])(?:[A-Z]|Dr|Mr|Mrs|Ms|St|Jr|Sr|vs|No|Mt|Inc|Ltd|Co|Prof|Gen|Col|Lt|Sgt|Rev|Hon|c|ca)\.$/;

// The first `count` whole sentences of the text (fewer if it has fewer).
export function firstSentences(text, count) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const ends = [];
  const re = /[.!?]["”')\]]*(?=\s+["“(\[]?[A-Z0-9]|$)/g;
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    const end = m.index + m[0].length;
    if (!ABBREVIATIONS.test(clean.slice(0, m.index + 1))) ends.push(end);
  }
  if (!ends.length) return clean;
  return clean.slice(0, ends[Math.min(count, ends.length) - 1]);
}

// Further photos from a page for the Ken Burns slideshow: the largest images on the page
// (by pixel count, any format, any name) other than the card's own lead image, which always
// comes first. Cached; [] when there are none.
const MIN_WIDTH = 500; // our smallest standard thumbnail width
const MIN_HEIGHT = 400;
const MAX_EXTRAS = 4; // plus the lead image: up to 5 photos in all
// Files never used for the slideshow (by file name).
const EXCLUDED_FILES = new Set(['Commons-logo.svg']);
const extras = new Map();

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
      gimlimit: 50,
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      iiurlwidth: thumbWidth,
    });
    const urls = pages
      .map((p) => p.imageinfo?.[0])
      .filter((info) => info?.mime?.startsWith('image/') && info.width >= MIN_WIDTH && info.height >= MIN_HEIGHT)
      .sort((a, b) => b.width * b.height - a.width * a.height)
      .map((info) => info.thumburl ?? info.url)
      .filter((url) => !EXCLUDED_FILES.has(fileName(url)));
    extras.set(pageid, urls);
  }
  const main = mainSrc ? fileName(mainSrc) : null;
  return extras.get(pageid).filter((u) => fileName(u) !== main).slice(0, MAX_EXTRAS);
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
