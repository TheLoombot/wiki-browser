# Wiki Cards POC

Static web app, no backend. Spec: `wiki-cards-poc-spec.md`.

Live version: [theloombot.github.io/wiki-browser](https://theloombot.github.io/wiki-browser/)

## Run
ES modules need a web server (not `file://`):

```
cd ~/wiki
python3 -m http.server 8000
```

Open http://localhost:8000.

## Use
- Scroll (or swipe, or arrow keys / j k) to move through the category.
- The category bar along the bottom has the category's name, search and the dice, side by side. The ▲ ▼ buttons (previous and next page) float over the photo at the lower right, above the bar. While the article, the search popover or the layers menu is up, the page behind is dimmed and can't be touched; a tap outside only closes it.
- Tap a card to open the article as a sheet over the card. Close it with ×, Esc, a tap on the card strip above it, or a drag down.
- The ↗ button in the article header opens the page on Wikipedia in a new tab.
- The address bar follows the card (`#/_cat/{category}/{page}`); open or share it to land on the same page in the same category. `#/_cat/{category}` starts that category at a random page. `#/_page/{page}` opens a page with no category or list given, in one of its own categories. Older `#/{category}/{page}` and `#/_/{page}` links still work.
- Tap a link in the article to open that page as a card in one of its categories, in a new column. The article stays open in the column you left; browser back returns to it as you left it.
- Browser back and forward only move between columns. The article sheet and the search popover are not history entries: close them with ×, Esc, a tap outside or a drag down.
- ☆/★ saves a page (on a card or in the article header). The panel opens your saved pages.
- The layers button on a card lists the page's other categories; picking one swaps the current column; search, saved pages and article links open a new column.
- Cards zoom and pan slowly, cross-fade through more media from the page (video clips and GIFs first, then the largest photos; landscape photos sit over a blurred copy of themselves), and show captions from the page's first four intro sentences. Hold a finger or the mouse button to pause.
- The dice button (in the bar) picks a source at random by weight from `data/sources.json` (26 sources: the featured, good and featured-list categories, themed categories, and the editorial lists below; every source weighs 1) and never lands in the one you are in and loads a random page from it: the cards go blank and the bar sweeps gray while it loads, then the new page fades in (a fresh start in a new column; back returns). The dice ignore taps until the new feed has faded in, so hammering the button starts one roll.
- Tap the magnifier button in the bottom bar, or press `/`, to open the explore panel: search and your saved pages. Close it with Esc or a tap outside it.
- Back and forward are the browser's own (buttons, edge swipe, two-finger trackpad swipe, Alt+arrows). The app animates the slide. The ← and → keys do nothing. Forward only works after going back.

## Files
- `checks.html`: browser-side checks against the live API.
- `src/config.js`: all tunable values and `Api-User-Agent`.
- `data/sources.json`: what the dice can land on, with weights. `data/lists/*.json`, `src/lists.js`, `scripts/bsky.mjs`, `scripts/build-lists.mjs`: the editorial lists (Depths of Wikipedia and Unusual articles). Build them with `node scripts/build-lists.mjs` (about 110 Wikipedia calls and 30 Bluesky calls). A list that has not been built is skipped by the dice. To pick up new Depths posts, rebuild: `node scripts/build-lists.mjs depths`. Lists are shuffled each time they open (a category opened at random is a random sample of up to 500 of its pages, taken with the search API's random sort and walked like a list; a link to a specific page opens it in Wikipedia's own sort-key order) and open at `#/_list/{id}/{page}`.
- `src/api.js`: sequential request queue, cache params, 429 backoff.
- `src/wiki.js`: Wikipedia calls (members, card details, categories, article HTML).
- `src/feed.js`: feed model (random start, open-at-article, loading both ways).
- `src/route.js`: permanent links (the address bar follows the card, `#/_cat/{category}/{page}`). `src/look.js`: the per-title choice of a card's tone and caption style (same page, same look). `src/saved.js`: saved pages (localStorage). `src/captions.js`: caption splitting and playback. `src/slideshow.js`: the media slideshow behind a card.
- `src/feed-view.js`, `src/article-view.js`, `src/panel-view.js`, `src/category-menu.js` (the layers menu), `src/sheet-drag.js`, `src/app.js`: UI, sheets and back stack.

## First run: browser checks (spec section 9)
Open `checks.html` (e.g. http://localhost:8000/checks.html) and click Run checks; it tests CORS, the `Api-User-Agent` header, caching, image widths, the starting categories and more. Or by hand in devtools Network and Console:
- Requests to `en.wikipedia.org/w/api.php` succeed (CORS with `origin=*`).
- If they fail with a CORS error on the preflight, set `sendApiUserAgent: false` in `src/config.js` and reload.
- Response `Cache-Control` headers; reloading should serve repeats from the disk cache.
- `[429]` or `[network]` lines in the console show rate limiting.

DOMPurify loads from cdnjs; if it fails, articles show an error instead of rendering unsanitized HTML.

- `data/category-ideas.md`: candidate categories for `data/sources.json`, checked against the API with their page counts, plus the ones rejected and why.
- Layout: every control is at least 44px (`--hit`), spacing is in steps of 4px, and floating controls share a 12px edge inset (`--inset`), all in `styles.css`.
- Photos: file names of Wikipedia's banner and portal icons (Question book, Ambox, padlocks, `Symbol … class` coins, Foodlogo ...) are never used as a lead image or slide: the list is `BOILERPLATE_FILES` in `src/wiki.js`, kept up by hand.
