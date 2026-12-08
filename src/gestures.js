// Horizontal gestures for the right panel: drag left to pull it in from the
// right edge, drag right to push it back out. The panel follows the finger and
// snaps open or closed on release. Trackpad two-finger swipes do the same.

const DECIDE_PX = 10; // movement before we decide horizontal vs vertical
const FLICK_PX_PER_MS = 0.4;
const WHEEL_TRIGGER = 60;
const WHEEL_IDLE_MS = 250;

// open() and close() perform the real state change (history entry etc.).
export function attachPanelGestures(stage, panel, { canOpen, open, close }) {
  let drag = null;
  let suppressClickUntil = 0;

  const progressFor = (d, x) => {
    const dx = x - d.x;
    const width = stage.clientWidth || 1;
    return d.startOpen ? 1 - dx / width : -dx / width;
  };

  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('input, textarea, select')) return;
    if (!panel.isOpen && !canOpen()) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, startOpen: panel.isOpen, active: false, samples: [] };
  });

  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return;
      const horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
      const towardChange = drag.startOpen ? dx > 0 : dx < 0;
      if (!horizontal || !towardChange) {
        drag = null; // vertical scroll, or the wrong way
        return;
      }
      drag.active = true;
      stage.setPointerCapture(e.pointerId);
      if (!drag.startOpen) panel.prepare();
    }
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    if (drag.samples.length > 5) drag.samples.shift();
    panel.setProgress(progressFor(drag, e.clientX), true);
  });

  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    suppressClickUntil = performance.now() + 400;

    const progress = progressFor(d, e.clientX);
    let wantOpen = progress > 0.5;
    const first = d.samples[0];
    const last = d.samples.at(-1);
    if (first && last && last.t > first.t) {
      const velocity = (last.x - first.x) / (last.t - first.t);
      if (Math.abs(velocity) > FLICK_PX_PER_MS) wantOpen = velocity < 0;
    }
    if (cancelled) wantOpen = d.startOpen;

    // Hand back to CSS transitions from where the finger left it.
    panel.setProgress(progress, false);
    if (wantOpen && !d.startOpen) open();
    else if (!wantOpen && d.startOpen) close();
    else panel.setProgress(d.startOpen ? 1 : 0);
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
      if (!panel.isOpen && wheelX > WHEEL_TRIGGER && canOpen()) {
        wheelLocked = true;
        open();
      } else if (panel.isOpen && wheelX < -WHEEL_TRIGGER) {
        wheelLocked = true;
        close();
      }
    },
    { passive: false },
  );
}
