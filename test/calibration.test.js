// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/core/herkulex');
const cal = require('../src/core/calibration');
const { VirtualDrc } = require('../src/main/drc-link');

const fast = (/** @type {VirtualDrc} */ v) => ({
  request: (/** @type {Buffer} */ p, /** @type {number} */ id, /** @type {number} */ cmd) => v.request(p, id, cmd),
  write: (/** @type {Buffer} */ p) => v.write(p),
  sleep: async () => undefined,
});

test('registers: 1-byte DRS-0101 family, 2-byte DRS-0x02 family, signed values', () => {
  assert.equal(cal.modelName(1, 1), 'DRS-0101');
  assert.equal(cal.modelName(6, 2), 'DRS-0602');
  assert.deepEqual(cal.registerFor('DRS-0101'), { ram: 47, eep: 53, size: 1, limit: 127 });
  assert.deepEqual(cal.registerFor('DRS-0602'), { ram: 46, eep: 52, size: 2, limit: 2047 });
  for (const v of [0, 5, -5, 127, -127]) assert.equal(cal.decode(cal.encode(v, 1), 1), v);
  for (const v of [0, 300, -300, 2047, -2047]) assert.equal(cal.decode(cal.encode(v, 2), 2), v);
});

test('registers: all seven models as they were before the tables were shared with the servo code', () => {
  const small = { ram: 47, eep: 53, size: 1, limit: 127 };
  const big = { ram: 46, eep: 52, size: 2, limit: 2047 };
  /** @type {[string, number, number, any, number][]} name, EEP 0, EEP 1, registers, position bits */
  const before = [
    ['DRS-0101', 1, 1, small, 0x1fff], ['DRS-0201', 2, 1, small, 0x1fff], ['DRS-0401', 4, 1, small, 0x7fff], ['DRS-0601', 6, 1, small, 0x7fff],
    ['DRS-0102', 1, 2, big, 0x7fff], ['DRS-0402', 4, 2, big, 0x7fff], ['DRS-0602', 6, 2, big, 0x7fff],
  ];
  for (const [name, a, b, registers, mask] of before) {
    assert.equal(cal.modelName(a, b), name);
    assert.deepEqual(cal.registerFor(name), registers, name);
    assert.equal(cal.positionMask(name), mask, name);
  }
  assert.equal(cal.modelName(9, 9), 'DRS-0101', 'an unknown model is treated as the most common one');
});

for (const sign of [1, -1]) {
  test(`calibrate: a hand-posed joint reads as its home pose (servo counts ${sign > 0 ? 'one' : 'the other'} way)`, async () => {
    const v = new VirtualDrc();
    v.CAL_SIGN = sign;
    v.seat([2, 4], [512, 400]); // id 2 sits 9 counts low, id 4 12 counts high
    const io = fast(v);
    assert.deepEqual((await cal.readAll(io, [2, 4, 9])).map((s) => [s.id, s.position, s.diff]), [[2, 503, 0], [4, 412, 0], [9, -1, 0]]);

    const r = await cal.calibrate(io, 2, 512);
    assert.deepEqual([r.before, r.after], [503, 512]);
    assert.equal(v.calPosition(2), 512);
    assert.equal(v.servo(2).eepDiff, r.diff); // kept after power off
    assert.equal(v.servo(2).diff, -9 * sign);
    await cal.calibrate(io, 4, 400);
    assert.equal(v.calPosition(4), 400);

    await cal.clear(io, 2);
    assert.deepEqual([v.servo(2).diff, v.servo(2).eepDiff, v.calPosition(2)], [0, 0, 503]);
  });
}

test('calibrate: refuses a joint a whole horn tooth off, and a servo that does not answer', async () => {
  const v = new VirtualDrc();
  v.servos.set(1, { abs: 700, diff: 0, eepDiff: 0 });
  const io = fast(v);
  await assert.rejects(cal.calibrate(io, 1, 512), { code: 'cal_range' });
  assert.equal(v.servo(1).diff, 0); // left as it was
  await assert.rejects(cal.calibrate(io, 5, 512), { code: 'cal_no_reply' });
  // already right: nothing to write
  v.servos.set(6, { abs: 512, diff: 3, eepDiff: 3 });
  assert.deepEqual(await cal.calibrate(io, 6, 509), { before: 509, after: 509, diff: 3 });
});

test('calibrate: 2-byte servos (DRS-0602) use RAM 46 / EEP 52', async () => {
  // a tiny DRS-0602 with calibrated = absolute - difference
  const s = { abs: 7800, diff: 0, eep: 0 };
  const writes = [];
  const io = {
    sleep: async () => undefined,
    write: async (/** @type {Buffer} */ b) => {
      const p = H.parsePackets(b).packets[0];
      writes.push([p.cmd, p.data[0]]);
      if (p.data[0] === 46 && p.cmd === H.CMD.RAM_WRITE) s.diff = H.toSigned16(p.data[2], p.data[3]);
      if (p.data[0] === 52 && p.cmd === H.CMD.EEP_WRITE) s.eep = H.toSigned16(p.data[2], p.data[3]);
    },
    request: async (/** @type {Buffer} */ b, /** @type {number} */ id, /** @type {number} */ cmd) => {
      const [addr, len] = H.parsePackets(b).packets[0].data;
      const values = cmd === H.CMD.EEP_READ ? [6, 2] : addr === 46 ? H.word(s.diff & 0xffff) : H.word(s.abs - s.diff);
      return H.parsePackets(H.buildPacket(id, cmd | H.ACK_FLAG, [addr, len, ...values, 0, 0])).packets[0];
    },
  };
  const r = await cal.calibrate(io, 0, 8192);
  assert.deepEqual([r.before, r.after, s.diff, s.eep], [7800, 8192, -392, -392]);
  assert.ok(writes.some(([cmd, addr]) => cmd === H.CMD.EEP_WRITE && addr === 52));
});
