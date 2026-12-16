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
- Scroll (or swipe, or arrow keys / j k) to move through the category. `r` rolls the dice.
- The category bar along the bottom has the category's name, search and the dice, side by side. The ▲ ▼ buttons (previous and next page) float over the photo at the lower right, above the bar. While the article, the search popover or the details menu is up, the page behind is dimmed and can't be touched; a tap outside only closes it.
- Tap a card to open the article as a sheet over the card. Close it with ×, Esc, a tap on the card strip above it, or a drag down.
- The ↗ button in the article header opens the page on Wikipedia in a new tab.
- The address bar follows the card (`#/cat/{category}/{page}`); open or share it to land on the same page in the same category. `#/cat/{category}` starts that category at a random page. `#/page/{page}` opens a page with no category or list given, in one of its own categories.
- Tap a link in the article to open that page as a card in one of its categories, in a new column. The article stays open in the column you left; browser back returns to it as you left it.
- Browser back and forward only move between columns. The article sheet and the search popover are not history entries: close them with ×, Esc, a tap outside or a drag down.
- ☆/★ saves a page (on a card or in the article header). The panel opens your saved pages.
- The details button (a bulleted list icon) on a card opens a sheet with the page's other categories (and its place and nearby pages, when it has coordinates). Nothing is fetched until it is tapped, so the card carries no count; picking a category swaps the current column, opened on that page with the rest of the category after it in random order. Search, saved pages and article links open a new column.
- Tap the category's name in the bar (when it has a small triangle after it) for a list of its subcategories that hold pages of their own, alphabetical; picking one opens it as a new column at a random page, so Back returns to the parent. The triangle points down while the list is open.
- Tap a photo in the article (any Wikimedia photo wider than 24 px that is not on the icon blocklist) for the full-screen viewer: swipe sideways (or two-finger swipe on a touchpad, arrow keys, or the hover arrows with a mouse) between the article's photos, pinch, double-tap or ctrl+wheel to zoom, drag to pan, swipe down or tap beside the photo to close. Sharper versions load as you go (no extra API calls: they are URL rewrites of the article's own thumbnails).
- A search with no results says so under the search box and stays there, so you can search again; the button shows a spinner while it runs.
- Photo cards set their title in one of five looks (the original serif, poster, stacked words, marker, ruled index), chosen from the title; `?heading=poster` (or `stacked`, `marker`, `index`, `classic`) forces one, and `?text=0..3` forces a text-only card's look.
- Cards zoom and pan slowly, cross-fade through more media from the page (video clips and GIFs first, then the largest photos; landscape photos sit over a blurred copy of themselves), and show captions from the page's first four intro sentences (whole, or word by word in one of two looks; `?words=lines` or `?words=boxes` forces one). Hold a finger or the mouse button to pause.
- The dice button (in the bar) picks a source at random by weight from `data/sources.json` (39 sources: the featured, good and featured-list categories, themed categories, and the editorial lists below; every source weighs 1) and never lands in the one you are in and loads a random page from it: the cards go blank and the bar sweeps gray while it loads, then the new page fades in (a fresh start in a new column; back returns). The dice ignore taps until the new feed has faded in, so hammering the button starts one roll.
- Tap the magnifier button in the bottom bar, or press `/`, to open the explore panel: search and your saved pages. Close it with Esc or a tap outside it.
- Back and forward are the browser's own (buttons, edge swipe, two-finger trackpad swipe, Alt+arrows). The app animates the slide. The ← and → keys do nothing. Forward only works after going back.

## Files
- `checks.html`: browser-side checks against the live API.
- `src/config.js`: all tunable values and `Api-User-Agent`.
- `data/sources.json`: what the dice can land on, with weights. `data/lists/*.json`, `src/lists.js`, `scripts/bsky.mjs`, `scripts/build-lists.mjs`: the editorial lists (Depths of Wikipedia and Unusual articles). Build them with `node scripts/build-lists.mjs` (about 110 Wikipedia calls and 30 Bluesky calls). A list that has not been built is skipped by the dice. To pick up new Depths posts, rebuild: `node scripts/build-lists.mjs depths`. Lists are shuffled each time they open (a category opened at random is a random sample of up to 500 of its pages, taken with the search API's random sort and walked like a list; every other way into a category, including a link to a specific page, starts on that page and follows with a random sample; Wikipedia's own sort-key order is only the fallback. Only the saved pages feed keeps its own order, and search results stay in relevance order) and open at `#/list/{id}/{page}`.
- `src/api.js`: sequential request queue, cache params, 429 backoff.
- `src/wiki.js`: Wikipedia calls (members, card details, categories, article HTML).
- `src/feed.js`: feed model (random start, open-at-article, loading both ways).
- `src/route.js`: permanent links (the address bar follows the card, `#/cat/{category}/{page}`). `src/look.js`: the per-title choice of a card's tone and caption style (same page, same look). `src/saved.js`: saved pages (localStorage). `src/captions.js`: caption splitting and playback. `src/slideshow.js`: the media slideshow behind a card.
- `src/look-menu.js` and `src/look-settings.js`: the sliders button in the category bar opens a panel to try colour palettes, the card's caption and title styles, caption speed and photo motion (kept in this browser).
- `src/photo-viewer.js`: the article's full-screen photo viewer. `scripts/icon-census.mjs`, `scripts/stub-icon-census.mjs` (with `scripts/make-stub-icons.mjs`, which writes `src/stub-icons.js`: the pictures Wikipedia's stub boxes show) and `scripts/subcategory-census.mjs`: one-off analyses (which files repeat across pages; how much sits in subcategories), run by hand.
- `src/feed-view.js`, `src/article-view.js`, `src/panel-view.js`, `src/category-menu.js` (the details menu), `src/sheet-drag.js`, `src/app.js`: UI, sheets and back stack.

## First run: browser checks (spec section 9)
Open `checks.html` (e.g. http://localhost:8000/checks.html) and click Run checks; it tests CORS, the `Api-User-Agent` header, caching, image widths, the starting categories and more. Or by hand in devtools Network and Console:
- Requests to `en.wikipedia.org/w/api.php` succeed (CORS with `origin=*`).
- If they fail with a CORS error on the preflight, set `sendApiUserAgent: false` in `src/config.js` and reload.
- Response `Cache-Control` headers; reloading should serve repeats from the disk cache.
- `[429]` or `[network]` lines in the console show rate limiting.

DOMPurify loads from cdnjs; if it fails, articles show an error instead of rendering unsanitized HTML.

- `data/category-ideas.md`: candidate categories for `data/sources.json`, checked against the API with their page counts, plus the ones rejected and why.
- Layout: every control is at least 44px (`--hit`), spacing is in steps of 4px, and floating controls share a 12px edge inset (`--inset`), all in `styles.css`.
- Photos: file names of Wikipedia's banner and portal icons (Question book, Ambox, padlocks, `Symbol … class` coins, Foodlogo ...) are never used as a lead image or slide: the list is `BOILERPLATE_FILES` in `src/wiki.js`, kept up by hand from `scripts/icon-census.mjs` (files used on many unrelated pages). `Flag of …` files are blocked everywhere except on a page whose title mentions a flag.
