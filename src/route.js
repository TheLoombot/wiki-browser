// Permanent links (spec section 19). The address bar holds a hash route that follows the
// card on screen:
//   #/{category}/{page}   a page in a category (underscores for spaces, no "Category:")
//   #/{category}/         a category, starting at a random page
//   #/_/{page}            a page shown on its own (it has no usable category)
//   #/_search/{query}     search results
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
  if (feed.alone || !feed.category) return `#/_/${encode(name(card.title))}`;
  const category = feed.category.replace(/^Category:/, '');
  return `#/${encode(name(category))}/${encode(name(card.title))}`;
}

// Parse a location hash into { kind: 'saved' | 'search' | 'alone' | 'category', ... } or null.
export function parseRoute(hash) {
  const path = (hash ?? '').replace(/^#\/?/, '').replace(/[?&]text=\d$/, ''); // ?text=N picks a text style (feed-view.js)
  if (!path) return null;
  const slash = path.indexOf('/');
  const first = slash === -1 ? path : path.slice(0, slash);
  const rest = slash === -1 ? '' : path.slice(slash + 1);
  if (first === '_saved') return { kind: 'saved' };
  if (first === '_search') return rest ? { kind: 'search', query: decode(rest) } : null;
  if (first === '_') return rest ? { kind: 'alone', page: title(rest) } : null;
  if (!first || first.startsWith('_')) return null;
  return { kind: 'category', category: title(first), page: rest ? title(rest) : null };
}
