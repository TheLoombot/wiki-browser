// Horizontal gestures (spec section 11). Dragging the content left pulls the
// right panel in from the right edge; dragging right pushes it back out, or,
// when the panel is closed, slides the previous feed back in from the left.
// Content follows the finger and snaps on release. Trackpad swipes do the same,
// without the follow-the-finger animation.

const DECIDE_PX = 10; // movement before we decide horizontal vs vertical
const FLICK_PX_PER_MS = 0.4;
const WHEEL_TRIGGER = 60;
const WHEEL_IDLE_MS = 250;

// panel: PanelView. back: { can(), start(), setProgress(p, dragging), commit(), cancel() }.
// openPanel() and closePanel() do the real state change (history entry etc.).
export function attachGestures(stage, { panel, canOpenPanel, openPanel, closePanel, back }) {
  let drag = null;
  let suppressClickUntil = 0;

  const progressFor = (d, x) => {
    const dx = (x - d.x) / (stage.clientWidth || 1);
    if (d.mode === 'open') return -dx;
    if (d.mode === 'close') return 1 - dx;
    return dx; // back
  };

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
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
        drag = null; // vertical scroll
        return;
      }
      if (panel.isOpen) drag.mode = dx > 0 ? 'close' : null;
      else if (dx < 0 && canOpenPanel()) drag.mode = 'open';
      else if (dx > 0 && back.can()) drag.mode = 'back';
      if (!drag.mode) {
        drag = null; // nothing to do in that direction
        return;
      }
      stage.setPointerCapture(e.pointerId);
      if (drag.mode === 'open') panel.prepare();
      if (drag.mode === 'back') back.start();
    }
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    if (drag.samples.length > 5) drag.samples.shift();
    const progress = progressFor(drag, e.clientX);
    if (drag.mode === 'back') back.setProgress(progress, true);
    else panel.setProgress(progress, true);
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.mode) return;
    suppressClickUntil = performance.now() + 400;

    const progress = progressFor(d, e.clientX);
    // commit: the panel ends open (open/close modes) or we go back (back mode).
    let commit = progress > 0.5;
    const first = d.samples[0];
    const last = d.samples.at(-1);
    if (first && last && last.t > first.t) {
      const velocity = (last.x - first.x) / (last.t - first.t); // px/ms, + is rightwards
      if (Math.abs(velocity) > FLICK_PX_PER_MS) commit = d.mode === 'back' ? velocity > 0 : velocity < 0;
    }
    if (cancelled) commit = d.mode === 'close';

    if (d.mode === 'back') {
      if (commit) back.commit();
      else back.cancel();
      return;
    }
    // Hand back to CSS transitions from where the finger left it.
    panel.setProgress(progress, false);
    if (commit && !panel.isOpen) openPanel();
    else if (!commit && panel.isOpen) closePanel();
    else panel.setProgress(panel.isOpen ? 1 : 0);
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

  // Trackpad: horizontal wheel deltas. With natural scrolling, fingers moving
  // left give positive deltaX. One trigger per swipe, including momentum.
  let wheelX = 0;
  let wheelLocked = false;
  let wheelTimer = null;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      wheelX += e.deltaX;
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelX = 0;
        wheelLocked = false;
      }, WHEEL_IDLE_MS);
      if (wheelLocked) return;
      if (wheelX > WHEEL_TRIGGER && !panel.isOpen && canOpenPanel()) {
        wheelLocked = true;
        openPanel();
      } else if (wheelX < -WHEEL_TRIGGER) {
        if (panel.isOpen) {
          wheelLocked = true;
          closePanel();
        } else if (back.can()) {
          wheelLocked = true;
          history.back();
        }
      }
    },
    { passive: false },
  );
}
