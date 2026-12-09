# Wiki Cards POC: spec

Status: draft v5 (2026-12-08), synced to the build. Items marked **[verify]** are untested; **[default]** are tunable values chosen by the spec, not by research; **[open]** need a decision.

## 1. Summary
A static web app (no backend) that shows English Wikipedia articles as full-screen cards. The user scrolls vertically (TikTok style) through the articles in one category. Tapping a card opens the full article in a modal; tapping an article link there opens that article as a card in a new feed. The browser calls the MediaWiki Action API directly.

## 1a. Config
All **[default]** values (batch 20, prefetch 5, 500 cards per direction, fallback scan 4 x 500, max 3 categories tried, cache 3600 s, 429 backoff, max 5 retries, image widths, 20 feeds in back stack) and `ALLOW_NONFREE_IMAGES` live in one config object, to tune after measuring 429s. Defaults accepted by the user.

## 2. Scope

**In scope (POC)**
- Card with an image: image + title only. Card with no image: title + short description (fallback: first sentence). Nothing on the card is a link or interactive; the whole card is one tap target.
- Article view: tapping a card opens the full article in a modal over the card (5.5).
- Vertical scroll to the next or previous member page of the current category.
- First load: random category from a hardcoded list of 10, random start page.
- Operation "open article P in feed" (5.4), triggered by tapping an internal article link in the article view.
- Back stack: return to the previous feed after following a link (5.6).

**Out of scope (POC)**
- Backend, proxy, OAuth, accounts.
- Subcategories (only pages are shown).
- Showing categories on the card.
- Offline data, top-1M articles, pageviews ranking (see Appendix A).
- Search.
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
- With image: image fills the card, title over it. No description shown.
- No image: title and description (or fallback first sentence) fill the card. If neither exists, title only.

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

### 5.2 Feed model
- The feed is an ordered list of loaded cards around the current card, for one category.
- Next: call A with `dir=asc` starting at the last loaded card's sort key. Previous: call A with `dir=desc` from the first loaded card's key, then reverse that batch.
- The start key may be inclusive **[verify]**: dedupe by pageid.
- Prefetch when the user is within 5 cards of either edge **[default]**.
- Load at most 500 cards in each direction from the start card **[default]**. Past that, show "end of feed".
- End of category in a direction: wrap around to the other end and keep loading (the same page can then appear again). This includes a one-page category, which repeats its one card.

### 5.3 First load
1. Pick a random category from the list in section 7.
2. Pick a random prefix S: one letter A–Z **[default]**.
3. Call A with `gcmstartsortkeyprefix=S&gcmdir=asc`. If the result is empty (prefix past the end), call again with no start, from the beginning.
4. Pick a random card from that batch as the current card. Cards before it in the batch are its previous cards; then load more in both directions as in 5.2.

### 5.4 Open article P in feed (from a link in the article view)
1. Call B for P. Resolve redirects; P becomes the target title.
2. Pick a random category C from P's visible categories (any size).
3. Take P's sort key K for C from call B's `sortkey`. It is per category: pages can override it per category, so never reuse another category's key.
4. Load neighbours: call A with `gcmstarthexsortkey=K`, once `asc` and once `desc`. Remove P from both results.
5. Ties: several pages can share K. Order ties by pageid. **[verify]** whether a hand-built `gcmcontinue=page|K|<pageid>` gives an exact position.
6. Fallback if K is missing or P is not found: scan C from the start in batches of 500 (`list=categorymembers`), at most 4 calls (2,000 members) **[default]**. If still not found, pick another of P's categories at random. Try at most 3 categories in total **[default]**, then show P alone.
7. P has no visible categories, or was not found in the categories tried: show P alone. Scrolling either way repeats its card, like a one-page category (the same wrap-around rule as 5.2).

### 5.5 Article view (modal)
- Tap anywhere on a card: open the full article as a sheet over the card (see section 12: a bottom sheet, card strip visible above it).
- **D. Article HTML**: `action=parse&page=P&redirects=1&prop=text|displaytitle&disableeditsection=1&disabletoc=1` (plus the standard params and `maxage`). One call per article. Response size is large for big articles (914 KB of HTML for "Albert Einstein", before compression), so expect a visible loading state on slow connections. CORS and the link format are verified.
- Render the returned HTML in the modal after sanitizing it (e.g. DOMPurify). Add minimal local CSS (images, tables, infobox width). No Wikipedia scripts.
- Show a loading state while D runs; on error, show the message and a retry button inside the modal.
- Dismiss: ×, Esc, tap the card strip above the sheet, or drag the sheet down (touch); returns to the same card, feed unchanged.
- Link clicks are intercepted:
  - Internal article link (`href="/wiki/Title"`, no namespace prefix, not a red link with class `new`): close the modal and run 5.4 for that title. This starts a new feed in a random category of that page.
  - Same-page anchor (`#...`, e.g. footnotes): scroll within the modal.
  - Red links, other namespaces (File:, Category:, Help:, etc.) and external links: do nothing. Style them as plain text.

### 5.6 Back stack
- Following a link pushes the current feed (category, loaded cards, current card) onto a stack and adds a browser history entry (`history.pushState`).
- Browser back (or an in-app back control) restores the previous feed at the card the user left, from memory. No new calls.
- Browser back while the article modal is open closes the modal (the modal also gets a history entry) **[default]**.
- Keep at most 20 feeds in the stack; drop the oldest beyond that **[default]**.

## 6. Request budget (per user)
- First load: about 1–2 calls. Each new batch of 20 cards: 1 call, plus 1 for the extract fallback if needed. No per-card calls.
- About 1–2 calls per 20 cards, so scrolling alone stays far under 200/hour **[my inference]**.
- Each article opened (call D): 1 call. Each link followed (5.4): call B + 2 neighbour calls, so 3 calls; up to about 15 in the worst fallback case.
- Reading articles and following links, not scrolling, is now the main use of the limit.

## 7. Starting categories
Accepted as proposed, then checked with `checks.html` on 2026-12-08: "Capitals in Europe" does not exist (replaced by "Capital cities in Europe", 52 pages) and "Cocktails" has only 2 direct pages (replaced by "Cocktails with gin", 85 pages). Page counts are direct pages only; subcategories are not shown. "Volcanoes of Japan" has just 7 pages and loops quickly; swap it if that feels thin.
1. Category:Nobel laureates in Physics
2. Category:French Impressionist painters
3. Category:Volcanoes of Japan
4. Category:Capital cities in Europe
5. Category:Chemical elements
6. Category:Programming languages
7. Category:Jazz standards
8. Category:Cocktails with gin
9. Category:Board games
10. Category:Dinosaur genera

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
- [ ] Shape and ordering of the call A response (generator + props).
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

## 11. Explore panel and swipe back (built 2026-12-08)
**Swipe back and forward (drag right / left)**
- Horizontal drags behave like swiping between cards vertically: the screens sit side by side and move together, 1:1 with the finger, with no parallax, shadow or dimming. They snap on release (a quick flick, or past halfway, commits).
- The feeds form a strip: dragging left goes forward to a feed you backed out of (same as browser forward). Those feeds are kept in memory until a new history entry is pushed (opening an article or the panel, or following a link), which discards them, as the browser's forward history is. With no next feed, a left drag nudges the content up to 24 px and it springs back.
- Equivalents: ← key forward, → key back.
- With no overlay open, dragging right moves the current feed off to the right and the previous feed in from the left. Releasing past halfway goes back one feed (same as browser back, 5.6); otherwise it springs back.
- On the first feed (nothing to go back to): nothing happens.
- The trackpad swipe (two fingers) follows the system's scroll direction, like vertical scrolling, and moves the screens 1:1 with the fingers; it ends when the swipe, including its momentum, stops, then snaps the same way as a touch drag.

**Explore panel (tap the category label)**
- The category label at the top left is a button with a chevron (also on search feeds and lone-article feeds). Tapping it, or pressing `/` (which also focuses the search box), opens the panel.
- The panel drops down from the top over the card as a sheet; the card stays visible below it under a scrim. Close: tap the card below, drag the header or bottom handle up (touch), ×, Esc or browser back. The panel has its own history entry.
- Contents: a search box, and the current card's other visible categories (the current feed's category is left out), each with its page count (one `prop=categoryinfo` call; the list works without counts).
- Tapping a category opens that category's feed of page cards, positioned at the current card (the locate step of 5.4 with the chosen category instead of a random one). If the card can't be located there (beyond the scan cap), the category opens at a random position. Pushes onto the back stack like a followed link.
- Search: `list=search`, namespace 0, 20 results per batch. Results open as a card feed in result order (pushes onto the back stack). The feed starts at the first result, nothing before it ("Start of results"), and wraps to the first result after the last.

**Gesture notes**
- Horizontal movement only counts when clearly more horizontal than vertical, so vertical scrolling is unaffected. Horizontal gestures are off while the article sheet or the panel is open.
- A drag that ends over a card does not also open the article.

## 12. Future: forward navigation, label-opened panel, article sheet (discussed 2026-12-08, not built)

**Forward navigation replaces the swipe-to-open panel** (built 2026-12-08)
- The feeds form a horizontal strip: older feed, current feed, feeds you backed out of. Dragging right goes back (as now); dragging left goes forward when there is a feed to go forward to. Same side-by-side, 1:1 movement as swipe back; trackpad swipes work the same.
- Forward already exists in browser history: backing out keeps the feeds in memory until a new link is followed, which discards them (as browser forward does). The gesture mirrors swipe back and uses that history.
- With nothing to go forward to: a small rubber-band (the content nudges left a few pixels and springs back).
- Keyboard: ← becomes forward; a new key opens the panel (suggested: `/` for search).

**Panel opens from the category label** (built 2026-12-08)
- The label at the top left becomes a tappable button (with a chevron). It stays tappable on search feeds and lone-article feeds, since search lives in the panel.
- The panel drops down from the label as a sheet over the upper part of the card. Closing: tap outside, drag up, ×, Esc or browser back. Contents unchanged (search, the card's other categories with counts).
- The panel's drag-left-to-open gesture and its slide-in from the right are removed.

**Article opens as a sheet above the card** (built 2026-12-08)
- A bottom sheet with rounded top corners covers most of the screen. A strip of the card (about 8% of the height, i.e. the top of its image) stays visible above it under a light scrim. No scaling, parallax or dimming of the card beyond the scrim.
- Width matches the card column, also on wide desktop windows.
- Close: tap the strip, drag the sheet down, ×, Esc or browser back. Dragging down only moves the sheet when the article is scrolled to the top, so scrolling up never closes it. A small handle in the header hints at the drag.
- Following a link behaves as today: the sheet closes and the new feed opens.
- Horizontal gestures stay disabled while the sheet is open.

## 13. TODO: review all keyboard commands (noted 2026-12-08)
Review every key binding and make sure each works the way we want, together with the changes in section 12. Current bindings, as built:
- Feed: ↓ or `j` next card, ↑ or `k` previous card; `/` opens the panel with the search box focused; → goes back to the previous feed and ← goes forward. Enter or Space on a focused card opens the article.
- Article: Esc closes it.
- Panel: Esc closes it.
- Open questions for the review: whether Space or Page Up/Down should scroll cards; how keys behave while the search box has focus and when focus is inside the article; and whether to show a key help overlay.

## 14. TODO: landing on the wrong card while scrolling and loading (noted 2026-12-08; first fix applied, watch for recurrence)
Sometimes the feed jumps to the wrong card, seemingly when the user is scrolling while more pages are being loaded into the category (cards inserted above or below). Review the code for ways to land on the wrong card, covering at least:
- Prepending cards above the visible one (`onFeedEvent` in `feed-view.js`): the scroll-position compensation versus smooth scrolling, scroll snapping and the browser's own anchoring.
- How the current card is tracked (the IntersectionObserver at 0.6 threshold calling `setCurrent`) and how `scrollToCurrent` uses it when a feed is shown again (back, forward, sliding in).
- Edge markers loading more at the same time as the user scrolls, and wrap-around at the ends of a category.
- Keyboard stepping (`step`) while loads are in flight.

Found so far: a back-load landing mid-fling left the browser's pending snap point at its old pixel offset, which then held a card from the new batch (20 cards off). Fix: back batches are held until scrolling stops, then inserted with the position correction. `feed-view.js` still logs `Card jump?` warnings with an event trace. Still unverified suspects from the review: forward inserts while on the end marker, `scrollToCurrent` racing with loads or the slide-in, repeated smooth `step()`.

## Appendix A: later (not POC)
Kept from the original brief for the offline / top-1M phase; unverified:
- Popularity: pageviews top endpoint gives only 1,000 per day or month. For 1M, use monthly `pageview_complete` dumps; credit redirect views to the target via the `redirect` table.
- Dumps (`dumps.wikimedia.org/enwiki/latest/`), approx compressed: categorylinks 2.4 GiB, page 2.2 GiB, page_props 429 MiB, category 33 MiB. `categorylinks` now references `linktarget` (`cl_target_id`); size unknown.
- `page_props`: `wikibase-shortdesc`; use `page_image` (not `page_image_free`), matching the any-licence decision. Filenames are not URLs.
- Offline has no SQL source for the first-sentence fallback: **[open]** for that phase.
- Do not use the image dump (licensing, size). Kiwix ZIM bundles are packaged pages, not data tables.
- Avoid `api.wikimedia.org` routes (being deprecated from H2 2026).
