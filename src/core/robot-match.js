// @ts-check
'use strict';
/**
 * Is the robot on the cable the one that was chosen? HOVIS robots look alike to the controller (all DRS-0101),
 * but each has its own set of servo IDs. Joints of the same number turn another way in another robot, so poses
 * made for one must not go to the other.
 */

const upTo = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);

/** Named as in the robot list. @type {readonly (readonly [string, readonly number[]])[]} */
const ROBOTS = Object.freeze([
  ['HOVIS Lite 20축', upTo(20)],
  ['HOVIS Lite 19축', upTo(19)],
  ['HOVIS Lite 19축 (머리 없음)', [...upTo(18), 19]],
  ['HOVIS Lite 18축', upTo(18)],
  ['HOVIS Fighter 17축', upTo(17)],
  ['HOVIS Lite 16축', upTo(16)],
]);

/** Every ID a HOVIS robot may have. */
const ALL = Object.freeze(upTo(20));

const same = (/** @type {readonly number[]} */ a, /** @type {readonly number[]} */ b) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * @param {number[]} chosen the chosen robot's servo IDs @param {number[]} present the ones that answered
 * @returns {{ robot: string, extra: number[], missing: number[], count: number } | null} null = nothing speaks against it.
 *   robot: which one it seems to be, '' when unknown. A servo that is only silent does not make it another robot,
 *   unless the rest is exactly one.
 */
function otherRobot(chosen, present) {
  const extra = present.filter((id) => !chosen.includes(id));
  const missing = chosen.filter((id) => !present.includes(id));
  if (!present.length || (!extra.length && !missing.length)) return null;
  const robot = ROBOTS.find(([, ids]) => same(ids, present))?.[0] ?? '';
  return extra.length || robot ? { robot, extra, missing, count: present.length } : null;
}

module.exports = { ROBOTS, ALL, otherRobot };
