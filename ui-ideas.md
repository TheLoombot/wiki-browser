# Skeuomorphic UI ideas (2026-12-16)

Brainstormed by three independent design consultations (devices and players; collections and archives; play, toys and tactile controls), then merged. Nothing here is built. Rule shared by all of them: the Wikipedia photo stays the hero, the chrome is a frame, a mat or an edge (about 25% of the screen at most), and everything respects `prefers-reduced-motion`.

Effort: S = a day or less, M = a few days, L = a week or more. Fun is the consultants' 1-5.

## A. Whole-app skins (change how the feed feels)

| # | Idea | Core metaphor | Fun / effort |
|---|---|---|---|
| A1 | **Curiosity Cabinet** | Each card is a glass-topped specimen drawer that slides out; stars pin specimens into *your* cabinet; empty slots show dotted outlines | 5 / M |
| A2 | **Channel-surf CRT** | Swipe = channel knob with detents and a burst of static between cards; dice = "scan" through snow; captions = closed captions; article = teletext | 5 / M |
| A3 | **Carousel Projector** | Card is a slide dropped into the gate and thrown on a dim wall; swipe = slide-change lever, clunk and white flash; lens-focus blur-in | 4 / M |
| A4 | **View-Master Reel Room** | Category = a cardboard reel; swipe = lever that turns the reel one frame; 7 windows light up as progress; star punches a hole in the reel | 4 / M |
| A5 | **Library Card Catalogue** | Pages are index cards in an oak drawer; star = inked "date due" stamp (readable history); neighbours = index tabs | 4 / S-M |
| A6 | **Light Table / Contact Sheet** | Vertical film strip with sprocket holes; star = red grease-pencil circle; progress = frame counter; loupe in the photo viewer | 4 / S-M |
| A7 | **Vinyl Jukebox** | Card is a 45 on the platter; tonearm tracks the loop; the record label shows the real track and artist | 4 / M |
| A8 | **Field Notebook / Herbarium** | Page curl between cards; star presses the page into a bound volume; captions appear as ink | 4 / M-L |
| A9 | **Passport and Luggage Tag** | Category = country; star = a wonky inked stamp with date and category; dice = departures board | 4 / S-M |
| A10 | **Trading Card Binder** | Star collects the card into a binder with tilt-reactive foil and "rarity"; dice = tearing a booster pack | 5 / M |
| A11 | **Departures Board** | Title and caption are a split-flap board; every character flips on swipe; deepens the existing Split-flap look | 4 / M |
| A12 | Transistor radio tuner, Super 8 editing desk, microfiche reader | Dial, film strip, glass platen | 2-3 / S-M |

## B. The dice roll as an event (drop-in, no layout change)

| # | Idea | What happens | Fun / effort |
|---|---|---|---|
| B1 | **Claw Machine** | Card shrinks into a cabinet; claw swings, drops, grabs a capsule that pops open into the new card; 1 in 10 near-miss | 5 / M |
| B2 | **Slot Lever** | Pull a lever (elastic drag, ratchet tick); category / page / letter reels stop one by one; "hold" keeps the category and re-rolls the page | 5 / M |
| B3 | **Pinball Plunger** | Pull-back force sets speed; scripted ball bounces off bumpers labelled with real categories and drains into the result | 5 / M-L |
| B4 | **Magic 8-Ball Shake** | Shake the phone (opt-in, iOS permission) or tap; destination floats up in a blue window | 4 / S-M |
| B5 | **Scratch-off / Polaroid develop** | New card arrives as foil you scratch (auto after 2 s) or a Polaroid that develops from white | 4 / S-M |
| B6 | **Rube Goldberg marble run** | Random contraption per roll (ramp, seesaw, bell); rare easter-egg modules | 4 / L |
| B7 | **Wax-sealed envelope / camera shutter / departures flip** | Smaller one-gesture variants | 3-4 / S |

## C. The collection (what a star becomes)

All three consultants converged on this: saving should drop things into one *place you visit*, with visible gaps ("14 of 40 in Handheld game consoles"), tactile traces of when you saved (stamp dates, wear), and a share action that renders the board or cabinet as an image.
- **Polaroid corkboard**: starring flicks a Polaroid onto a cork board with tape, tilt and swaying string; rearrangeable; connect two with red string. (Bolder first prototype of the collections consultant.)
- **Cabinet of pinned specimens**, **passport of stamps**, **stamp-and-coin album** (perforated mount and postmark), **binder pages**: the same idea in other materials.

## D. Small toy-like additions (any skin, each S)

- Clicky metal toggle for mute; sprung with a tick.
- Tiny Web Audio "tick" and `navigator.vibrate(8)` (Android only; iOS Safari has none) on each card snap.
- Hold the dice to charge it; release strength sets the spin.
- Tilt parallax on title and captions (DeviceOrientation, a few px; needs an opt-in on iOS).
- Flip-dot or split-flap scramble on the category name when it changes.
- Long-press the star to "stamp" it with an inked wobble.
- Cassette strip for the music line: spool size = loop progress, handwritten label = credit, piano-key mute with real depth, VU needle from an AnalyserNode (the Web Audio chain already exists).
- Pull-cord on the article sheet, ribbon bookmarks for the column stack, wax-seal star.
- LED marquee bulbs lighting left to right as the loop progress bar.
- Article sheet as an encyclopedia volume with a ribbon (drop-in for any skin).

## E. Combinations the consultants liked

1. **Slot lever (B2) + cassette strip (D) + Polaroid develop (B5)**: lever for the roll, cassette for the gauge and music, develop effect to soften every new card.
2. **Cabinet (A1) + Card Catalogue (A5)**: the drawer is the feed, the card is the article.
3. **Polaroid corkboard (C) + Passport (A9)**: the board holds passport-stamped photos; the dice is a departures board.
4. **CRT (A2) + radio (A12)**: both tuners, so one static-noise engine serves both.
5. **Binder (A10) + stamp album**: the binder as the collection view under any skin.

## F. Risks to remember

- Heavy textures hurt scroll performance: one static texture layer, animate only transform and opacity.
- Darkness (projector, CRT scanlines) hurts photo fidelity and readability: keep scanlines at 8-10% and offer a bright toggle.
- Roll animations get tedious: always allow a skip tap, and a fast mode after the first few uses.
- Gyro and shake need iOS permission prompts and a button fallback for desktop.
- Horizontal gestures (radio dial) can clash with existing swipes.
- Constant flicker is an accessibility problem; respect reduced motion.

## G. Suggested first prototypes (cheap, high learning)

1. **Dice-roll experiment (B1 or B2)** as one SVG/CSS overlay: tests how much people enjoy a theatrical roll without touching layout.
2. **Star-to-corkboard (C)**: tests whether a personal, tactile collection makes the app feel alive.
3. **CRT or Cabinet as a new "Look"** (A2 or A1): one CSS class plus a little canvas, easy to compare with the current look from the Look menu.
