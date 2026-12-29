// @ts-check
'use strict';
/**
 * LED colours and status-error flags. Only stable codes live here; the friendly sentences are
 * translated in the renderer (src/renderer/js/i18n.js) so a new language never touches core.
 */

/** The LED has green (1), blue (2) and red (4) dies; mixing them gives 8 colours. */
const COLOR_BITS = Object.freeze({
  off: 0, green: 1, blue: 2, cyan: 3, red: 4, yellow: 5, pink: 6, white: 7,
});

const COLOR_ALIASES = Object.freeze({
  빨강: 'red', 초록: 'green', 파랑: 'blue', 하늘: 'cyan', 노랑: 'yellow', 분홍: 'pink',
  보라: 'pink', purple: 'pink', 하양: 'white', 끄기: 'off', none: 'off', black: 'off',
});

/** @returns {string | null} */
function colorName(text) {
  const key = String(text ?? '').trim().toLowerCase();
  const name = COLOR_ALIASES[key] ?? key;
  return name in COLOR_BITS ? name : null;
}

function colorFromBits(bits) {
  return Object.keys(COLOR_BITS).find((name) => COLOR_BITS[name] === (bits & 0x07)) ?? 'off';
}

/** status_error bit -> problem code (order = priority for the mood face) */
const PROBLEMS = Object.freeze([
  { bit: 0x04, code: 'too_hot', mood: '🥵' },
  { bit: 0x10, code: 'overload', mood: '😫' },
  { bit: 0x01, code: 'power', mood: '🪫' },
  { bit: 0x02, code: 'too_far', mood: '🙅' },
  { bit: 0x20, code: 'driver', mood: '🤒' },
  { bit: 0x40, code: 'memory', mood: '😵' },
  { bit: 0x08, code: 'confused', mood: '🤔' },
]);

const DETAIL = Object.freeze({ MOVING: 0x01, IN_POSITION: 0x02, MOTOR_ON: 0x40 });

/** Every status bit with the label HerkuleX Manager's status bar uses (expert views). */
const ERROR_FLAGS = Object.freeze([
  { bit: 0x01, code: 'vin', label: 'VIn Error' },
  { bit: 0x02, code: 'pos_limit', label: 'Position Limit Error' },
  { bit: 0x04, code: 'temp', label: 'Temp Error' },
  { bit: 0x08, code: 'packet', label: 'Packet Error' },
  { bit: 0x10, code: 'overload', label: 'Overload Error' },
  { bit: 0x20, code: 'driver', label: 'Driver Error' },
  { bit: 0x40, code: 'eep', label: 'EEP Error' },
]);
const DETAIL_FLAGS = Object.freeze([
  { bit: 0x01, code: 'moving', label: 'Moving' },
  { bit: 0x02, code: 'inpos', label: 'Inpos' },
  { bit: 0x04, code: 'checksum', label: 'CHKSUM Error' },
  { bit: 0x08, code: 'cmd', label: 'CMD Code Error' },
  { bit: 0x10, code: 'addr', label: 'ADDR Error' },
  { bit: 0x20, code: 'garbage', label: 'GBG Detect Error' },
  { bit: 0x40, code: 'motor_on', label: 'MTR_ON' },
]);

/** @returns {string[]} */
function problemCodes(statusError) {
  return PROBLEMS.filter((p) => statusError & p.bit).map((p) => p.code);
}

function mood({ statusError = 0, strong = false, moving = false, online = true }) {
  if (!online) return '💤';
  const problem = PROBLEMS.find((p) => statusError & p.bit);
  if (problem) return problem.mood;
  if (!strong) return '😴';
  return moving ? '🤸' : '😊';
}

module.exports = { COLOR_BITS, colorName, colorFromBits, PROBLEMS, DETAIL, ERROR_FLAGS, DETAIL_FLAGS, problemCodes, mood };
