// @ts-check
/**
 * From the playground to the Studio: puts a motion made with a few servos on one of the Studio's 3D
 * robots. Shared by Node (tests) and the page (classic script, globalThis.HovisMotionBridge).
 *
 * The playground stores the angle each servo turns to, the Studio stores servo positions per axis.
 * Both use the same servo, so the position is simply centre + angle / 0.325; the joint may then turn
 * the other way in 3D when it is mounted that way, exactly as the real one would.
 */

/** Degrees per count of the servos the Studio's robots use (DRS-0101/0201, see core/servo/models.js). */
const DEG_PER_COUNT = 0.325;

/** @typedef {{ seconds: number, hold?: number, angles: Record<string, number> }} PlayFrame */

/** Servo numbers a motion moves, in order. @param {{ frames: PlayFrame[] }} motion */
function servoIds(motion) {
  const ids = new Set(motion.frames.flatMap((f) => Object.keys(f.angles ?? {}).map(Number)));
  return [...ids].sort((a, b) => a - b);
}

/**
 * Which axis each servo becomes: its own number when the robot has that axis for all of them,
 * otherwise one after another. @param {number[]} ids @param {number} axes @returns {Map<number, number>}
 */
function mapServos(ids, axes) {
  const same = ids.every((id) => id < axes);
  return new Map(ids.slice(0, axes).map((id, i) => [id, same ? id : i]));
}

/** Allowed servo positions of an axis. @param {any} m a motor of the Studio's robot @returns {[number, number]} */
function positionRange(m) {
  if (!m.limitDown && !m.limitUp) return [0, 1023];
  const sign = m.dir ? -1 : 1;
  const ends = [m.limitDown, m.limitUp].map((deg) => m.center + (sign * deg * m.mechMove) / m.mechAngle);
  return [Math.max(0, Math.ceil(Math.min(...ends))), Math.min(1023, Math.floor(Math.max(...ends)))];
}

/**
 * @param {{ frames: PlayFrame[] }} motion from the playground
 * @param {{ motorCount: number, motors: any[] }} robot of the Studio
 * @param {number[]} home positions of the axes the motion does not move
 * @returns {{ motion: any, clamped: number, axes: Map<number, number> }} the motion in the Studio's format
 */
function toStudioMotion(motion, robot, home) {
  const n = robot.motorCount;
  const axes = mapServos(servoIds(motion), n);
  let clamped = 0;
  let pose = home.slice(0, n);
  const frames = motion.frames.map((f) => {
    pose = pose.slice();
    for (const [id, angle] of Object.entries(f.angles ?? {})) {
      const axis = axes.get(Number(id));
      if (axis === undefined) continue;
      const m = robot.motors[axis];
      const want = Math.round(m.center + Number(angle) / DEG_PER_COUNT);
      const [lo, hi] = positionRange(m);
      pose[axis] = Math.max(lo, Math.min(hi, want));
      if (pose[axis] !== want) clamped += 1;
    }
    return {
      flag: 1, positions: pose, time: Math.round(f.seconds * 1000), delay: Math.round((f.hold ?? 0) * 1000),
      extra: new Array(30).fill(0),
    };
  });
  return {
    motion: { name: '', axes: n, kind: 2, header: new Array(41).fill(0), trailer: [70, 69], sourceFrames: frames.length, frames },
    clamped, axes,
  };
}

/** Robots that fit a motion, closest number of joints first. @template {{ dof?: number, missing?: boolean }} R @param {R[]} robots @param {number} servos @returns {R[]} */
function suggestRobots(robots, servos) {
  return robots.filter((r) => !r.missing && (r.dof ?? 0) >= servos).sort((a, b) => (a.dof ?? 0) - (b.dof ?? 0));
}

const HovisMotionBridge = { servoIds, mapServos, positionRange, toStudioMotion, suggestRobots };
if (typeof module !== 'undefined') module.exports = HovisMotionBridge;
else globalThis.HovisMotionBridge = HovisMotionBridge;
