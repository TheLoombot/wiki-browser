// Horizontal gestures (spec sections 11, 12). The feeds form a strip, like the cards
// do vertically: dragging right brings the previous feed in from the left, dragging
// left brings the next feed (one you backed out of) in from the right. The screens
// move together, 1:1 with the finger, and snap on release. With no next feed, a left
// drag only nudges the content a few pixels and it springs back.
// Touch and mouse drags use pointer events; a two-finger trackpad swipe uses wheel
// events and behaves the same way, in the system's scroll direction, like vertical scrolling.

const DECIDE_PX = 10; // movement before we decide horizontal vs vertical
const FLICK_PX_PER_MS = 0.4;
const WHEEL_START_PX = 6; // wheel movement before a direction is chosen
const WHEEL_END_MS = 110; // quiet time that ends a trackpad swipe (momentum included)
const NUDGE_MAX_PX = 24;
const NUDGE_RESISTANCE = 0.35;

// blocked(): true while an overlay (article sheet, panel) is open.
// back, forward: { can(), start(), setProgress(p, dragging), commit(), cancel() }.
// nudge: { setPx(px, dragging), release() }.
export function attachGestures(stage, { blocked, back, forward, nudge }) {
  const slides = { back, forward };
  const width = () => stage.clientWidth || 1;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  // Which gesture does a horizontal movement in this direction (+ is rightwards) start?
  function modeFor(rightwards) {
    if (blocked()) return null;
    if (rightwards) return back.can() ? 'back' : null;
    return forward.can() ? 'forward' : 'nudge';
  }

  // dx: rightwards movement in px.
  function progressFor(mode, dx) {
    return clamp01((mode === 'back' ? dx : -dx) / width());
  }

  function begin(mode) {
    if (mode !== 'nudge') slides[mode].start();
  }

  function update(mode, dx) {
    if (mode === 'nudge') nudge.setPx(Math.min(NUDGE_MAX_PX, Math.max(0, -dx) * NUDGE_RESISTANCE), true);
    else slides[mode].setProgress(progressFor(mode, dx), true);
  }

  // velocity: px/ms, positive is rightwards.
  function end(mode, dx, velocity, cancelled) {
    if (mode === 'nudge') {
      nudge.release();
      return;
    }
    let commit = progressFor(mode, dx) > 0.5;
    if (Math.abs(velocity) > FLICK_PX_PER_MS) commit = mode === 'back' ? velocity > 0 : velocity < 0;
    if (cancelled) commit = false;
    if (commit) slides[mode].commit();
    else slides[mode].cancel();
  }

  const recentVelocity = (samples) => {
    const first = samples[0];
    const last = samples.at(-1);
    return first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
  };

  // --- Touch and mouse drags ---
  let drag = null;
  let suppressClickUntil = 0;

  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('input, textarea, select')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: null, samples: [] };
  });

  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.mode) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return;
      drag.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? modeFor(dx > 0) : null;
      if (!drag.mode) {
        drag = null; // vertical scroll, or nothing to do in that direction
        return;
      }
      stage.setPointerCapture(e.pointerId);
      begin(drag.mode);
    }
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    if (drag.samples.length > 5) drag.samples.shift();
    update(drag.mode, dx);
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.mode) return;
    suppressClickUntil = performance.now() + 400;
    end(d.mode, e.clientX - d.x, recentVelocity(d.samples), cancelled);
  };
  stage.addEventListener('pointerup', (e) => finish(e, false));
  stage.addEventListener('pointercancel', (e) => finish(e, true));

  // A drag that ends over a card must not also open the article.
  stage.addEventListener(
    'click',
    (e) => {
      if (performance.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );

  // --- Two-finger trackpad swipes ---
  // deltaX > 0 means the content scrolls right (what is on the right comes into view),
  // in whatever direction the system's scroll setting makes the fingers move.
  // One swipe is a run of wheel events, momentum included, ended by a quiet gap.
  let wheel = null;
  let wheelTimer = null;

  const endWheel = () => {
    const w = wheel;
    wheel = null;
    if (w?.mode) end(w.mode, -w.acc, recentVelocity(w.samples), false);
  };

  stage.addEventListener(
    'wheel',
    (e) => {
      if (!wheel) wheel = { intent: Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 'h' : 'v', acc: 0, mode: null, samples: [] };
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(endWheel, WHEEL_END_MS);
      if (wheel.intent === 'v') return; // vertical scrolling is left to the browser
      e.preventDefault();
      if (wheel.intent === 'none') return; // nothing to do in that direction; swallow the swipe

      wheel.acc += e.deltaX; // + is content moving right, i.e. fingers moving left
      if (!wheel.mode) {
        if (Math.abs(wheel.acc) < WHEEL_START_PX) return;
        wheel.mode = modeFor(wheel.acc < 0); // fingers moving right when acc < 0
        if (!wheel.mode) {
          wheel.intent = 'none';
          return;
        }
        begin(wheel.mode);
      }
      wheel.samples.push({ x: -wheel.acc, t: e.timeStamp }); // x: rightwards, like a pointer
      if (wheel.samples.length > 6) wheel.samples.shift();
      update(wheel.mode, -wheel.acc);
    },
    { passive: false },
  );
}
