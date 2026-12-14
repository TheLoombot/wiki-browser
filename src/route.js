// Permanent links (spec section 19). The address bar holds a hash route that follows the
// card on screen:
//   #/cat/{category}/{page}  a page in a category (underscores for spaces, no "Category:")
//   #/cat/{category}         a category, starting at a random page
//   #/page/{page}            a page with no category or list given: it opens in one of its own
//                            categories (the address bar then becomes #/cat/…), or alone if it
//                            has none (the address bar stays #/page/{page})
//   #/search/{query}         search results
//   #/list/{id}/{page}       a page in an editorial list (data/lists); {page} may be left out
//   #/saved                  the saved pages (this browser only)
// Anything else (including the older underscore forms and bare #/{category}/{page}) is not a route.

const name = (text) => text.replace(/ /g, '_');
const encode = (text) =>
  encodeURIComponent(text).replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%40/g, '@').replace(/%3B/g, ';');
const decode = (segment) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};
const title = (segment) => decode(segment).replace(/_/g, ' ');

// The route for the card on screen in a feed, or null if there is nothing to point at.
export function routeFor(feed, card) {
  if (!feed || !card) return null;
  if (feed.kind === 'saved') return '#/saved';
  if (feed.kind === 'search') return `#/search/${encode(feed.query)}`;
  if (feed.kind === 'list') return `#/list/${encode(feed.list.id)}/${encode(name(card.title))}`;
  if (feed.alone || !feed.category) return `#/page/${encode(name(card.title))}`;
  const category = feed.category.replace(/^Category:/, '');
  return `#/cat/${encode(name(category))}/${encode(name(card.title))}`;
}

// Parse a location hash into { kind: 'saved' | 'search' | 'list' | 'page' | 'category', ... } or null.
export function parseRoute(hash) {
  const path = (hash ?? '').replace(/^#\/?/, '').replace(/[?&](?:text=\d|heading=\w+|words=\w+)$/, ''); // debug suffixes that force a card look: ?text=N, ?heading=name, ?words=lines|boxes (feed-view.js)
  if (!path) return null;
  const slash = path.indexOf('/');
  const first = slash === -1 ? path : path.slice(0, slash);
  const rest = slash === -1 ? '' : path.slice(slash + 1);
  if (first === 'saved') return { kind: 'saved' };
  if (first === 'list') {
    const cut = rest.indexOf('/');
    const id = decode(cut === -1 ? rest : rest.slice(0, cut));
    return id ? { kind: 'list', id, page: cut === -1 || cut === rest.length - 1 ? null : title(rest.slice(cut + 1)) } : null;
  }
  if (first === 'cat') {
    const cut = rest.indexOf('/');
    const category = title(cut === -1 ? rest : rest.slice(0, cut));
    if (!category) return null;
    return { kind: 'category', category, page: cut === -1 || cut === rest.length - 1 ? null : title(rest.slice(cut + 1)) };
  }
  if (first === 'search') return rest ? { kind: 'search', query: decode(rest) } : null;
  if (first === 'page') return rest ? { kind: 'page', page: title(rest) } : null;
  return null;
}
