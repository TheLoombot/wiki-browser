// Horizontal gestures (spec section 11). The screens sit side by side, like the
// cards do vertically: dragging the content left pulls the right panel in; dragging
// right pushes it back out, or, with the panel closed, brings the previous feed back
// in from the left. Content follows the finger 1:1 and snaps on release.
// Touch and mouse drags use pointer events; a two-finger trackpad swipe uses wheel
// events and behaves the same way, in the system's scroll direction, like vertical scrolling.

const DECIDE_PX = 10; // movement before we decide horizontal vs vertical
const FLICK_PX_PER_MS = 0.4;
const WHEEL_START_PX = 6; // wheel movement before a direction is chosen
const WHEEL_END_MS = 110; // quiet time that ends a trackpad swipe (momentum included)

// panel: PanelView. back: { can(), start(), setProgress(p, dragging), commit(), cancel() }.
// openPanel() and closePanel() do the real state change (history entry etc.).
export function attachGestures(stage, { panel, canOpenPanel, openPanel, closePanel, back }) {
  const width = () => stage.clientWidth || 1;

  // Shared by pointer and wheel. mode: 'open' | 'close' | 'back'. progress runs 0 to 1:
  // how open the panel is (open/close), or how far back we have gone (back).
  function begin(mode) {
    if (mode === 'open') panel.prepare();
    if (mode === 'back') back.start();
  }

  function update(mode, progress) {
    if (mode === 'back') back.setProgress(progress, true);
    else panel.setProgress(progress, true);
  }

  // velocity: px/ms, positive is rightwards (the direction of "back" and "close").
  function end(mode, progress, velocity, cancelled) {
    // commit: the panel ends open (open/close modes) or we go back (back mode).
    let commit = progress > 0.5;
    if (Math.abs(velocity) > FLICK_PX_PER_MS) commit = mode === 'back' ? velocity > 0 : velocity < 0;
    if (cancelled) commit = mode === 'close';

    if (mode === 'back') {
      if (commit) back.commit();
      else back.cancel();
      return;
    }
    // Hand back to CSS transitions from where the finger left it.
    panel.setProgress(progress, false);
    if (commit && !panel.isOpen) openPanel();
    else if (!commit && panel.isOpen) closePanel();
    else panel.setProgress(panel.isOpen ? 1 : 0);
  }

  // Which mode a horizontal movement starts, given its direction (+ is rightwards).
  function modeFor(rightwards) {
    if (panel.isOpen) return rightwards ? 'close' : null;
    if (!rightwards) return canOpenPanel() ? 'open' : null;
    return back.can() ? 'back' : null;
  }

  const progressFor = (mode, dx) => {
    const p = dx / width(); // dx: rightwards movement
    return Math.min(1, Math.max(0, mode === 'open' ? -p : mode === 'close' ? 1 - p : p));
  };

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
    update(drag.mode, progressFor(drag.mode, dx));
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.mode) return;
    suppressClickUntil = performance.now() + 400;
    end(d.mode, progressFor(d.mode, e.clientX - d.x), recentVelocity(d.samples), cancelled);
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
    if (w?.mode) end(w.mode, progressFor(w.mode, -w.acc), recentVelocity(w.samples), false);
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
      update(wheel.mode, progressFor(wheel.mode, -wheel.acc));
    },
    { passive: false },
  );
}
