// @ts-check
'use strict';
/**
 * DR-SIM robot files (*.dhf, "DHF1.3"). Read by OpenJigWare's COjwDesigner.DataFileOpen:
 *
 *   "DHF1.3" | int16 modelNo | char[21] name (cp949) | int32 backColor | int16 motorCount
 *   float initAngle[3] (pan, tilt, swing) | float initPos[3] | float viewScale
 *   256 motor records of 90 bytes, indexed by motor ID:
 *     int16 id, dir | float limitUp, limitDown | int16 center, mechMove | float mechAngle
 *     float initAngle, initAngle2 | int16 interferenceAxis | float w, interferenceW, posRight,
 *     posLeft, interferenceFront, interferenceRear | char[32] nickName | int16 group, mirror
 *   "HE" | 512 x (int16 len + group name, int16 len + kinematics, int16 len + inverse kinematics)
 *   "KE" | uint16 len + design text | int16 len + comment | 2 trailing bytes
 *
 * The design text is one line per drawn part; see parseDesignLine.
 */

const RECORD_SIZE = 90;

/** cp949 text without a dependency: Electron and Node 22 ship full ICU, so TextDecoder knows it. */
const decoder = new TextDecoder('euc-kr');
/** @param {Buffer} b */
function text(b) {
  const end = b.indexOf(0);
  return decoder.decode(end < 0 ? b : b.subarray(0, end));
}

/**
 * @typedef {{ id: number, dir: number, limitUp: number, limitDown: number, center: number,
 *   mechMove: number, mechAngle: number, initAngle: number, initAngle2: number, nickName: string,
 *   group: number, mirror: number }} Motor
 */

/** @param {Buffer} buf */
function parseDhf(buf) {
  const version = buf.subarray(0, 6).toString('latin1');
  if (!/^DHF1\.\d$/.test(version)) throw new Error('not a DR-SIM robot file (.dhf)');
  let o = 6;
  const modelNo = buf.readInt16LE(o); o += 2;
  const name = text(buf.subarray(o, o + 21)); o += 21;
  const backColor = buf.readInt32LE(o); o += 4;
  const motorCount = buf.readInt16LE(o); o += 2;
  const initAngle = [buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)]; o += 12;
  const initPos = [buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)]; o += 12;
  const viewScale = buf.readFloatLE(o); o += 4;
  /** @type {Motor[]} */
  const motors = [];
  for (let i = 0; i < 256; i += 1) {
    const r = buf.subarray(o, o + RECORD_SIZE); o += RECORD_SIZE;
    motors.push({
      id: r.readInt16LE(0), dir: r.readInt16LE(2), limitUp: r.readFloatLE(4), limitDown: r.readFloatLE(8),
      center: r.readInt16LE(12), mechMove: r.readInt16LE(14), mechAngle: r.readFloatLE(16),
      initAngle: r.readFloatLE(20), initAngle2: r.readFloatLE(24),
      nickName: text(r.subarray(54, 86)), group: r.readInt16LE(86), mirror: r.readInt16LE(88),
    });
  }
  if (buf.subarray(o, o + 2).toString('latin1') !== 'HE') throw new Error('robot file: group section missing');
  o += 2;
  /** @type {{ name: string, kinematics: string, inverse: string }[]} */
  const groups = [];
  for (let i = 0; i < 512; i += 1) {
    const parts = [];
    for (let k = 0; k < 3; k += 1) {
      const n = buf.readInt16LE(o); o += 2;
      parts.push(decoder.decode(buf.subarray(o, o + n))); o += n;
    }
    if (parts.some(Boolean)) groups[i] = { name: parts[0], kinematics: parts[1], inverse: parts[2] };
  }
  if (buf.subarray(o, o + 2).toString('latin1') !== 'KE') throw new Error('robot file: design section missing');
  o += 2;
  const designLength = buf.readUInt16LE(o); o += 2;
  const design = decoder.decode(buf.subarray(o, o + designLength)); o += designLength;
  const commentLength = buf.readInt16LE(o); o += 2;
  const comment = decoder.decode(buf.subarray(o, o + commentLength));
  return {
    version, modelNo, name, backColor, motorCount, initAngle, initPos, viewScale,
    motors: motors.slice(0, Math.max(motorCount, 0)), groups, design, comment,
    parts: parseDesign(design),
  };
}

/**
 * @typedef {{ joint: number, color: number, model: number, filled: boolean, texture: number,
 *   reset: boolean, size: number[], axis: number, dir: number, angle: number, angleOffset: number,
 *   offset: number[], chain: number[][], pick: number[], caption: string }} Part
 */

/**
 * One design line, as written by COjwDesigner.ClassToString:
 *
 *   [joint],color,model,filled,texture,reset,[w,h,d,thick,gap],[axis,dir,angle,angleOffset],
 *   [ox,oy,oz,opan,otilt,oswing],5 x (tx,ty,tz,pan,tilt,swing)],[pickA,pickB,pickC,[ik],[s0,s1],[type,mouse],caption]
 *
 * joint  motor ID that turns this part and everything drawn after it (-1 = none)
 * model  0..4095 built-in primitive, 4096+n = mesh n (n.dat)
 * reset  1 = start again from the robot origin; 0 = continue from the previous part
 * chain  translations/rotations applied before the part and kept for the following parts
 * offset placement of this part's own geometry only
 *
 * @param {string} line @returns {Part | null}
 */
function parseDesignLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[')) return null;
  // The fifth ']' closes the number list; everything after is the pick group and caption.
  let pos = -1;
  for (let k = 0; k < 5; k += 1) {
    pos = trimmed.indexOf(']', pos + 1);
    if (pos < 0) return null;
  }
  const nums = (trimmed.slice(0, pos).match(/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g) || []).map(Number);
  if (nums.length < 21) return null;
  const at = (i) => (i < nums.length ? nums[i] : 0);
  const chain = [];
  for (let k = 0; k < 5; k += 1) chain.push([0, 1, 2, 3, 4, 5].map((j) => at(21 + k * 6 + j)));
  // Pick group: match brackets, so a trailing "// ([P],T,S)" comment is ignored.
  let tail = trimmed.slice(pos + 1);
  const start = tail.indexOf('[');
  let depth = 0;
  let end = tail.length;
  for (let i = start; i >= 0 && i < tail.length; i += 1) {
    if (tail[i] === '[') depth += 1;
    else if (tail[i] === ']') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  tail = start < 0 ? '' : tail.slice(start + 1, end);
  const m = tail.match(/^\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*\[[^\]]*\]\s*,\s*\[[^\]]*\]\s*(?:,\s*\[[^\]]*\])?\s*,?(.*)$/);
  return {
    joint: at(0), color: at(1), model: at(2), filled: at(3) !== 0, texture: at(4), reset: at(5) !== 0,
    size: [at(6), at(7), at(8), at(9), at(10)],
    axis: at(11), dir: at(12), angle: at(13), angleOffset: at(14),
    offset: [at(15), at(16), at(17), at(18), at(19), at(20)],
    chain,
    pick: m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0],
    caption: m ? m[4].trim() : '',
  };
}

/** @param {string} design @returns {Part[]} */
function parseDesign(design) {
  return design.split(/\r?\n/).map(parseDesignLine)
    .filter(/** @returns {p is Part} */ (p) => p !== null);
}

/**
 * Motor position (0..mechMove) to the joint angle the design uses: 0 at the centre position,
 * mirrored when dir is 1 (DR-SIM's evdToAngle; angleToEvd is the inverse). Same rule as the page's
 * viewer.js. initAngle is not part of it: DR-SIM only uses it as the angle of its starting pose.
 * @param {Motor} m @param {number} raw
 */
function rawToDegrees(m, raw) {
  const sign = m.dir ? -1 : 1;
  return (sign * (raw - m.center) * m.mechAngle) / m.mechMove;
}

/** @param {Motor} m @param {number} deg */
function degreesToRaw(m, deg) {
  const sign = m.dir ? -1 : 1;
  return Math.round(m.center + (sign * deg * m.mechMove) / m.mechAngle);
}

/** Servo position of DR-SIM's starting pose: every joint at its initAngle. @param {Motor} m */
function initPoseRaw(m) {
  return degreesToRaw(m, m.initAngle || 0);
}

module.exports = { parseDhf, parseDesign, parseDesignLine, rawToDegrees, degreesToRaw, initPoseRaw };
