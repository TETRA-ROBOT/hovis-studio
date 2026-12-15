// @ts-check
/**
 * Motion timing shared by Node (tests, main process) and the page (loaded as a classic script,
 * exposed as globalThis.HovisTimeline). Frames move from the previous pose to their own positions in
 * `time` ms; the next frame starts `time + delay` ms after this one (negative delay = overlap).
 */

/** @param {{ time: number, delay: number }[]} frames @param {number} index */
function frameStart(frames, index) {
  let t = 0;
  for (let i = 0; i < index; i += 1) t += Math.max(0, frames[i].time + frames[i].delay);
  return t;
}

/** Total play time in ms; the last frame's own time counts in full. @param {{ time: number, delay: number }[]} frames */
function duration(frames) {
  return frames.length ? frameStart(frames, frames.length - 1) + frames[frames.length - 1].time : 0;
}

/**
 * Pose at time t. @param {{ positions: number[], time: number, delay: number }[]} frames
 * @param {number} t ms @param {number[]} start pose before the first frame
 */
function poseAt(frames, t, start) {
  let pose = start.slice();
  let begin = 0;
  for (const f of frames) {
    if (t < begin || (t === begin && f.time > 0)) break;
    const k = f.time > 0 ? Math.min(1, (t - begin) / f.time) : 1;
    pose = pose.map((p, i) => (i < f.positions.length ? p + (f.positions[i] - p) * k : p));
    begin += Math.max(0, f.time + f.delay);
  }
  return pose;
}

/** Index of the frame playing at time t. @param {{ time: number, delay: number }[]} frames @param {number} t */
function frameAt(frames, t) {
  let begin = 0;
  for (let i = 0; i < frames.length; i += 1) {
    const next = begin + Math.max(0, frames[i].time + frames[i].delay);
    if (t < next || i === frames.length - 1) return i;
    begin = next;
  }
  return -1;
}

const HovisTimeline = { frameStart, duration, poseAt, frameAt };
if (typeof module !== 'undefined') module.exports = HovisTimeline;
else globalThis.HovisTimeline = HovisTimeline;
