// Touch drag-to-dismiss for sheets: the sheet follows the finger and the caller
// decides what a release does. (Mouse users close sheets with the buttons, Esc,
// or by clicking outside.)

const START_PX = 8;
const COMMIT_PX = 100;
const FLICK_PX_PER_MS = 0.5;

// dir: +1 when the sheet is dismissed by moving down, -1 by moving up.
// handle: CSS selector; a touch starting inside it can always drag.
// canDragBody(): may a touch starting elsewhere drag? (e.g. content scrolled to the top)
// onMove(distance): px moved in the dismiss direction (never negative).
// onRelease(commit, distance): commit is true when the sheet should dismiss.
export function attachSheetDrag(el, { dir, handle, canDragBody = () => false, onMove, onRelease }) {
  let t = null;

  el.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        t = null;
        return;
      }
      t = {
        y: e.touches[0].clientY,
        allowed: Boolean(e.target.closest(handle)) || canDragBody(),
        dragging: false,
        distance: 0,
        samples: [],
      };
    },
    { passive: true },
  );

  el.addEventListener(
    'touchmove',
    (e) => {
      if (!t) return;
      const y = e.touches[0].clientY;
      const moved = (y - t.y) * dir;
      if (!t.dragging) {
        // Not draggable here, or moving the other way: leave it to normal scrolling.
        if (!t.allowed || moved < -START_PX) {
          t = null;
          return;
        }
        if (moved < START_PX) return;
        t.dragging = true;
        t.y = y; // the sheet starts moving from where it is, not with a jump
      }
      if (e.cancelable) e.preventDefault();
      t.distance = Math.max(0, (y - t.y) * dir);
      t.samples.push({ y, t: e.timeStamp });
      if (t.samples.length > 5) t.samples.shift();
      onMove(t.distance);
    },
    { passive: false },
  );

  const end = (cancelled) => {
    if (!t) return;
    const d = t;
    t = null;
    if (!d.dragging) return;
    const first = d.samples[0];
    const last = d.samples.at(-1);
    const velocity = first && last && last.t > first.t ? ((last.y - first.y) * dir) / (last.t - first.t) : 0;
    onRelease(!cancelled && (d.distance > COMMIT_PX || velocity > FLICK_PX_PER_MS), d.distance);
  };
  el.addEventListener('touchend', () => end(false));
  el.addEventListener('touchcancel', () => end(true));
}
