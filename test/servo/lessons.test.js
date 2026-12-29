'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../src/core/servo/lessons');
const P = require('../../src/core/herkulex');

// Packets printed in the official manuals must come out byte for byte.
test('RAM_WRITE examples match the DRS-0101 manual p.44', () => {
  // Example 1: ID 253, r(LED Control) ← 0x01 (green)
  assert.equal(L.lessonPacket('led', { id: 253, color: 'green' }).hex, 'FF FF 0A FD 03 C0 3E 35 01 01');
  // Example 3: ID 253, r(Torque Control) ← 0x60 (torque on)
  assert.equal(L.lessonPacket('torque', { id: 253 }).hex, 'FF FF 0A FD 03 A0 5E 34 01 60');
});

test('S_JOG example matches the DRS-0602 manual p.40', () => {
  // ID 253, playtime 0x3C (60 × 11.2 ms = 672 ms), position 0x0200, SET 0x04 (green)
  const ex = L.explainPacket(0xfd, P.CMD.S_JOG, [0x3c, 0x00, 0x02, 0x04, 0xfd]);
  assert.equal(ex.hex, 'FF FF 0C FD 06 30 CE 3C 00 02 04 FD');
  assert.equal(ex.xor & 0xfe, ex.cs1);
  assert.equal(~ex.cs1 & 0xfe, ex.cs2);
});

test('the move lesson builds the same S_JOG the app sends', () => {
  const pkt = L.lessonPacket('move', { id: 1, angle: 30, seconds: 1, color: 'green', model: 'DRS-0101' });
  // 30° / 0.325°/count = 92 counts from the centre 512 → 604 = 0x025C; 1 s / 11.2 ms = 89 = 0x59
  assert.equal(pkt.position, 604);
  assert.equal(pkt.playtime, 89);
  assert.deepEqual(pkt.data, [0x59, 0x5c, 0x02, 0x04, 0x01]);
  assert.equal(pkt.hex, P.hex(P.buildJog([{ id: 1, value: 604, led: 1 }], 1000)));
  assert.deepEqual(pkt.parts.map((p) => p.key), ['playtime', 'posLsb', 'posMsb', 'set', 'jogId']);
  const enc = L.lessonPacket('move', { id: 2, angle: -45, seconds: 0.5, color: 'red', model: 'DRS-0602' });
  assert.equal(enc.position, 16384 + Math.round(-45 / 0.02778));
  assert.equal(enc.data[3], 4 << 2);
});

test('checksum terms are size, id, cmd and the data', () => {
  const ex = L.lessonPacket('stat', { id: 7 });
  assert.deepEqual(ex.terms, [7, 7, P.CMD.STAT]);
  assert.equal(ex.cs1, (7 ^ 7 ^ 7) & 0xfe);
  assert.throws(() => L.lessonPacket('dance'), /unknown/);
});

test('voltage check follows the manual input ranges', () => {
  assert.equal(L.voltageCheck('DRS-0602', 12), 'ok');
  assert.equal(L.voltageCheck('DRS-0602', 9.5), 'ok');
  assert.equal(L.voltageCheck('DRS-0602', 7.4), 'low');
  assert.equal(L.voltageCheck('DRS-0602', 16), 'high');
  assert.equal(L.voltageCheck('DRS-0201', 12), 'ok');
  assert.equal(L.voltageCheck('DRS-0101', 12), 'high');
  assert.equal(L.voltageCheck('DRS-0101', 0), 'unknown');
});

test('power budget uses the manual current only where the manual has one', () => {
  const small = L.powerBudget({ model: 'DRS-0101', count: 4 });
  assert.equal(small.perServomA, 450);
  assert.equal(small.perServoFromManual, true);
  assert.equal(small.totalmA, 1800);
  assert.equal(small.totalA, 1.8);
  assert.equal(small.watts, 13.3);
  assert.equal(small.connectorOk, true);
  assert.equal(small.perFeed, 6);

  const big = L.powerBudget({ model: 'DRS-0602', count: 3 });
  assert.equal(big.perServomA, null);
  assert.equal(big.totalmA, null);
  assert.equal(big.standbymA, 99);
  assert.equal(big.voltage, 'ok');

  const typed = L.powerBudget({ model: 'DRS-0602', count: 3, mAPerServo: 1500, volts: 12 });
  assert.equal(typed.totalA, 4.5);
  assert.equal(typed.perServoFromManual, false);
  assert.equal(typed.connectorOk, false);
  assert.equal(typed.perFeed, 2);
  assert.throws(() => L.powerBudget({ model: 'DRS-9999', count: 1 }), /unknown model/);
});

test('facts cover every learn model with sources', () => {
  for (const name of L.LEARN_MODELS) {
    const m = L.MODEL_POWER[name];
    assert.ok(m.inputV[0] <= m.ratedV && m.ratedV <= m.inputV[1], name);
    assert.match(m.source, /manual/i);
  }
  assert.deepEqual(L.WIRING.pins.map((p) => p.name), ['GND', 'VDD', 'TXD', 'RXD']);
  assert.equal(L.STATUS_BITS.length, 7);
});
