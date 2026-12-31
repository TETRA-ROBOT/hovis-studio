'use strict';
const test = require('node:test');
const assert = require('node:assert');

class Pointer extends Event {
  constructor(type, o) { super(type, { cancelable: true }); Object.assign(this, o); }
}

test('two fingers pinch, and the drag of the first one ends', async () => {
  globalThis.PointerEvent ??= Pointer;
  const { pinch } = await import('../../src/renderer/js/common/pinch.js');
  const el = new EventTarget();
  const seen = [];
  const moves = [];
  pinch(el, (m) => moves.push(m));
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) el.addEventListener(type, (e) => seen.push(`${type} ${e.pointerId}`));
  const send = (type, pointerId, clientX, clientY, pointerType = 'touch') => el.dispatchEvent(new Pointer(type, { pointerId, clientX, clientY, pointerType }));

  send('pointerdown', 1, 100, 100);
  send('pointermove', 1, 100, 110);
  send('pointerdown', 2, 200, 110);
  assert.deepStrictEqual(seen, ['pointerdown 1', 'pointermove 1', 'pointercancel 1']);

  send('pointermove', 2, 300, 110); // twice as far apart, the middle moves by 50
  assert.deepStrictEqual(moves, [{ ratio: 2, x: 200, y: 110, dx: 50, dy: 0 }]);

  send('pointerup', 2, 300, 110);
  send('pointermove', 1, 0, 0); // the finger left over does not drag
  send('pointerup', 1, 0, 0);
  assert.strictEqual(seen.length, 3);
  assert.strictEqual(moves.length, 1);

  send('pointerdown', 3, 5, 5); // and the next touch is a new drag
  send('pointerup', 3, 5, 5);
  send('pointerdown', 9, 5, 5, 'mouse');
  assert.deepStrictEqual(seen.slice(3), ['pointerdown 3', 'pointerup 3', 'pointerdown 9']);
});
