// @ts-check
// Two fingers on a picture: closer, further away and sideways. One finger stays what the mouse is, so the
// picture's own drag handlers know nothing of this; they only see the first finger let go when the second comes.

/**
 * @param {HTMLElement} el
 * @param {(move: { ratio: number, x: number, y: number, dx: number, dy: number }) => void} onPinch
 *   ratio > 1 = fingers apart; x, y = the middle between them on the screen; dx, dy = how far it moved.
 */
export function pinch(el, onPinch) {
  /** @type {Map<number, { x: number, y: number }>} */
  const fingers = new Map();
  let two = false; // stays until the last finger is up, so the finger left over does not drag

  const middle = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (fingers.size === 2) { e.stopImmediatePropagation(); return; } // a third finger counts for nothing
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size < 2) return;
    e.stopImmediatePropagation();
    if (!two) {
      two = true;
      const [first] = fingers.keys();
      el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: first, pointerType: 'pinch' }));
    }
  }, { capture: true });

  el.addEventListener('pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (!two || e.pointerType !== 'touch') {
      if (finger) { finger.x = e.clientX; finger.y = e.clientY; }
      return;
    }
    e.stopImmediatePropagation();
    if (!finger || fingers.size < 2) return;
    const before = middle();
    finger.x = e.clientX;
    finger.y = e.clientY;
    const now = middle();
    onPinch({ ratio: now.apart / before.apart, x: now.x, y: now.y, dx: now.x - before.x, dy: now.y - before.y });
  }, { capture: true });

  for (const type of /** @type {const} */ (['pointerup', 'pointercancel'])) {
    el.addEventListener(type, (e) => {
      if (e.pointerType !== 'touch') return;
      fingers.delete(e.pointerId);
      if (two) e.stopImmediatePropagation();
      if (!fingers.size) two = false;
    }, { capture: true });
  }
}
