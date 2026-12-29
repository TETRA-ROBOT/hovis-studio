// @ts-check
'use strict';
/** Per-model servo characteristics (same table as the C++ herkulex_driver). */

/**
 * @typedef {{ name: string, maxPosition: number, center: number, degPerCount: number,
 *   msbMask: number, torqueKgcm: number, hasVelocityGain: boolean }} ModelSpec
 */

/** @type {Record<string, ModelSpec>} */
const MODELS = Object.freeze({
  'DRS-0101': { name: 'DRS-0101', maxPosition: 1023, center: 512, degPerCount: 0.325, msbMask: 0x03, torqueKgcm: 1.6, hasVelocityGain: false },
  'DRS-0201': { name: 'DRS-0201', maxPosition: 1023, center: 512, degPerCount: 0.325, msbMask: 0x03, torqueKgcm: 3.17, hasVelocityGain: false },
  'DRS-0102': { name: 'DRS-0102', maxPosition: 32767, center: 16384, degPerCount: 0.02778, msbMask: 0x7f, torqueKgcm: 1.6, hasVelocityGain: true },
  'DRS-0401': { name: 'DRS-0401', maxPosition: 2047, center: 1024, degPerCount: 0.163, msbMask: 0x7f, torqueKgcm: 3.96, hasVelocityGain: false },
  'DRS-0402': { name: 'DRS-0402', maxPosition: 32767, center: 16384, degPerCount: 0.02778, msbMask: 0x7f, torqueKgcm: 3.96, hasVelocityGain: true },
  'DRS-0601': { name: 'DRS-0601', maxPosition: 2047, center: 1024, degPerCount: 0.163, msbMask: 0x7f, torqueKgcm: 7.4, hasVelocityGain: false },
  'DRS-0602': { name: 'DRS-0602', maxPosition: 32767, center: 16384, degPerCount: 0.02778, msbMask: 0x7f, torqueKgcm: 7.4, hasVelocityGain: true },
});

const DEFAULT_MODEL = 'DRS-0101';
/** Keeps a margin from the mechanical end stops so kids can't slam the horn into them. */
const SAFE_ANGLE = 150;
/** Voltage register LSB for DRS-01xx/02xx: raw ADC, V = 0.074 × value ([0101] manual p.25, p.29). */
const VOLT_PER_COUNT = 0.074;
/** DRS-04xx/06xx report 10 × volts ([0401..0602] manuals p.22: "1 = 0.1 V"). */
const VOLT_PER_COUNT_TENTH = 0.1;

/** Volts per count of the RAM Voltage / EEP Min·Max Voltage registers for a model. */
function voltPerCount(name) {
  const model = normalizeModelName(name) ?? DEFAULT_MODEL;
  return /^DRS-0[46]/.test(model) ? VOLT_PER_COUNT_TENTH : VOLT_PER_COUNT;
}

/** '0602', '602', 'drs-0602' -> 'DRS-0602' (or null when unknown) */
function normalizeModelName(text) {
  const digits = String(text ?? '').replace(/\D/g, '');
  if (!digits) return null;
  const name = `DRS-${digits.padStart(4, '0')}`;
  return name in MODELS ? name : null;
}

/** EEP addresses 0 and 1 hold the model digits, e.g. (6, 2) -> DRS-0602. */
function modelFromEep(model1, model2) {
  return normalizeModelName(`${String(model1).padStart(2, '0')}${String(model2).padStart(2, '0')}`);
}

/** @returns {ModelSpec} */
function getSpec(name) {
  return MODELS[normalizeModelName(name) ?? DEFAULT_MODEL];
}

const clampAngle = (angle) => Math.max(-SAFE_ANGLE, Math.min(SAFE_ANGLE, Number(angle) || 0));

// Python's round() is banker's rounding; Math.round is half-up. Both agree on every angle the UI
// produces (whole degrees and tenths), which is what the shared tests check.
function angleToPosition(/** @type {ModelSpec} */ spec, angle) {
  const position = Math.round(clampAngle(angle) / spec.degPerCount) + spec.center;
  return Math.max(0, Math.min(spec.maxPosition, position));
}

function positionToAngle(/** @type {ModelSpec} */ spec, position) {
  return Math.round((position - spec.center) * spec.degPerCount * 10) / 10;
}

module.exports = {
  MODELS, DEFAULT_MODEL, SAFE_ANGLE, VOLT_PER_COUNT, VOLT_PER_COUNT_TENTH, voltPerCount,
  normalizeModelName, modelFromEep, getSpec, clampAngle, angleToPosition, positionToAngle,
};
