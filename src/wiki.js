// Wikipedia calls used by the app (spec section 5.1, calls A–D).
import { CONFIG } from './config.js';
import { request, queryAll } from './api.js';
import { STUB_ICONS, STUB_PICTURES } from './stub-icons.js';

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

// A random sample of a category's pages (CirrusSearch's random sort), without walking the category.
// Every call is a fresh, independent sample: this order cannot be paged through (sroffset gives
// overlapping sets), so a caller takes one big sample and works through that.
// Returns { members, total }; when total <= members.length the sample is the whole category.
// Pages added to the category in the last hours may not be indexed yet.
export async function randomMembers(category, { limit }) {
  const name = category.replace(/^Category:/, '').replace(/["\\]/g, '\\$&');
  const data = await request({
    action: 'query',
    list: 'search',
    srsearch: `incategory:"${name}"`,
    srnamespace: 0,
    srlimit: limit,
    srsort: 'random',
    srprop: '',
  });
  const members = (data.query?.search ?? []).map((r) => ({ pageid: r.pageid, title: r.title, sortkey: null }));
  return { members, total: data.query?.searchinfo?.totalhits ?? members.length };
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
  await givePhotos(cards);
  await addFallbackSummaries(cards);
  return cards;
}

// Call B: one page's card data plus its visible categories and sort keys.
// Returns null when the page doesn't exist.
const categoryCache = new Map(); // title -> promise, so the badge and the menu share one call
const categoryResults = new Map(); // title -> result, once known (for instant, synchronous reads)

export const knownCategories = (title) => categoryResults.get(title);

export function pageWithCategories(title) {
  if (!categoryCache.has(title)) {
    const request = fetchPageWithCategories(title);
    request.then((found) => categoryResults.set(title, found), () => {});
    categoryCache.set(title, request);
    request.catch(() => categoryCache.delete(title)); // retry after a failure
  }
  return categoryCache.get(title);
}

async function fetchPageWithCategories(title) {
  const pages = await queryAll({
    titles: title,
    redirects: 1,
    prop: 'pageimages|description|categories|coordinates|pageprops',
    ...imageParams(),
    // The page's main coordinates (if any) and its Wikidata item, for the info sheet.
    colimit: 1,
    coprimary: 'primary',
    coprop: 'type|dim|globe',
    ppprop: 'wikibase_item',
    clshow: '!hidden',
    clprop: 'sortkey',
    cllimit: 'max',
  });
  const page = pages[0];
  if (!page || page.missing || page.invalid) return null;
  const card = toCard(page);
  await addFallbackSummaries([card]);
  const categories = (page.categories ?? []).map((c) => ({ title: c.title, sortkey: c.sortkey }));
  const c = page.coordinates?.[0];
  const coords = c ? { lat: c.lat, lon: c.lon, globe: c.globe ?? 'earth', dim: c.dim ?? null } : null;
  return { card, categories, coords, item: page.pageprops?.wikibase_item ?? null };
}

// The info sheet's place section: the region and country (from the page's Wikidata item) and
// the Wikipedia pages around it. Earth only; { region, country, near } with near sorted by
// distance and without the page itself. Cached. Three calls at most, all made only when the
// sheet is opened: nearby pages, the item's parent region and country, and their names.
const placeCache = new Map();
const labelCache = new Map(); // Wikidata id -> English name

export function placeDetails(found) {
  const { card, coords, item } = found ?? {};
  if (!coords || coords.globe !== 'earth') return Promise.resolve({ region: null, country: null, near: [] });
  if (!placeCache.has(card.pageid)) placeCache.set(card.pageid, loadPlace(card, coords, item));
  return placeCache.get(card.pageid);
}

async function loadPlace(card, coords, item) {
  const [near, area] = await Promise.all([nearbyPages(card, coords), regionOf(item)]);
  return { ...area, near };
}

const ABOUT_A_PLACE = /^(timeline|history|list|geography|demographics|economy|culture|transport|transportation|climate|politics|government|education|tourism|outline|index)\b/i;

async function nearbyPages(card, coords) {
  const data = await request({
    action: 'query',
    list: 'geosearch',
    gscoord: `${coords.lat}|${coords.lon}`,
    gsradius: 10000, // the API's maximum
    gslimit: 50,
    gsnamespace: 0,
    gsprop: 'type',
  });
  return (data.query?.geosearch ?? [])
    // Articles about a place's history, economy and so on carry the place's own coordinates: skip them.
    .filter((p) => p.pageid !== card.pageid && !ABOUT_A_PLACE.test(p.title))
    .map((p) => ({ pageid: p.pageid, title: p.title, lat: p.lat, lon: p.lon, dist: p.dist, type: p.type ?? null }));
}

// The item's parent region ("located in": P131) and country (P17), as English names.
async function regionOf(item) {
  if (!item) return { region: null, country: null };
  const opts = { apiUrl: CONFIG.wikidataUrl };
  const entity = (await request({ action: 'wbgetentities', ids: item, props: 'claims' }, opts)).entities?.[item];
  const claim = (property) => entity?.claims?.[property]?.[0]?.mainsnak?.datavalue?.value?.id ?? null;
  const regionId = claim('P131');
  const countryId = claim('P17');
  const wanted = [regionId, countryId].filter((id) => id && id !== item && !labelCache.has(id));
  if (wanted.length) {
    const labels = (await request({ action: 'wbgetentities', ids: [...new Set(wanted)].join('|'), props: 'labels', languages: 'en' }, opts)).entities ?? {};
    for (const [id, e] of Object.entries(labels)) if (e.labels?.en) labelCache.set(id, e.labels.en.value);
  }
  return { region: labelCache.get(regionId) ?? null, country: labelCache.get(countryId) ?? null };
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

// The subcategories of a category that hold pages of their own, alphabetical: the ones the
// category bar offers. Hidden (maintenance) categories and empty ones are left out. Cached;
// [] when there are none. Each is { title, pages, subcats }.
const subcategoryCache = new Map();

export function subcategories(category) {
  if (!subcategoryCache.has(category)) {
    const run = (async () => {
      const titles = [];
      let cont = {};
      for (let call = 0; call < 4; call++) {
        const data = await request({ action: 'query', list: 'categorymembers', cmtitle: category, cmtype: 'subcat', cmlimit: 500, ...cont });
        titles.push(...(data.query?.categorymembers ?? []).map((m) => m.title));
        if (!data.continue) break;
        cont = data.continue;
      }
      const out = [];
      for (let i = 0; i < titles.length; i += PAGEIDS_LIMIT) {
        const pages = await queryAll({ titles: titles.slice(i, i + PAGEIDS_LIMIT).join('|'), prop: 'categoryinfo' });
        for (const p of pages) {
          const info = p.categoryinfo;
          if (info && !info.hidden && info.pages > 0) out.push({ title: p.title, pages: info.pages, subcats: info.subcats });
        }
      }
      // Alphabetical by name. (The category's own order uses editors' sort keys, which put some first
      // and file "Nintendo 3DS" under D, so it does not read as alphabetical.)
      const name = (c) => c.title.replace(/^Category:/, '');
      return out.sort((a, b) => name(a).localeCompare(name(b), 'en', { sensitivity: 'base', numeric: true }));
    })();
    run.catch(() => subcategoryCache.delete(category)); // a failed lookup can be tried again
    subcategoryCache.set(category, run);
  }
  return subcategoryCache.get(category);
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

// Further slides for the card's slideshow, from the files on the page. Motion is preferred:
// videos first (a browser-playable transcode), then GIFs (largest first), then the other
// images by pixel count (any format, any name). The card's own lead image is not included (it always
// comes first). Cached; [] when there are none. Each slide is
// { kind: 'image' | 'video', src, poster, width, height }.
const MIN_WIDTH = 48; // images smaller than this are skipped; anything bigger is used, small ones are shown small (slideshow.js)
const MIN_HEIGHT = 48;
const MIN_MOTION_WIDTH = 240; // clips and GIFs may be smaller than photos
const MAX_GIF_BYTES = 8e6; // larger GIFs use the (possibly still) thumbnail instead of the file
const MAX_EXTRAS = 6; // plus the lead image: up to 7 slides in all
const MAX_VIDEO_WIDTH = 720; // transcodes wider than this are skipped (they are big)
// Files never used for the slideshow or as a borrowed lead image: the small icons that
// Wikipedia's banner and navigation templates put on pages (a page "needs citations", is
// protected, has sister projects ...). They are on the page, but they are not about it.
// Matched on the file name (underscores and spaces alike, any case).
const BOILERPLATE_FILES = [
  /^question[ -]book/, // "needs more citations" / "unreferenced" banners
  /^ambox/, // every other message-box icon
  /^(edit-clear|information[ -]icon|disambig|text[ -]document[ -]with[ -]red[ -]question[ -]mark|merge-split|wiki[ -]letter[ -]w|searchtool|magnify-clip)/,
  /^(padlock[-.]|semi-protection|full-protection|move-protection|pending-protection|lock-)/, // protection locks
  /protection-shackle/,
  /^(portal-|folder[ -]hexagonal|nuvola|crystal[ -]clear|oojs[ -]ui[ -]icon|gnome-|oxygen[0-9]*-)/, // icon sets used by templates
  /^symbol[ -](support|oppose|keep|delete|neutral|question|comment|merge|redirect|plus|minus|information|list|star|class|a[ -]class|b[ -]class|c[ -]class|start|stub|ok|check|x)/,
  /^foodlogo/, // the Portal:Food banner icon
  /^(unbalanced[ -]scales|scales?[ -]of[ -]justice|justice[ -]scales?|balance[ -]scales?|legal[ -]scales?)/, // the legal/dispute scales icon
  /^symbol[ -][a-z -]*class/, // the page-class coins: category, template, redirect ...
  /^(yes[ -]check|x[ -]mark|green[ -]check|red[ -]x)/,
  /^(cscr-|featured[ -]article|good[ -]article|increase2|decrease2|steady2|red[ -]pog|blue[ -]pog)/,
  /^(commons|wikibooks|wikinews|wikiquote|wikisource|wikispecies|wikiversity|wikivoyage|wikidata|wikimedia|wiktionary|wikipedia|meta-wiki|mediawiki)[- ]logo/, // sister-project logos (not a page's own logo, e.g. "Wikimedia Foundation logo")
  /^(speaker|loudspeaker|sound)[ -]?icon/,
  // From scripts/icon-census.mjs (780 pages sampled from the default sources): files that turn up on
  // many unrelated pages through templates.
  /^(wpv[ga]|wp[ -]?[a-z]+) icon|^wpva-/, // WikiProject banner icons
  /^p [a-z-]+\.svg$/, // Portal icons (P vip, P christianity ...)
  /^(a coloured voting box|pd-icon|psi2|gclef|translation to english arrow|open access logo|codex icon|video-x-generic|global thinking|emblem-money|social sciences|people icon|blank television set|smirc-|noun-smartphone|status iucn|dodgerblue flag waving|soccerball shade|balance, by david)/,
  /^kit (body|left arm|right arm|shorts|socks)/, // football-kit parts
  /\((orthographic projection|globe)\)\.svg$/, // location-map continents
  /^(cupsoupchicken|optical illustion-ambiguous patterns)/, // images repeated down a whole category's navbox
  /^ec1835/, // a Robotron PC photo that a video-game template pulled into "Streets of Rage"
  // From the second census (869 pages, 29 sources): clip-art that navboxes and templates repeat.
  /^(rubik's cube v3|arrowup|disc plain black|solid black|square root of x|goblet glass \(banquet\)|gameboy icon|applications-development|handcuffs|vampire smiley|star of david|skull & crossbones)\.\w+$/,
  /^(draig|dragon-149393|phoenix badge of elizabeth i|azure, a bend or)\.svg$/, // heraldry and mythology drawings from navboxes
  // Template-driven: one picture pushed onto many unrelated pages by a sidebar, stub or infobox
  // template (usage checked with list=imageusage).
  /^kasteroids\.svg$/, // the shoot-'em-up stub icon
  /^pacific ocean laea location map\.svg$/, // island infobox map
  /^(waves in pacifica 1|046cupolaspietro|blue ipod nano)\.jpg$/, // ocean, Christianity and 2000s sidebars
  /^cyclone catarina from the iss/, // weather sidebar
];

// National and regional flags are decoration in infoboxes and lists ("Flag of Japan.svg" on 12
// pages of the census), but the point of an article about a flag. So they are only boilerplate
// on a page whose title does not mention a flag.
const FLAG_FILE = /^flag of /;
const FLAG_TITLE = /\bflags?\b/i;

export const isBoilerplateFile = (name, pageTitle = '') => {
  const clean = name.replace(/_/g, ' ').toLowerCase();
  if (FLAG_FILE.test(clean) && !FLAG_TITLE.test(pageTitle)) return true;
  return STUB_ICONS.has(clean) || BOILERPLATE_FILES.some((re) => re.test(clean));
};
// The painting each painting-stub box shows. A real picture (often the lead of its own article), so
// only slideshows and borrowed photos skip it, never a card's own lead image.
const isStubPicture = (name) => STUB_PICTURES.has(name.replace(/_/g, ' ').toLowerCase());
// Titles of the pages we have seen, for the check above (the file lists don't carry them).
const pageTitles = new Map();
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

// The best transcode this browser can play: the widest up to MAX_VIDEO_WIDTH, preferring
// H.264 mp4 (plays everywhere, including Safari) over WebM.
function pickVideoSource(info) {
  const video = typeof document === 'undefined' ? null : document.createElement('video');
  const playable = (type) => !video || video.canPlayType(type) !== '';
  const options = (info.derivatives ?? [])
    .filter((d) => d.src && d.type && playable(d.type) && (!d.width || d.width <= MAX_VIDEO_WIDTH))
    .sort((a, b) => Number(/mp4/.test(b.type)) - Number(/mp4/.test(a.type)) || (b.width ?? 0) - (a.width ?? 0));
  if (options.length) return options[0].src;
  return playable(info.mime) ? info.url : null;
}

// Turn a page's file records into its ordered slides: videos, then GIFs, then still images.
function buildSlides(files, pageTitle = '') {
  const area = (f) => f.width * f.height;
  const bigFirst = (a, b) => area(b) - area(a);
  const toSlide = (f, kind, src) => ({ kind, src, poster: f.thumburl ?? null, width: f.width, height: f.height });
  const videos = files
    .filter((f) => f.mediatype === 'VIDEO' && f.width >= MIN_MOTION_WIDTH)
    .sort(bigFirst)
    .map((f) => toSlide(f, 'video', pickVideoSource(f)))
    .filter((v) => v.src && v.poster);
  const isGif = (f) => f.mime === 'image/gif';
  const gifs = files
    .filter((f) => isGif(f) && f.width >= MIN_MOTION_WIDTH)
    .sort(bigFirst)
    // The file itself animates; a thumbnail of a big GIF may be a still frame.
    .map((f) => toSlide(f, 'image', f.size <= MAX_GIF_BYTES ? f.url : (f.thumburl ?? f.url)));
  const images = files
    .filter((f) => !isGif(f) && f.mime?.startsWith('image/') && f.width >= MIN_WIDTH && f.height >= MIN_HEIGHT)
    .sort(bigFirst)
    .map((f) => toSlide(f, 'image', f.thumburl ?? f.url));
  return [...videos, ...gifs, ...images].filter((slide) => {
    const name = fileName(slide.src);
    return !isBoilerplateFile(name, pageTitle) && !isStubPicture(name);
  });
}

const fileRecord = (p) =>
  p.imageinfo?.[0] ? { ...p.imageinfo[0], derivatives: p.videoinfo?.[0]?.derivatives } : null;

// Video transcodes ("derivatives") are only offered by videoinfo, not imageinfo.
const fileParams = () => ({
  prop: 'imageinfo|videoinfo',
  iiprop: 'url|size|mime|mediatype',
  iiurlwidth: thumbWidth,
  viprop: 'derivatives',
});

// Several pages at once (used for cards with no lead image, so they can borrow a photo from
// the page before they are shown): the file names of all the pages in one call, then the
// details of the distinct files, 50 per call. Fills the same cache extraImages reads.
const pendingExtras = new Map(); // pageid -> promise, while a prefetch covering it runs

export function prefetchExtras(pageids) {
  const todo = pageids.filter((id) => !extras.has(id) && !pendingExtras.has(id));
  const runs = [];
  for (let i = 0; i < todo.length; i += PAGEIDS_LIMIT) {
    const group = todo.slice(i, i + PAGEIDS_LIMIT);
    const run = loadExtras(group).finally(() => group.forEach((id) => pendingExtras.delete(id)));
    run.catch(() => {});
    group.forEach((id) => pendingExtras.set(id, run));
    runs.push(run);
  }
  return Promise.all(runs);
}

async function loadExtras(pageids) {
  const pages = await queryAll({ pageids: pageids.join('|'), prop: 'images', imlimit: 'max' });
  const namesByPage = new Map(pages.map((p) => [p.pageid, (p.images ?? []).map((f) => f.title)]));
  const names = [...new Set([...namesByPage.values()].flat())];
  const records = new Map();
  for (let i = 0; i < names.length; i += PAGEIDS_LIMIT) {
    const found = await queryAll({ titles: names.slice(i, i + PAGEIDS_LIMIT).join('|'), ...fileParams() });
    for (const p of found) {
      const record = fileRecord(p);
      if (record) records.set(p.title, record);
    }
  }
  for (const p of pages) pageTitles.set(p.pageid, p.title);
  for (const id of pageids) {
    const files = (namesByPage.get(id) ?? []).map((name) => records.get(name)).filter(Boolean);
    extras.set(id, buildSlides(files, pageTitles.get(id)));
  }
}

export async function extraImages(pageid, mainSrc) {
  if (pendingExtras.has(pageid)) await pendingExtras.get(pageid).catch(() => {});
  if (!extras.has(pageid)) {
    const pages = await queryAll({ pageids: pageid, generator: 'images', gimlimit: 50, ...fileParams() });
    extras.set(pageid, buildSlides(pages.map(fileRecord).filter(Boolean), pageTitles.get(pageid)));
  }
  const main = mainSrc ? fileName(mainSrc) : null;
  return extras
    .get(pageid)
    .filter((slide) => slide.kind === 'video' || fileName(slide.src) !== main)
    .slice(0, MAX_EXTRAS);
}

// Cards with no lead image of their own take the biggest still or GIF on their page instead.
// Waits for the lookup for at most RESCUE_MS: slower lookups finish in the background and the
// card picks the photo up when it settles (feed-view.js).
const RESCUE_MS = 3000;

async function givePhotos(cards) {
  const bare = cards.filter((c) => !c.image);
  if (!bare.length) return;
  const timeout = new Promise((resolve) => setTimeout(resolve, RESCUE_MS));
  try {
    await Promise.race([prefetchExtras(bare.map((c) => c.pageid)), timeout]);
  } catch (err) {
    console.warn('Page photos unavailable', err);
    return;
  }
  for (const card of bare) {
    const best = extras.get(card.pageid)?.find((slide) => slide.kind === 'image');
    if (best) card.image = { src: best.src, width: best.width, height: best.height };
  }
}

function toCard(page) {
  pageTitles.set(page.pageid, page.title);
  // The page's main image, unless it is one of the blocklisted icons (then the card is bare, and
  // borrows a real photo from the page's files like any card with no image).
  const usable = page.thumbnail && !(page.pageimage && isBoilerplateFile(page.pageimage, page.title));
  return {
    pageid: page.pageid,
    title: page.title,
    image: usable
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
