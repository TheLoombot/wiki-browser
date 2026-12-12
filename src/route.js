// Permanent links (spec section 19). The address bar holds a hash route that follows the
// card on screen:
//   #/_cat/{category}/{page}  a page in a category (underscores for spaces, no "Category:")
//   #/_cat/{category}         a category, starting at a random page
//   (the older #/{category}/{page} and #/{category}/ still open, so saved links keep working)
//   #/_page/{page}        a page with no category or list given: it opens in one of its own
//                         categories (the address bar then becomes #/_cat/…), or alone if it
//                         has none (the address bar stays #/_page/{page})
//   #/_search/{query}     search results
//   #/_list/{id}/{page}   a page in an editorial list (data/lists); {page} may be left out
//   #/_saved              the saved pages (this browser only)
// Names starting with an underscore can't be Wikipedia titles, so they never clash.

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
  if (feed.kind === 'saved') return '#/_saved';
  if (feed.kind === 'search') return `#/_search/${encode(feed.query)}`;
  if (feed.kind === 'list') return `#/_list/${encode(feed.list.id)}/${encode(name(card.title))}`;
  if (feed.alone || !feed.category) return `#/_page/${encode(name(card.title))}`;
  const category = feed.category.replace(/^Category:/, '');
  return `#/_cat/${encode(name(category))}/${encode(name(card.title))}`;
}

// Parse a location hash into { kind: 'saved' | 'search' | 'list' | 'page' | 'category', ... } or null.
export function parseRoute(hash) {
  const path = (hash ?? '').replace(/^#\/?/, '').replace(/[?&]text=\d$/, ''); // ?text=N picks a text style (feed-view.js)
  if (!path) return null;
  const slash = path.indexOf('/');
  const first = slash === -1 ? path : path.slice(0, slash);
  const rest = slash === -1 ? '' : path.slice(slash + 1);
  if (first === '_saved') return { kind: 'saved' };
  if (first === '_list') {
    const cut = rest.indexOf('/');
    const id = decode(cut === -1 ? rest : rest.slice(0, cut));
    return id ? { kind: 'list', id, page: cut === -1 || cut === rest.length - 1 ? null : title(rest.slice(cut + 1)) } : null;
  }
  if (first === '_cat') {
    const cut = rest.indexOf('/');
    const category = title(cut === -1 ? rest : rest.slice(0, cut));
    if (!category) return null;
    return { kind: 'category', category, page: cut === -1 || cut === rest.length - 1 ? null : title(rest.slice(cut + 1)) };
  }
  if (first === '_search') return rest ? { kind: 'search', query: decode(rest) } : null;
  if (first === '_page' || first === '_') return rest ? { kind: 'page', page: title(rest) } : null; // `_` is the older spelling
  if (!first || first.startsWith('_')) return null;
  return { kind: 'category', category: title(first), page: rest ? title(rest) : null };
}
