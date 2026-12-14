// Classifies links in parsed article HTML (spec section 5.5).
// kind: 'article' (open as a card), 'anchor' (scroll within the article), 'external' (leaves the
// app: opens in a new tab at `url`), 'dead' (do nothing).

// English Wikipedia namespaces and their common aliases, lower-cased.
const WIKI_ORIGIN = 'https://en.wikipedia.org';
const NON_ARTICLE_PREFIXES = new Set([
  'media', 'special', 'talk', 'user', 'user talk', 'wikipedia', 'wikipedia talk', 'wp', 'wt',
  'project', 'project talk', 'file', 'file talk', 'image', 'image talk', 'mediawiki', 'mediawiki talk',
  'template', 'template talk', 't', 'help', 'help talk', 'h', 'category', 'category talk', 'cat',
  'portal', 'portal talk', 'p', 'draft', 'draft talk', 'timedtext', 'timedtext talk', 'module',
  'module talk', 'mos', 'event', 'event talk',
]);

export function classifyLink(href, classList = []) {
  if (!href) return { kind: 'dead' };
  if (href.startsWith('#')) return { kind: 'anchor', id: safeDecode(href.slice(1)) };
  // Red links point at action=edit and carry class "new".
  if (classList.includes('new')) return { kind: 'dead' };
  const match = href.match(/^(?:https:\/\/en\.wikipedia\.org)?\/wiki\/([^?#]+)/);
  if (!match) return externalLink(href);
  const decoded = safeDecode(match[1]);
  if (!decoded) return { kind: 'dead' };
  const title = decoded.replace(/_/g, ' ').trim();
  const colon = title.indexOf(':');
  if (colon !== -1 && NON_ARTICLE_PREFIXES.has(title.slice(0, colon).trim().toLowerCase())) {
    // File:, Category:, Help:, Wikipedia: ... are real pages the app cannot show as cards.
    return { kind: 'external', url: href.startsWith('/') ? WIKI_ORIGIN + href : href };
  }
  return { kind: 'article', title };
}

// Anything else that is a web address leaves the app. Only http(s) is followed: mailto:, tel:,
// javascript: and the like stay dead.
function externalLink(href) {
  if (href.startsWith('//')) return { kind: 'external', url: `https:${href}` };
  if (href.startsWith('/')) return { kind: 'external', url: WIKI_ORIGIN + href }; // /w/index.php?... and friends
  return /^https?:\/\//i.test(href) ? { kind: 'external', url: href } : { kind: 'dead' };
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
