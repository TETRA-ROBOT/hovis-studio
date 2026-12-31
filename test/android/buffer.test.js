// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Real = Buffer;
const { Buffer: Ours } = require('../../src/android/buffer');

const plain = (/** @type {Uint8Array} */ b) => Array.from(b);
/** Does the same with both and expects the same. @param {(B: any) => any} job */
function same(job) {
  const run = (/** @type {any} */ B) => {
    try { const v = job(B); return v instanceof Uint8Array ? plain(v) : v; } catch (e) { return /** @type {any} */ (e).name; }
  };
  assert.deepEqual(run(Ours), run(Real), String(job));
}

test('texts in every encoding the app uses', () => {
  for (const enc of ['utf8', 'latin1', 'hex', 'base64']) {
    same((B) => B.from('b98d38a7694d', enc));
    same((B) => B.from([0, 1, 127, 128, 200, 255]).toString(enc));
  }
  same((B) => B.from('안녕 로봇 🤖', 'utf8').toString());
  same((B) => B.from('안녕 HOVIS', 'latin1'));
  same((B) => B.from([0xef, 0xbb, 0xbf, 65]).toString('utf8'));
  same((B) => B.from('x'.repeat(100000), 'latin1').toString('base64').length);
});

test('bytes: from, alloc, concat, copy, indexOf, subarray, slice', () => {
  same((B) => B.from([1, 300, -1, 2.9]));
  same((B) => B.alloc(5, 0xff));
  same((B) => B.concat([B.from([1, 2]), B.from([3]), B.alloc(2)]));
  same((B) => B.concat([B.from([1, 2]), B.from([3, 4])], 3));
  same((B) => { const t = B.alloc(4); const n = B.from([1, 2, 3, 4, 5, 6]).copy(t, 1, 1, 3); return [n, ...t]; });
  same((B) => { const t = B.alloc(4); const n = B.from([1, 2, 3, 4, 5, 6]).copy(t, 2); return [n, ...t]; });
  for (const from of [0, 1, 4, 9]) same((B) => B.from([1, 255, 255, 3, 255, 255]).indexOf(B.from([255, 255]), from));
  same((B) => B.from('a-ME-b').indexOf('ME'));
  same((B) => { const b = B.from([1, 2, 3]); b.subarray(1)[0] = 9; return b; });
  same((B) => { const b = B.from([1, 2, 3]); b.slice(1)[0] = 9; return b; });
  same((B) => { const b = B.from([1, 2, 3]); B.from(b)[0] = 9; return b; });
  same((B) => B.isBuffer(B.from([1, 2, 3, 4]).subarray(1, 3)));
  same((B) => B.from([1, 2, 3]).equals(B.from([1, 2, 3])));
  same((B) => B.from([1, 2, 3]).subarray(1).toString('hex'));
  same((B) => JSON.stringify(B.from([1, 2])));
});

test('numbers, also from the middle of a shared buffer, and what does not fit is refused', () => {
  const bytes = [9, 0x12, 0xf3, 0x80, 0xbf, 0, 0, 0x80, 0x3f, 1, 2, 3];
  for (const read of ['readUInt8', 'readInt8', 'readUInt16LE', 'readUInt16BE', 'readInt16LE', 'readUInt32LE', 'readInt32LE', 'readFloatLE']) {
    for (const o of [0, 1, 3, 100]) same((B) => B.from(bytes).subarray(1)[read](o));
  }
  same((B) => String(B.from(bytes).readBigUInt64BE(1)));
  for (const v of [0, 512, 65535, 65536, -1]) same((B) => { const b = B.alloc(4); b.writeUInt16LE(v, 1); return b; });
  for (const v of [0, -5, 32767, 32768, -32769]) same((B) => { const b = B.alloc(4); b.writeInt16LE(v, 1); return b; });
  same((B) => { const b = B.alloc(8); b.writeBigUInt64BE(123456789012n); return b; });
});
