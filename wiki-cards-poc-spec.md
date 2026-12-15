# Wiki Cards POC: spec

Status: draft v10 (2026-12-12, end of session), synced to the build (new since v9: sources and lists, typed URLs, the info sheet, text-only card styles, random-sample categories, floating page arrows and a shorter bar, the 44px / 4px-grid layout rules, the photo icon blocklist). Items marked **[verify]** are original-spec assumptions that were never separately written up as checked; **[default]** are tunable values chosen by the spec, not by research; **[open]** need a decision.

## 1. Summary
A static web app (no backend) that shows English Wikipedia articles as full-screen cards. The user scrolls vertically (TikTok style) through the articles in one category. Tapping a card opens the full article as a sheet over the card; tapping an article link there opens that article as a card in a new feed (a new column). Pages can be saved. The browser calls the MediaWiki Action API directly.

## 1a. Config
All **[default]** values (batch 20, prefetch 5, 500 cards per direction, fallback scan 4 x 500, max 3 categories tried, cache 3600 s, 429 backoff, max 5 retries, image widths, 20 feeds in back stack) and `ALLOW_NONFREE_IMAGES` live in one config object, to tune after measuring 429s. Defaults accepted by the user.

## 2. Scope

**In scope (POC)**
- Card: title and short description (fallback: first sentence, for cards with neither image nor description), over the lead image, or over an animated palette gradient when there is no image. The whole card is one tap target; the other controls on it are the save button (section 16) and the details button for other categories (section 11), the search button in the bar (section 11) and the dice button, which sits in the category bar rather than on the card (random page, section 19). Card presentation (Ken Burns, captions, palette) is section 15.
- Article view: tapping a card opens the full article as a sheet over the card (5.5).
- Vertical scroll to the next or previous member page of the current category.
- First load: a source picked by weight from `data/sources.json` (section 7), random start page.
- Operation "open article P in feed" (5.4), triggered by tapping an internal article link in the article view.
- Back stack: return to the previous feed after following a link (5.6).
- Search and the explore panel (section 11); saving pages (section 16); permanent links, the dice (random page) button and the open-on-Wikipedia link (sections 19 and 17).

**Out of scope (POC)**
- Backend, proxy, OAuth, accounts.
- Browsing subcategories as part of a category's feed (a feed shows only the pages directly in its category). The category bar's name opens a list of the subcategories that hold pages of their own; picking one opens it as a category of its own.
- Showing categories on the card itself (they sit behind the details button, section 11).
- Offline data, top-1M articles, pageviews ranking (see Appendix A).
- Syncing saved items across devices (saves live in this browser only).
- Attribution (deferred; see section 8).

## 3. Platform and request rules
- Static site, any stack; all calls from the browser to `https://en.wikipedia.org/w/api.php`.
- Every call includes `format=json&formatversion=2&origin=*`. `origin=*` gives anonymous CORS **[verify]**.
- Identify the app with header `Api-User-Agent: WikiCardsPOC/0.1 (https://github.com/TheLoombot/wiki-browser)`. Browsers cannot set `User-Agent`. **[verify]** that this custom header's CORS preflight passes (`checks.html`); if not, set `sendApiUserAgent: false`.
- Caching: rely on HTTP cache headers only. Add `maxage=<s>&smaxage=<s>` (verified to exist) so responses come back cacheable. Default 3600 s **[default]**. **[verify]** the returned `Cache-Control`.
- Requests go through one sequential queue (no parallel calls).
- On HTTP 429 (Too Many Requests): wait for `Retry-After` (or 5 s, doubling up to 60 s **[default]**), then retry, at most 5 times **[default]**. During a wait the next card or article shows a "Wikipedia is busy, retrying…" state. After the last retry: "Wikipedia is busy, try again" with a retry button. Log every 429 to the console with its timestamp.
- Anonymous limits are uncertain ("hundreds per hour" to 200/min). Design for the low end. Section 6 gives the request budget per card.

## 4. Data per card

| Field | Source | Notes |
|---|---|---|
| Title | `title` | |
| Short description | `prop=description` | Verified: e.g. "German-born theoretical physicist (1879–1955)", `descriptionsource: local`. |
| Fallback summary | `prop=extracts&exintro=1&exsentences=1&explaintext=1` | Only for cards with no image and no description. `exlimit` max 20 (verified). |
| Lead image | `prop=pageimages&piprop=thumbnail\|name&pithumbsize=<W>&pilicense=any` | Includes non-free images (user decision). Use returned URL as-is: host was `thumb.wikimedia.org` with `utm_*` params, not `upload.wikimedia.org`. |

Categories are not shown on the card. They are fetched only when opening an article from a link (call B, 5.4).

Image fit: the image fills the card (CSS `object-fit: cover`). W is chosen once at startup: the smallest standard width at or above card width x devicePixelRatio, from 500, 960, 1280; capped at 960 **[default]** to limit data. Width 500 verified to return exactly 500; **[verify]** 960 and 1280.

Card layout:
- With image: image fills the card; title and description (if any) sit over a dark gradient at the bottom.
- No image: title and description (or fallback first sentence) fill the card, on an animated gradient of palette colours (15.4). If neither exists, title only.

## 5. Behaviour

### 5.1 Calls
**A. Card batch (members of category C, in one direction), as built: two calls**
1. List members in sort-key order (also gives each member's sort key for later neighbour loading):
```
action=query&list=categorymembers&cmtitle=Category:C
&cmnamespace=0&cmtype=page&cmprop=ids|title|sortkey&cmlimit=20
&cmdir=asc|desc  [&cmstarthexsortkey=K | &cmstartsortkeyprefix=S | continue]
```
2. Fetch card data for those pages, by page id, and return the cards in the order of step 1:
```
action=query&pageids=1|2|3&prop=pageimages|description
&pithumbsize=W&piprop=thumbnail|name&pilicense=any
```
- Why two calls: `generator=categorymembers` returns pages in no guaranteed order, which breaks the next/previous order. Step 2 costs one extra call per batch.
- `cmnamespace=0` keeps out Portal:, Template:, Draft: etc. (`cmtype=page` alone does not).
- `prop=categories` is not used here: its continuation spans the whole batch.
- Pages deleted between steps 1 and 2 are skipped.

**B. Categories and sort keys (one page; only for 5.4)**
`titles=P&redirects=1&prop=categories&clshow=!hidden&clprop=sortkey&cllimit=max`

**C. Fallback extracts**: only for pages in a batch with no image and no description, up to 20 titles per call.

**E. Intro text (captions, 15.3)**: `pageids=P&prop=extracts&exintro=1&explaintext=1`, the whole intro; the app keeps its first 4 sentences. One call per card that settles on screen, cached per page for the session.

**F. Extra slides (slideshow, 15.2)**: `pageids=P&generator=images&gimlimit=50&prop=imageinfo&iiprop=url|size|mime|mediatype|derivatives&iiurlwidth=W`. One call per card that settles on screen, cached per page for the session.

### 5.2 Feed model
- The feed is an ordered list of loaded cards around the current card, for one category.
- Next: call A with `dir=asc` starting at the last loaded card's sort key. Previous: call A with `dir=desc` from the first loaded card's key, then reverse that batch.
- The start key may be inclusive **[verify]**: dedupe by pageid.
- Prefetch when the user is within 5 cards of either edge **[default]**.
- Load at most 500 cards in each direction from the start card **[default]**. Past that, show "end of feed".
- End of category in a direction: wrap around to the other end and keep loading (the same page can then appear again). This includes a one-page category, which repeats its one card.

### 5.3 First load and the dice
1. Pick a source from `data/sources.json` by weight (all 1 now), excluding the one the dice were rolled from. A source that fails or is empty means trying another, up to 10 times.
2. A list source: shuffle it and start at a random item (`ListFeed`).
3. A category source: **one random sample** (built 2026-12-12). `list=search&srsearch=incategory:"Name"&srsort=random&srlimit=500&srprop=` returns up to 500 pages in random order, and `totalhits` is the category size (the whole category when it is 500 or fewer). The sample is walked like a list (`RandomFeed`, which wraps at both ends); each direction stops at 500 cards anyway. Tested 2026-12-12: every call is an independent sample, so the random order cannot be paged (`sroffset` pages overlap by chance, heavily in small categories); hence one big sample and no paging. Only direct members count (`incategory:`), and very new pages may not be indexed yet.
4. Fallback if the search call fails: the earlier method, a random letter A–Z as `cmstartsortkeyprefix` with `cmdir=asc`, a random card from that batch as the current card, more in both directions as in 5.2. Opening a category on a specific page (5.4) now starts on that page and follows with a random sample as well (2026-12-13); sort-key order is only the fallback.

### 5.4 Open article P in feed (from a link in the article view)
**Updated 2026-12-13:** the steps below find P's position in Wikipedia's order and are now the *fallback*. A category that P is known to be in (it came from P's own category list) opens as a random sample (5.3, call `RandomFeed.start` with P as the first card) and no position lookup is made; a category not known to contain P is still checked with the scan in step 6 first. The details button uses the same path.
1. Call B for P. Resolve redirects; P becomes the target title.
2. Pick a random category C from P's visible categories (any size).
3. Take P's sort key K for C from call B's `sortkey`. It is per category: pages can override it per category, so never reuse another category's key.
4. Load neighbours: call A with `cmstarthexsortkey=K`, once `asc` and once `desc`. Remove P from both results.
5. Ties: several pages can share K. Order ties by pageid. **[verify]** whether a hand-built `gcmcontinue=page|K|<pageid>` gives an exact position.
6. Fallback if K is missing or P is not found: scan C from the start in batches of 500 (`list=categorymembers`), at most 4 calls (2,000 members) **[default]**. If still not found, pick another of P's categories at random. Try at most 3 categories in total **[default]**, then show P alone.
7. P has no visible categories, or was not found in the categories tried: show P alone. Scrolling either way repeats its card, like a one-page category (the same wrap-around rule as 5.2).

### 5.5 Article view (sheet)
- Tap anywhere on a card (but not its save button): open the full article as a sheet over the card (see section 12: a bottom sheet, card strip visible above it). Each column owns its own sheet (see 5.6).
- **D. Article HTML**: `action=parse&page=P&redirects=1&prop=text|displaytitle&disableeditsection=1&disabletoc=1` (plus the standard params and `maxage`). One call per article. Response size is large for big articles (914 KB of HTML for "Albert Einstein", before compression), so expect a visible loading state on slow connections. CORS and the link format are verified.
- Render the returned HTML in the sheet after sanitizing it (DOMPurify). No Wikipedia scripts. Reading layout is section 17.
- Show a loading state while D runs; on error, show the message and a retry button inside the sheet.
- The header has a save button (☆/★) for the page and the × close button. All three header buttons (open on Wikipedia, save, close) are in place from the moment the sheet opens, so nothing shifts when the article arrives; the star is dimmed and inactive until the page has loaded (and stays so if it fails).
- Dismiss: ×, Esc, tap the card strip above the sheet, or drag the sheet down (touch); returns to the same card, feed unchanged.
- The last 10 parsed articles and the scroll position of each are kept in memory, so reopening one is instant and, when coming back through history, at the same spot.
- Link clicks are intercepted:
  - Internal article link (`href="/wiki/Title"`, no namespace prefix, not a red link with class `new`): run 5.4 for that title and slide to the new feed (a new column). The sheet is not closed: it stays open in the column we leave (5.6).
  - Same-page anchor (`#...`, e.g. footnotes): jump (instantly) so the target sits just below the sticky header.
  - External links (any `http(s)` address off Wikipedia: references, "External links", Commons, Wikidata, other-language wikis) and other namespaces (File:, Category:, Help:, Wikipedia:, Special: etc., opened on en.wikipedia.org): a real link in the link colour with Wikipedia's own external-link mark after it (a box with an arrow, an SVG mask over the link colour), opening in a new tab with `rel="noopener noreferrer"` (so the destination does not see which article was being read). Not intercepted by the app. Class `ext-link`. Decided 2026-12-14: the mark is on every such link, references included.
  - Red links and addresses that are not http(s) (`mailto:`, `tel:`): do nothing. Style them as plain text (class `dead-link`).

### 5.6 Back stack
- Following a link pushes the current feed (category, loaded cards, current card) onto a stack and adds a browser history entry (`history.pushState`). The new feed slides in from the right (the old one slides out to the left).
- The article sheet is tied to its column and keeps its state. Following a link from an open article leaves that sheet open in the column we leave; back returns to the previous feed with the sheet still open, at the same scroll position, and nothing reloads.
- Browser back (or an in-app back control) restores the previous feed at the card the user left, from memory. No new calls.
- History holds columns only: the article sheet and the panel have no history entries, so browser back and forward only ever move between columns. The sheet and panel close with their own controls (×, Esc, tap outside, drag down) **[decided 2026-12-09]**.
- Keep at most 20 feeds in the stack; drop the oldest beyond that **[default]**.

## 6. Request budget (per user)
- First load: about 1–2 calls. Each new batch of 20 cards: 1 call, plus 1 for the extract fallback if needed. No per-card calls.
- About 1–2 calls per 20 cards, so scrolling alone stays far under 200/hour **[my inference]**.
- Each article opened (call D): 1 call. Each link followed (5.4): call B + 2 neighbour calls, so 3 calls; up to about 15 in the worst fallback case.
- **Changed since this was written:** a card that stays on screen for about 0.6 s now also costs 2 calls (E intro text and F extra photos, both cached per page). Scrolling past cards quickly costs none of these, but a slow scroll is now about 2 calls per card viewed, plus 1–2 per 20-card batch. No problems seen in testing (2026-12-09).

## 7. Sources for the first load and the dice (replaced again 2026-12-12)
The 991 starter categories built from Vital Articles (2026-12-09) are gone, with `data/starter-categories.json`, `src/starters.js` and `scripts/build-starters.mjs` (all in git history). First load and the dice now pick a source at random by weight from `data/sources.json`: the Featured articles, Good articles and Featured lists categories, and two editorial lists built by `scripts/build-lists.mjs` (Depths of Wikipedia, from the Bluesky account's links, and Unusual articles, from Wikipedia:Unusual articles). Lists are shuffled each time they open; categories keep Wikipedia's order from a random start. A source that fails or is empty means trying another, up to 10 times. There are 39 sources as of 2026-12-15: the three featured and good categories, two lists, and themed categories (Japanese inventions, Belgian and Icelandic folklore, Instant foods and drinks, fifteen strange-but-true, art, folklore and mind-and-language ones, five video-game ones). `data/category-ideas.md` keeps the checked candidates that are not added yet, with their sizes. `checks.html` tests the sources.

## 8. Licensing and attribution
Decision: **deferred**. No attribution in the POC. It is required before any public release.
- Text (descriptions, extracts) is CC BY-SA 4.0: needs credit and a link to the article.
- Images: `pilicense=any` includes non-free (fair-use) files. Wikipedia's fair-use claim likely does not cover this app **[my inference, not legal advice]**. Keep a single config flag `ALLOW_NONFREE_IMAGES` (default true) to switch to `pilicense=free`.
- Image credit (author, licence) needs `prop=imageinfo&iiprop=extmetadata` on the File: page. This adds calls.

## 9. Verification checklist
Verified (2026-12-07, API paraminfo and sample query):
- [x] `prop=description` exists; returns description + source.
- [x] `clprop=sortkey` returns hex `sortkey` and `sortkeyprefix` per category.
- [x] `categorymembers` has `cmstarthexsortkey`, `cmstartsortkeyprefix`, `cmdir` asc/desc, `cmlimit` max 500.
- [x] `exlimit` max 20; `exsentences` 1–10.
- [x] `pilimit` max 50; `pilicense` any|free (default free).
- [x] `maxage`, `smaxage`, `origin` parameters exist.
- [x] `pithumbsize=500` returns a 500 px thumbnail on `thumb.wikimedia.org`.

To verify **in a browser**: open `checks.html` on the running app (it runs most of these and has a rate-limit probe), or use devtools:
- [x] CORS with `origin=*` works from `http://localhost:8000` (checked 2026-12-08). Also checked from the GitHub Pages origin (`https://theloombot.github.io`): all results identical.
- [x] `Api-User-Agent` header: preflight passes (HTTP 200). The no-backend design works.
- [x] `Cache-Control: s-maxage=3600, max-age=3600, public` is returned with `maxage`/`smaxage`; a repeat call took 4 ms with transfer size 0 (browser cache hit).
- [x] `cmstarthexsortkey` is inclusive in both directions (the app de-duplicates). Tie handling and hand-built continue: not tested.
- [x] Non-standard thumbnail widths are not rejected: `pithumbsize=777` returned a URL for the 960 px file but reported width 777. So the reported width can differ from the file's real width; the app uses only 500, 960 and 1280.
- [ ] Real anonymous rate limit: count calls until the first 429; note `Retry-After`.
- [x] Section 7 categories: 8 of 10 passed; 2 replaced (see section 7).
- [x] `action=parse` with `origin=*` works. Internal links are `/wiki/Title` and red links have class `new`. Size: 914 KB of HTML for "Albert Einstein", far above the "tens to hundreds of KB" guess for big articles.

## 10. POC done when
- A cold load shows a card from a random starting category in under 3 s on broadband **[default]**.
- Scrolling 50 cards in both directions works with no duplicates or gaps (compare against `list=categorymembers` order).
- "Open article P" positions P correctly for 3 test articles, including one with a per-category sort key and one redirect.
- Tap a card: the article opens in a modal; dismiss returns to the same card; an internal link opens that page as a card with working scroll both ways; back returns to the previous feed at the same card.
- No unhandled errors on: empty category, page with no image, page with no description, HTTP 429.

## 11. Explore panel and back/forward (built 2026-12-08; category and saved items updated 2026-12-09)
**Back and forward (browser-native; custom drag removed 2026-12-09)**
- The app has no swipe handling of its own. Back and forward are the browser's: buttons, the iOS edge swipe, the two-finger trackpad swipe, Alt+arrows. Horizontal overscroll is left to the browser (only vertical overscroll is contained), so those gestures work.
- The feeds form a strip: back goes to the previous feed, forward to a feed you backed out of. Those feeds are kept in memory until a new column is opened (a pushed history entry), which discards them, as the browser's forward history is.
- The app animates the move: going forward the old feed slides off to the left and the new one comes in from the right; going back it is mirrored (320 ms, `--back` / `--fwd` in CSS).
- Keys: ← and → do nothing (they used to go forward and back; removed 2026-12-11).
- Because overlays have no history entries, forward can never reopen an article or the panel.

**Explore panel (search button in the bottom bar)**
- The category label is a full-width bar across the bottom (18 px text, wrapping to two lines, with search and the dice side by side at its right end; the previous/next-page arrows float over the photo, see 15.5), tinted by category (15.5). It is plain text, not a button, and has no dropdown. The panel opens from the search button (magnifier, in the bottom bar) or by pressing `/` (which also focuses the search box).
- **Modals block the page.** While the article sheet, the search popover or the details menu is up, the page behind is dimmed and can't be touched or scrolled (keys that move between cards are ignored too); a tap on the dimmed page only dismisses the modal (and is not passed on to the card). The details menu works like the search popover: it and its dimming scrim go over the whole stage (so the bar's buttons are covered too), and a tap on the scrim closes it. The menu also closes whenever the column changes (new column, back or forward).
- The panel is a popover over the card (rounded, blurred, styled like the category menu), 30% of the way down the screen (clear of the on-screen keyboard). Close: tap outside it or Esc. Hover styles on the bar and card buttons apply only to devices with a real pointer, so they don't stay lit after a tap. Taps get their own feedback: a pressed look while held and for 180 ms after, so a quick tap still shows. It has no history entry.
- Contents: a search box and the saved items below. The page's other categories are no longer listed here: they live behind the details button on each card (below).
- **Details button (bulleted-list icon, on each card, under the save button):** opens a small menu over the card listing the page's other visible categories (the current feed's category is left out), each with its page count (one `prop=categoryinfo` call; the list works without counts). The button is always active and has no badge: nothing is looked up for it until it is tapped (the list comes from call B, cached, then the page counts), so a card costs no extra API call for it. A page with no other categories and no place shows "Nothing more to show". It closes on a tap elsewhere or Escape and has no history entry. Tapping a category opens that category's feed of page cards, positioned at the current card (the locate step of 5.4 with the chosen category instead of a random one). If the card can't be located there (beyond the scan cap), the category opens at a random position. It **replaces the feed in the current column** instead of adding one: the old feed dims while the new one loads, then the new one fades in over it. The panel's history entry is reused, so back goes to the previous column, not to the old category.
- The panel shows a "Saved pages" row with a count (opens the saved pages feed as a new column) once something is saved. Saving categories was removed (2026-12-09, for now).
- Search: `list=search`, namespace 0, 20 results per batch. Results open as a card feed in result order (a new column, pushed onto the back stack). The feed starts at the first result, nothing before it ("Start of results"), and wraps to the first result after the last.


## 12. Forward navigation, panel, article sheet (all built 2026-12-08)

**Forward navigation** (built 2026-12-08; its drag gestures were removed 2026-12-09, see section 11) uses the browser's history: backing out keeps the feeds in memory until a new link is followed, which discards them.

**Panel (built 2026-12-08; opened from the search button since 2026-12-09)**
- The panel is a popover over the card (rounded, blurred, like the category menu), 30% of the way down. Closing: tap outside or Esc. Contents: search and the Saved pages row.
- The panel's drag-left-to-open gesture and its slide-in from the right are removed.

**Article opens as a sheet above the card** (built 2026-12-08)
- A bottom sheet with rounded top corners covers most of the screen. A strip of the card (about 8% of the height, i.e. the top of its image) stays visible above it under a light scrim. No scaling, parallax or dimming of the card beyond the scrim.
- Width matches the card column, also on wide desktop windows.
- Close: tap the strip, drag the sheet down, ×, or Esc. Dragging down only moves the sheet when the article is scrolled to the top, so scrolling up never closes it. A small handle in the header hints at the drag.
- Following a link opens the new feed in a new column and leaves the sheet open in the old one (5.6).

## 13. Keyboard commands (review dropped 2026-12-12)
The bindings as built (a full review was planned and dropped; revisit only if something bothers):
- Feed: ↓ or `j` next card, ↑ or `k` previous card (the floating ▲ ▼ buttons do the same); `/` opens the panel with the search box focused; ← and → do nothing. Enter or Space on a focused card opens the article.
- Article: Esc closes it.
- Panel: Esc closes it. While the article, the panel or the details menu is up, the keys that move between cards or columns are ignored.

## 14. Landing on the wrong card while scrolling and loading (noted 2026-12-08; fixed in practice by 2026-12-12)
Sometimes the feed jumps to the wrong card, seemingly when the user is scrolling while more pages are being loaded into the category (cards inserted above or below). Review the code for ways to land on the wrong card, covering at least:
- Prepending cards above the visible one (`onFeedEvent` in `feed-view.js`): the scroll-position compensation versus smooth scrolling, scroll snapping and the browser's own anchoring.
- How the current card is tracked (the IntersectionObserver at 0.6 threshold calling `setCurrent`) and how `scrollToCurrent` uses it when a feed is shown again (back, forward, sliding in).
- Edge markers loading more at the same time as the user scrolls, and wrap-around at the ends of a category.
- Keyboard stepping (`step`) while loads are in flight.

Found so far: a back-load landing mid-fling left the browser's pending snap point at its old pixel offset, which then held a card from the new batch (20 cards off). Fix: back batches are held until scrolling stops, then inserted with the position correction. Forward batches are held the same way (added 2026-12-09 after a trace showed a 5-card reversal right after a forward insert). `feed-view.js` still logs `Card jump?` warnings with an event trace. Still unverified suspects from the review: forward inserts while on the end marker, `scrollToCurrent` racing with loads or the slide-in, repeated smooth `step()`.

## 15. Card presentation (built 2026-12-08 and 2026-12-09)
Everything here runs on the card that is "active": at least 60% on screen (the same threshold that sets the feed's current card). It is a visual layer only; it does not change which card is current.

**15.1 Ken Burns.** Photos on the active card zoom and pan slowly (14 s each way, alternating). Cards alternate by title between zooming in (scale 1.1 to 1.35) and pulling back (1.35 to 1.1), each with its own pan direction and size (a few percent), within the spare image the zoom gives so no edges show. Photos rest in the animation's first-frame pose, so starting it does not make them jump. A card that scrolls out keeps its animation for 0.7 s before it is reset, so it doesn't jump while leaving. Holding the mouse button or a finger down on the feed freezes the zoom (and pauses captions and the slideshow). Photos ignore touch (`pointer-events: none`, no touch callout), which also stops Safari's long-press photo menu. Off with `prefers-reduced-motion`.

**15.2 The slideshow (more photos, GIFs and clips).** After a card has been active for 0.6 s, call F lists the files on the page (up to 50) with their sizes, types and, for videos, their transcodes. The slideshow is the card's lead image (always first) plus up to 6 more slides, **preferring motion**: first **video clips** (a muted, looping, inline transcode: mp4 where the browser plays it, else WebM, at most 720 px wide; they only load once shown), then **animated GIFs** (the file itself, up to 8 MB, so it animates), then the **largest still images** by pixel count. Clips and GIFs must be at least 240 px wide; still images at least 48 x 48 px (photos under 500 px wide are shown small, not stretched: slideshow.js), in any format, apart from the icon blocklist (15.7). (48 x 48 is a judgement call, lowered from 100 x 100 on 2026-12-13 so small logos and low-resolution photos are used: it only stops the tiniest icons, and the blocklist stops the rest; low-resolution photos are shown whole at no more than 1.5x over a blurred copy of themselves.) Clips get no zoom (they move by themselves). Slides cross-fade every 7 s (0.9 s fade); the outgoing slide keeps zooming while it fades. Landscape and square photos (wider than 0.9:1) are shown whole over a blurred, darkened, enlarged copy of themselves, with a gentler zoom (1.0 to 1.18, drifting up and down only, so the sides never show a gap), instead of being cropped hard; portrait ones fill the card. The cycling pauses while held, and while an article or the panel covers the card. Leaving the card resets it to its lead image. (Tried 2026-12-09 and dropped: video-style cuts timed to captions, random transitions, double-tap to save.)

**15.3 Captions.** After 0.6 s on a card, call E gets the page intro; the first 4 whole sentences (abbreviations such as "Dr." and "U.S." are not sentence ends) are split into captions of up to about 56 characters (two to three lines, 20 px bold), breaking after commas and full stops once past 30 characters. A caption shown whole stays up for the time word-by-word mode would take to show it, so a line lasts as long either way: the pauses of all its words except the last (at the middle of their random range), plus the 0.4 s hold and the punctuation pause after the last word (no fixed minimum). They sit low on the card on a solid background in a palette colour, higher or lower per card: centred 10–30% of the way up from the top of the category bar (percent of the space above the bar), the same for cards with and without an image. The last caption is "(click to read more)", or "(tap to read more)" on touch devices; after a 1.2 s blank the captions loop until the card changes. About three cards in five show captions word by word: all the words are laid out hidden and appear one at a time, with each word's pause proportional to its length (about 70 ms plus 48 ms per letter, at most 800 ms, then all timings below slowed by 10%: `PACE` in `src/captions.js`; the figures in this paragraph are the base values), varied by about 20% either way (the variation is fixed by the page title and the word's place, so a page always reads at the same pace), plus a slight extra pause after punctuation (150 ms after a comma, semicolon, colon or dash; 250 ms after a full stop, question mark, exclamation mark or ellipsis); the finished caption stays 0.4 s after its last word appears, plus the same punctuation pause if the caption ends in punctuation, then the next one starts. Word by word has two looks, chosen from the title (its own hash, `word-look`, half each; `data-word-look`): **boxes**, where each word brings its own box as it appears, and **lines**, where the caption's boxes (one per line, as for a whole caption) are all on screen from the start and each word's text appears in them in turn, on the same timing. Outlined cards have no boxes and keep their own look. `?words=lines` or `?words=boxes` (before the `#`, or tacked onto a permanent link) forces word-by-word captions in that look on every card. The prompt always appears whole. One card in four (chosen from the title, independently of the other traits) has **outlined letters** instead of a box: no background, the letters in the caption tone with a heavy black outline (`-webkit-text-stroke` 5 px with `paint-order: stroke fill`, so the stroke sits outside the letter) and, for whole captions, a progress bar in the letters themselves: they start in a duller shade of the tone and the full tone is revealed over them from left to right, as one block, over the time the caption stays on screen. Captions shown whole (the other two in five, and the prompt) fill like a progress bar in their background: the box starts in a duller shade of its tone and the full tone sweeps across it from left to right, on every line at once, over exactly the time the caption stays on screen. The text stays at full strength throughout. Under reduced motion the box is simply full. Captions pause while held, and while an article or the panel is open.

**15.4 Palette.** Five tones: Banana Cream `#FFE74C` (black text), Bubblegum Pink `#FF5964` (white), White `#FFFFFF` (black), Mint Glow `#6BF178` (black), Cool Sky `#35A7FF` (white). Each also has two deep shades for the category bar. A card's tone comes from its title. Every trait that varies per card (tone, caption tone, whole or word by word, caption height, zoom direction and style) is chosen from the title alone, each by its own hash (`src/look.js`: a 53-bit string hash of the trait's name plus the title), so the same page always looks the same and the traits are independent of one another (checked on 20,000 titles: tones even at 20% each; 60% word by word within every tone). The category bar's tone is chosen the same way from the category's label. Cards without an image get a diagonal blend of three palette colours that drifts slowly (18 s), with dark text. Captions use a different tone from the card's own.

**15.5 Category bar.** A full-width bar at the bottom of the screen: 55 px plus the larger of 8 px and the bottom safe-area inset (about 63 px on a desktop, taller with a home indicator), 18 px text that wraps to two lines (a longer name is clamped at two), always in place over the cards. At its right, search and the dice sit side by side, each a 44 px rounded square (12 px corners) with a light outline and a faint fill. The ▲ ▼ buttons (previous and next *page*, so they are not confused with the bar's category controls) float over the photo at the lower right, 12 px above the bar and 12 px from the edge, as one translucent dark pill with a blur and the same outline. On cards with an image the title and description are at the top (over a dark gradient, clear of the buttons on the right); cards without an image keep theirs centred. The bar's tone is chosen from the category name only, so it is the same on every card and every visit (two categories can share a tone). Deep gradient background, white text, and a 3 px underline in the tone's bright colour. Search and saved feeds use their own label for the tone. The arrows scroll to the neighbouring card's exact position (not a screen height from the current scroll, which would land off a card after a mid-swipe tap).

**15.6 Layout rules (2026-12-12).** Every control (buttons, the search field, list rows, disclosure rows) is at least 44 × 44 px (`--hit`); spacing is in steps of 4 px; controls that float over a card keep a 12 px inset from the screen edge (`--inset`), so the star, details button, page arrows and dice share one right edge (the star and details button are rounded squares like the bar's buttons: 44 px, 12 px corners, a faint white fill with a thin outline, 8 px apart, and the same pressed feedback), and the bar's name starts at the same 24 px as the card's text. Double-tap zoom is off: `touch-action: manipulation` on the page and the bar buttons, and a touch handler that swallows the second tap of a quick double tap anywhere but on a control (untested on a real iPhone).

**15.7 Photos that are not photos.** Wikipedia's banner and portal icons (Question book, Ambox, padlocks, Nuvola, Crystal Clear, `Symbol … class` page coins, Foodlogo, sister-project logos and others) are listed by file name in `BOILERPLATE_FILES` (`src/wiki.js`) and never used as a lead image, a borrowed photo or a slide. The list is kept by hand: each new portal logo that slips through gets one more pattern. Counting how many pages use a file (a file on thousands of pages is an icon) was done once, offline, on 2026-12-12 (`scripts/icon-census.mjs`: 780 pages sampled from the default sources, 85 calls), to confirm the existing patterns (every file they caught was a real icon) and add about 65 more files (WikiProject and portal icons, kit parts, continent maps, a few navbox images). `Flag of …` files are blocked unless the page's title mentions a flag (`isBoilerplateFile(name, pageTitle)`), because infoboxes use them as decoration but a flag article should keep its own pictures; the title is remembered per page in `src/wiki.js`. Files that looked like real pictures but repeat (Socrates.png, Cyclone Catarina, Rubik's cube v3, The Blue Marble, some single-category navbox images) were left alone at first; the second census (2026-12-14, 869 pages) added the clip-art and template-driven ones, and page usage (`list=imageusage`) was used to tell templates from real illustrations.

**Stub icons (2026-12-15).** A page's stub box ("This article is a stub") is hidden in the article view (`.metadata`), but its picture is among the page's files, so it leaked into slideshows (the painting stub shows Fragonard's *The Bolt*). Done offline, with no runtime lookups: `scripts/stub-icon-census.mjs` lists every template that transcludes `Template:Asbox` (42,045) and the files each lists (1,139 calls, 10,290 distinct files), and `scripts/make-stub-icons.mjs` writes `src/stub-icons.js` (no network): `STUB_ICONS`, 447 generic symbols (drawings on 5+ stub templates, rasters on 20+), blocked everywhere via `isBoilerplateFile`; and `STUB_PICTURES` (4,501), the other drawings stub templates show (a stub's own small symbol, such as the strategy-game controller) and the 59 famous paintings the painting stubs show (*The Bolt*, *Starry Night*, *Mona Lisa* ...). These can be real pictures (the paintings are often the lead of their own article), so only slideshows and borrowed photos skip them (`isStubPicture` in `buildSlides`), never a card's own main image. The ~4,000 single-template photos (species, buildings, ...) are left alone. The main image the API supplies for a card is now checked against `isBoilerplateFile` too (`toCard`): before, only slides and borrowed photos were. Stub templates created after the crawl are not covered: rerun the two scripts to refresh. A consequence: those famous paintings no longer appear as extra slides on related pages (e.g. *Starry Night* on a Van Gogh article).

## 16. Saved pages (built 2026-12-09; saved categories removed)
- Stored in this browser's `localStorage` (key `wiki-cards-saved`): saved pages (id, title, description, image, date), newest first. No account or sync.
- A ☆/★ button on every card (top right) and in the article header saves or unsaves the page. All buttons update together. Saving from the article fetches the page's card data (call B) so it has an image and description.
- The panel (section 11) opens the saved pages.
- Saved pages open as a feed ("Saved pages"): starts at the most recently saved page and goes through them newest to oldest, then loops back to the newest (scrolling up from the newest goes to the oldest). Nothing is fetched; the list is local. It opens as a new column.
- Unsaving a card from inside the saved pages feed asks for confirmation, then removes every copy of the page from the feed at once (an empty feed shows "No saved pages left"). Unsaving anywhere else needs no confirmation and removes nothing.

## 17. Article reading layout (built 2026-12-09)
- **Open on Wikipedia:** an ↗ button in the article header (before ☆ and ×) links to `en.wikipedia.org/wiki/<title>` for the article shown. It opens in a new tab (`noopener`) and follows the sheet when you follow links inside it.
- Notices are removed: hatnotes, maintenance banners, short-description lines, the contents box.
- The infobox and other side tables (infobox, sidebar, vertical navbox) are moved below the first paragraph and put in a "Quick facts" box that starts expanded (the reader can fold it).
- Body text is serif, 18 px, line height 1.7, in a column about 38 rem wide, with tables and the Quick facts box in the sans-serif UI font.
- Colours stay Wikipedia-like (white or dark page, blue links); the palette is deliberately not used in the article sheet. Collapsible sections are not planned.

## 18. Open items and follow-ups (as of the end of 2026-12-15)

**TODO**
1. **Pile-up guard for other feed starts**: only the dice are guarded (one roll at a time, section 19). Hammering a category in the details menu, a subcategory in the bar, a search result or an article link can still start several loads and history entries.
2. **Source mix**: all 39 sources weigh 1, so each themed category is as likely as Good articles (45,590 pages); small ones repeat quickly. Consider weights (or a floor on category size) if the dice feel samey. More candidates are in `data/category-ideas.md`.
3. **hole.wiki**: DNS and HTTPS are done. Pull before the next push (GitHub may have added a `CNAME` file on the branch).
4. **"Card jump?" (diagnosed 2026-12-13, fix written, not yet confirmed on a device).** The log showed the reader scrolled down to the fwd "Loading…" edge (scrollTop 1420, the edge's top), a batch of 20 arrived deferred until the scroll stopped, and the view then sat at 29820: exactly the edge's new position after 20 cards were inserted before it. The browser is scroll-snapped to the edge element and re-snaps to it when the layout changes, so the reader jumps a whole batch (card 1 to card 41) instead of moving to the next card. The same can happen at the back edge. Fix in `insertFwd` and `insertBack` (`src/feed-view.js`): if the reader is past the halfway point of the edge, set `scrollTop` to the first new card (fwd) or the card just above the old first one (back); a `landed` entry shows in the trace. To confirm: open a category from the details button, scroll to "Loading…" and wait; you should land on the next card, and "Card jump?" should not appear.
5. **Written 2026-12-15, not yet confirmed on a device:** the double-tap fix in the photo viewer; back/forward closing the viewer; the stub icon on the Subtrade card and in its slideshow (`d82ede1`); the look menu's looks and fonts; the card's star and details buttons (outlined squares, bulleted-list icon, no badge).
6. **Stub templates created after the crawl** are not covered: rerun `scripts/stub-icon-census.mjs` then `scripts/make-stub-icons.mjs` now and then.
7. **Section links** like `/wiki/Foo#History` open at the top of the article instead of the section.
8. **Tried and dropped 2026-12-15:** a slot-machine dial for the dice roll (not kept; no code remains).

**Decided, no longer open**
- 2026-12-13: everything built on 2026-12-12 and 2026-12-13 (photo viewer, subcategory list, photo-card titles, search changes) has been tested on a device, and the six new categories load. Search results stay in relevance order (not shuffled). The triangle after the category name is the cue for subcategories (the pill, chips and sheet ideas are dropped). No subcategories are added as sources for now. Sticky hover on touch is fine as it is. The Beats of Rage scales icon no longer shows, so no further file names are needed for it.
- 2026-12-13: every way into a category is in random order, starting on the page asked for, except the saved pages feed (its own order) and search (relevance). A subcategory picked from the bar opens as a new column (Back returns to the parent). The subcategory list is alphabetical and shows only subcategories with pages of their own. A search with no results is reported under the search box, not as a page. Photo cards pick one of five title looks from the title (the original on two slots in six).
- 2026-12-12: the app has been tested on a real iPhone throughout. Pushing is done by hand as needed. Cache-busting is not built: clear the browser cache after changes. Caption quality, the keyboard review, the UX-consult leftovers (coach mark, "Now in" chip, friendlier loading states, focus rings, VoiceOver captions) and a rotation lock (not possible on iOS Safari) are dropped. The `Card jump?` trace in `feed-view.js` stays for now. The icon blocklist (15.7) is kept up by hand, with no page-count signal.
- **Palette use** is limited to cards, captions, the category bar and the save star; the article sheet stays Wikipedia-like on purpose.
- Rate limit and call volume: not a concern (no problems in testing); the intro-text and extra-slide calls stay as they are. (Ad hoc scripts that call Wikipedia quickly do get 429s; the starter script backs off and retries.)
- Licensing and attribution, including for extra slides: not a concern for the POC; no licence filter.
- Captions: first 4 sentences, one colour per card, word by word on three cards in five, with length-proportional pauses and punctuation pauses.
- Saved pages feed: unsaving removes the card, after confirmation. Saved categories were removed (for now).
- Buttons: on the card (right column) ☆ save and a details button (other categories, place and nearby pages); in the bottom category bar ▲ ▼ (previous and next card), search (magnifier) and the dice (random page, opens a new column; the cards go blank and the bar sweeps gray while it loads). The bar's name is plain text unless the category has subcategories with pages of their own, when it carries a small triangle and opens their list (section 20). (Since 2026-12-12 the ▲ ▼ are no longer in the bar: they float over the photo, 15.5.)
- Permanent links are hash routes (section 19); no server rewrites.
- Category pick swaps the feed in place (back goes to the previous column); search, saved pages and article links open a new column.
- Slideshow ranking stays as it is. Video-feel ideas are parked for much later and are not tracked here.
- Not wanted: collapsible article sections.
- The category-swap flicker is fixed.
- Modals (article sheet, search popover, details menu) dim the page to 60% and lock it; a tap outside only dismisses.
- Titles and descriptions sit at the top of image cards; captions sit 10–30% up from the top of the bar on every card.
- Every per-card trait is chosen from the title by its own hash (`src/look.js`), and the word-by-word pacing is fixed by the title, so a page always looks and reads the same. What stays random: the starting category and page, and the dice's starting angle.
- Tab and history-menu titles are the column's name.

**Housekeeping**
- Everything is committed; pushing to `origin/main` (GitHub Pages) is done by hand as needed.
- `README.md` describes the current behaviour and files.

## 19. Permanent links (built 2026-12-09)
The address bar holds a hash route (hashes, so no server rewrites are needed on any host) that follows the card on screen. Code: `src/route.js`, wired in `app.js`.

| What | Route |
|---|---|
| A page in a category | `#/cat/{category}/{page}` (names changed 2026-12-13: the underscore forms and the bare `#/{category}/{page}` no longer open) |
| A category (random start) | `#/cat/{category}` |
| A page with no category or list given | `#/page/{page}`: opens in one of the page's own categories and the address bar becomes `#/cat/…`; if it has none it stays `#/page/{page}` |
| Search results | `#/search/{query}` |
| Saved pages (this browser only) | `#/saved` |
| An editorial list | `#/list/{id}/{page}` (`{page}` optional) |

- Names use underscores for spaces and drop the `Category:` prefix; other characters are percent-encoded (a `/` inside a title becomes `%2F`). The route words (`cat`, `page`, `search`, `list`, `saved`) are the first segment only, so they never clash with a category or page name. Anything that is not one of these forms opens a random source.
- The URL follows the current card with `history.replaceState` (no extra history entries; new columns still push entries as before). The tab title is the column's name (the category, "Search: …", "Saved pages"; the page title for a page shown alone), which is also what the browser's back/forward menu lists. The article sheet and the panel are not in the URL.
- Opening a link (first load, or editing the hash in the address bar): `cat/{category}/{page}` opens that category positioned at the page (the locate step of 5.4); if the page isn't found there it opens in one of its own categories; if the page doesn't exist the category opens at a random page; if the category is unknown or empty, a random starter category opens. In every fallback the address bar is rewritten to the page actually shown. Search and saved links open as that feed; if they fail, a random starter opens.
- **Dice button** (at the right end of the category bar; an outline cube that turns slowly in 3D, three faces showing at a time, opposite faces adding up to 7; it speeds up smoothly while the mouse is over it (or it has keyboard focus) and eases back down when the mouse leaves, never jumping; still under reduced motion): opens a fresh random start as a new column, as if the app had loaded with no hash. It doesn't slide: the old cards, their captions and the category name go blank at once (the buttons in the bar stay) and the bar turns to a gray gradient that drifts like the cards' backgrounds, but faster (2.4 s a pass, gentle grays), until the new feed fades in while the new feed loads, then it fades in (the history entry is still a new column, so back returns). Back returns to the previous column.
- Only the column on screen is in the URL: reloading or sharing restores that column, not the back stack. Category membership and order change over time, so a link means "this category, near this page".

## 20. Photo viewer, subcategories and photo-card titles (built 2026-12-12 and 2026-12-13)

**20.1 Photo viewer** (`src/photo-viewer.js`). Tapping a photo in the article sheet opens a full-screen black viewer over everything. Eligible photos: an `<img>` in the sanitized article HTML whose `src` is an upload.wikimedia.org (or thumb.wikimedia.org) thumbnail or an unscaled file ("…thumbnail_unscaled", small non-free images), shown at least 24 px wide, with a file name not on the icon blocklist (15.7, flag rule included, using the page title). **No API calls**: the article HTML carries `data-file-width/height` and the thumbnail URL, so the other sizes are URL rewrites (thumbnails exist only at widths 500, 960, 1280, 1920, 3840; never wider than the file, then the original; GIFs and unscaled files use the original). Paging is native: the photos are slides in a horizontal scroll-snap strip (momentum, edge resistance, touchpad two-finger swipes come from the browser); each slide is its own scroll box, so a zoomed photo pans natively. Ours: pinch (touch events; scrolling is frozen while two fingers are down), double-tap or double-click (2.5x), ctrl+wheel (touchpad pinch), `+ - 0`, swipe down to close (unzoomed, touch), tap beside the photo, Esc or the round close button, mouse drag to pan when zoomed, previous/next buttons for a mouse (the card pager's look, shown on hover). Loading: thumbnails two slides either side, a decoded mid-size version for the current photo and its neighbours, the original only past about 1,200 device pixels of zoom. The browser's back and forward swipe is blocked past the first and last photo (wheel events swallowed, `overscroll-behavior`). The viewer is not a history entry. Captions come from the figure's `figcaption`. Browser back or forward (buttons, edge swipe, touchpad swipe) while it is open only closes it: the history position is put back (`history.go`), so the feed beneath does not move and the forward history is kept; the viewer has no history entry of its own.

**20.2 Subcategories** (`subcategories()` in `src/wiki.js`, the bar in `src/feed-view.js`, the list in `src/category-menu.js`). Once a category feed is mounted, one cached call lists its subcategories (`list=categorymembers&cmtype=subcat`, then `prop=categoryinfo` for the sizes); hidden categories and ones with no pages of their own are dropped, the rest are sorted alphabetically by name. If any remain the bar's name gets a filled triangle (up when closed, down while the list is open) and becomes a button. Tapping it shows "Sub-Categories" above the bar with each name and its page count; picking one opens it as a **new column** (random start, like the dice), so Back returns to the parent. A subcategory that only holds further subcategories is not listed (it would have no pages to show).

**20.3 Photo-card titles** (`data-heading` on image cards, styles.css). One of five looks, chosen from the title (its own hash, `photo-heading`): classic (the original serif, two slots of six), poster, stacked words, marker (half-height stripe in a darkened caption tone under white letters, the description on a tilted dark label) and index (a ruled line above the description). All stay at the top over the dark gradient. A card whose photo fails falls back to the text-only looks; a text-only card that later adopts a photo keeps its text-only look. `?heading=name` forces one.

**20.4 Search.** The search runs before the new column opens. No results (or a failed lookup) is shown under the search box and the panel stays open; while it runs the Search button shows a spinner. A column that fails to load for another reason hides the page arrows and leaves search and the dice working; Retry is shown only for errors worth retrying.

## 21. The look menu (built 2026-12-15)

A sliders button in the category bar (left of search and the dice) opens a compact panel in the middle band of the screen (`src/look-menu.js`), between the title at the top and the captions low down, so both stay visible. Its scrim is clear, every choice applies at once, and one tab shows at a time (Look, Captions, Title, More). Chips sit on a fixed grid with fixed labels, so nothing resizes or moves when one is chosen. A tap outside or Esc closes it, and it closes on any navigation. Settings are kept in this browser (`localStorage`, key `wiki-cards-look`, `src/look-settings.js`) and applied on load.

- **Look** (colours, ink and fonts together; each button shows its name in its own font, and the five colour dots): Default (banana, bubblegum, white, mint, sky), Cabinet (dark academia: oxblood, bronze, forest, indigo, plum, light ink, a book serif), View-Master (saturated 1950s tones, geometric sans), Split-flap (near-black and amber, monospace) and Polaroid (soft pastels, handwriting). A look redefines the five `--pal-N-*` tones under `html[data-theme="…"]` in styles.css (text colour by contrast, at least 4.5:1), sets `--ink` for text-only cards (light on the dark looks) and the card-title and caption fonts `--look-title` and `--look-caption`. The article sheet keeps its own fonts and colours.
- **Captions** and **Title** (the card on screen, remembered by page title until the page is closed): Captions are Auto, Whole, Words, Word lines or Outlined; Title is Auto, Classic (photo cards only), Poster, Index, Stacked or Marker (text-only cards map these to their four numbered styles). The note above the chips says what Auto currently is.
- **More:** caption speed (Faster 0.9, Normal 1.1, Slower 1.4; `pace` in `src/captions.js`), photos Moving or Still (`html[data-motion]`), captions On or Off.

## Appendix A: later (not POC)
Kept from the original brief for the offline / top-1M phase; unverified:
- Popularity: pageviews top endpoint gives only 1,000 per day or month. For 1M, use monthly `pageview_complete` dumps; credit redirect views to the target via the `redirect` table.
- Dumps (`dumps.wikimedia.org/enwiki/latest/`), approx compressed: categorylinks 2.4 GiB, page 2.2 GiB, page_props 429 MiB, category 33 MiB. `categorylinks` now references `linktarget` (`cl_target_id`); size unknown.
- `page_props`: `wikibase-shortdesc`; use `page_image` (not `page_image_free`), matching the any-licence decision. Filenames are not URLs.
- Do not use the image dump (licensing, size). Kiwix ZIM bundles are packaged pages, not data tables.
- Avoid `api.wikimedia.org` routes (being deprecated from H2 2026).
