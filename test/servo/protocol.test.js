'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../src/core/herkulex');
const M = require('../../src/core/servo/models');
const { vectors } = require('./protocol_vectors.json');

const CALLS = {
  ram_write: (a) => P.ramWrite(...a),
  ram_read: (a) => P.ramRead(...a),
  eep_write: (a) => P.eepWrite(...a),
  reboot: (a) => P.reboot(...a),
  stat: (a) => P.stat(...a),
};

for (const v of vectors) {
  test(`matches C++ driver: ${v.name}`, () => {
    const packet = v.call === 'jog' ? P.buildJog(v.targets, v.playtime_ms) : CALLS[v.call](v.args);
    assert.equal(packet.toString('hex'), v.hex);
  });
}

test('parser skips garbage and broken checksums, keeps partial packets', () => {
  const good = P.buildPacket(3, P.CMD.STAT | P.ACK_FLAG, [0, 0x42]);
  const broken = Buffer.from(good);
  broken[5] ^= 0x02;
  const { packets, rest } = P.parsePackets(Buffer.concat([Buffer.from([0, 0x13]), broken, good, good.subarray(0, 4)]));
  assert.equal(packets.length, 1);
  assert.equal(packets[0].id, 3);
  assert.deepEqual(P.statusOf(packets[0]), { error: 0, detail: 0x42 });
  assert.deepEqual(rest, good.subarray(0, 4));
});

test('parser keeps a trailing header byte', () => {
  const { rest } = P.parsePackets(Buffer.from([1, 2, 0xff]));
  assert.deepEqual([...rest], [0xff]);
});

test('playtime and models', () => {
  assert.equal(P.msToPlaytime(1000), 89);
  assert.equal(P.msToPlaytime(99999), 255);
  assert.equal(M.normalizeModelName('602'), 'DRS-0602');
  assert.equal(M.modelFromEep(6, 2), 'DRS-0602');
  assert.equal(M.normalizeModelName('9999'), null);
  const spec = M.getSpec('0101');
  assert.equal(M.angleToPosition(spec, 45), 650);
  assert.equal(M.angleToPosition(spec, 999), M.angleToPosition(spec, 150));
});

test('voltage scale follows each manual: 01xx/02xx raw ADC, 04xx/06xx tenths of a volt', () => {
  assert.equal(M.voltPerCount('DRS-0101'), 0.074);
  assert.equal(M.voltPerCount('DRS-0201'), 0.074);
  assert.equal(M.voltPerCount('DRS-0402'), 0.1);
  assert.equal(M.voltPerCount('DRS-0602'), 0.1);
  // The DRS-0602 on the test bench reads 117 -> 11.7 V (not 8.7 V).
  assert.equal(Math.round(117 * M.voltPerCount('0602') * 10) / 10, 11.7);
});
