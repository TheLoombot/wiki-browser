// Horizontal gestures (spec sections 11, 12). The screens sit side by side, like the
// cards do vertically: dragging right brings the previous feed back in from the left,
// following the finger 1:1, and snaps on release. Touch and mouse drags use pointer
// events; a two-finger trackpad swipe uses wheel events and behaves the same way, in
// the system's scroll direction, like vertical scrolling.

const DECIDE_PX = 10; // movement before we decide horizontal vs vertical
const FLICK_PX_PER_MS = 0.4;
const WHEEL_START_PX = 6; // wheel movement before a direction is chosen
const WHEEL_END_MS = 110; // quiet time that ends a trackpad swipe (momentum included)

// blocked(): true while an overlay (article sheet, panel) is open.
// back: { can(), start(), setProgress(p, dragging), commit(), cancel() }.
export function attachGestures(stage, { blocked, back }) {
  const width = () => stage.clientWidth || 1;
  const progressFor = (dx) => Math.min(1, Math.max(0, dx / width())); // dx: rightwards movement

  // Does a horizontal movement in this direction (+ is rightwards) start a slide?
  const canStart = (rightwards) => rightwards && !blocked() && back.can();

  // velocity: px/ms, positive is rightwards.
  function end(progress, velocity, cancelled) {
    let commit = progress > 0.5;
    if (Math.abs(velocity) > FLICK_PX_PER_MS) commit = velocity > 0;
    if (cancelled) commit = false;
    if (commit) back.commit();
    else back.cancel();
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
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false, samples: [] };
  });

  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return;
      if (Math.abs(dx) <= Math.abs(dy) * 1.2 || !canStart(dx > 0)) {
        drag = null; // vertical scroll, or nothing to do in that direction
        return;
      }
      drag.active = true;
      stage.setPointerCapture(e.pointerId);
      back.start();
    }
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    if (drag.samples.length > 5) drag.samples.shift();
    back.setProgress(progressFor(dx), true);
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    suppressClickUntil = performance.now() + 400;
    end(progressFor(e.clientX - d.x), recentVelocity(d.samples), cancelled);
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
    if (w?.active) end(progressFor(-w.acc), recentVelocity(w.samples), false);
  };

  stage.addEventListener(
    'wheel',
    (e) => {
      if (!wheel) wheel = { intent: Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 'h' : 'v', acc: 0, active: false, samples: [] };
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(endWheel, WHEEL_END_MS);
      if (wheel.intent === 'v') return; // vertical scrolling is left to the browser
      e.preventDefault();
      if (wheel.intent === 'none') return; // nothing to do in that direction; swallow the swipe

      wheel.acc += e.deltaX; // + is content moving right, i.e. fingers moving left
      if (!wheel.active) {
        if (Math.abs(wheel.acc) < WHEEL_START_PX) return;
        if (!canStart(wheel.acc < 0)) { // fingers moving right when acc < 0
          wheel.intent = 'none';
          return;
        }
        wheel.active = true;
        back.start();
      }
      wheel.samples.push({ x: -wheel.acc, t: e.timeStamp }); // x: rightwards, like a pointer
      if (wheel.samples.length > 6) wheel.samples.shift();
      back.setProgress(progressFor(-wheel.acc), true);
    },
    { passive: false },
  );
}
