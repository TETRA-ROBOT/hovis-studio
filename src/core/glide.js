// @ts-check
'use strict';
/**
 * Keeps a real robot from leaping when it starts to follow the 3D robot. Only at the start: the first pose
 * after its place was read may be far away, so it goes there slowly, and poses that come meanwhile are
 * slowed down, too, until it has caught up. From then on motions run at their own speed.
 * Positions are DRS-0101 counts (0.325° each).
 */

/** Up to this far (15°) is no leap. */
const FAR = 46;
/** Counts per second while catching up (60°/s). */
const SLOW = 185;
/** The longest time one S_JOG can take. */
const MAX_MS = 2856;

class Glide {
  /** @param {() => number} [now] ms */
  constructor(now = () => performance.now()) {
    this.now = now;
    this.forget();
  }

  /** Nobody knows where the robot is: it was moved by hand, by itself, or it is another robot. */
  forget() {
    /** @type {{ from: Map<number, number>, to: Map<number, number>, start: number, ms: number } | null} */
    this.leg = null;
    this.catching = false;
  }

  get known() { return this.leg !== null; }

  /** Where the servos are now; null = no answer. @param {number[]} ids @param {(number | null)[]} positions */
  know(ids, positions) {
    const at = new Map();
    ids.forEach((id, k) => { const p = positions[k]; if (typeof p === 'number') at.set(id, p); });
    this.leg = { from: at, to: at, start: this.now(), ms: 0 };
    this.catching = true;
  }

  /** @returns {Map<number, number>} about where the servos are on their way */
  where() {
    if (!this.leg) return new Map();
    const { from, to, start, ms } = this.leg;
    const k = ms > 0 ? Math.min(1, (this.now() - start) / ms) : 1;
    return new Map([...to].map(([id, p]) => [id, Math.round((from.get(id) ?? p) + (p - (from.get(id) ?? p)) * k)]));
  }

  /** The time to give the robot for its next pose. @param {{ id: number, position: number }[]} targets @param {number} ms @returns {number} */
  next(targets, ms) {
    const from = this.where();
    let time = ms;
    if (this.catching) {
      // A servo that did not answer may be anywhere: the longest time.
      const far = Math.max(0, ...targets.map((t) => { const p = from.get(t.id); return p === undefined ? Infinity : Math.abs(t.position - p); }));
      const need = far > FAR ? Math.min(MAX_MS, (far / SLOW) * 1000) : 0;
      if (need > ms) time = need;
      else this.catching = false;
    }
    this.leg = { from, to: new Map([...from, ...targets.map((t) => /** @type {[number, number]} */ ([t.id, t.position]))]), start: this.now(), ms: time };
    return time;
  }

  /** Where to stop while still catching up: the 3D robot is somewhere else then. null = it goes with the 3D robot already. */
  brake() {
    if (!this.catching) return null;
    const at = [...this.where()].map(([id, position]) => ({ id, position }));
    this.forget();
    return at;
  }
}

module.exports = { Glide, FAR, SLOW, MAX_MS };
