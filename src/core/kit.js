// @ts-check
'use strict';
/**
 * Built-in virtual robots ("kits") that need no DR-SIM: the HOVIS Lite application models
 * (1 to 12 DOF) and humanoids, described as a small tree of links in kits/*.json and turned here
 * into the same part list the DR-SIM robots use (see design.js), so one renderer, one motion
 * editor and one downloader serve both.
 *
 * Kit file (millimetres, Y up, the robot faces +Z, X is the robot's left):
 * {
 *   "id": "1dof-windmill", "dof": 1, "order": 10,
 *   "name": { "ko": "...", "en": "..." }, "summary": { "ko": "...", "en": "..." },
 *   "source": "where the shape and steps come from (manual file name)",
 *   "links": [
 *     { "name": "base", "parent": null, "at": [x, y, z], "rot": [pan, tilt, swing],
 *       "joint": null | { "id": 0, "axis": "y" | "x" | "z", "dir": 0 | 1, "limit": [lo, hi], "label": { "ko", "en" } },
 *       "shapes": [ { "type": "servo" | "box" | "cyl" | "ball" | "wheel", "size": [...], "at": [x, y, z],
 *                     "rot": [pan, tilt, swing], "color": "servo" | "frame" | "plate" | "rubber" | "accent" | "#rrggbb" } ] }
 *   ],
 *   "steps": [ { "title": { "ko", "en" }, "text": { "ko", "en" }, "show": ["base", ...], "highlight": ["..."] } ],
 *   "demo": { "name": { "ko", "en" }, "frames": [ { "ms": 800, "deg": { "0": 30 } } ] }
 * }
 *
 * A link's frame = parent frame * T(at) * Ry(pan) * Rx(tilt) * Rz(swing) * R(joint axis, angle).
 * Shapes are placed in the link frame. Shape sizes:
 *   servo  []                 DRS-0101 body 24 (X) x 45 (Y) x 32 (Z) centred on "at"; its output horn is a
 *                             disc on the +Z face, 11 mm above the body centre. Turn it with "rot" so the
 *                             horn axis lines up with the joint it drives.
 *   box    [w, h, d]          along X, Y, Z
 *   cyl    [radius, length]   axis along Y
 *   ball   [radius]
 *   wheel  [radius, width]    axis along X
 */

const COLORS = {
  servo: 0xff33363d, frame: 0xffe8c21c, plate: 0xfff1f2f4, rubber: 0xff2b2b2b, accent: 0xff2f6fed, horn: 0xffd9dbe0,
};
const AXIS = { y: 0, x: 1, z: 2 };
const SHAPE_MODEL = { box: 0, cyl: 1, ball: 2 };
/** Parts with this model carry a transform only and are never drawn. */
const GHOST = 99;
const SERVO = { w: 24, h: 45, d: 32, hornUp: 11, hornR: 10, hornT: 3 };

class KitError extends Error {}

function color(c) {
  if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return (0xff000000 | parseInt(c.slice(1), 16)) | 0;
  return (COLORS[c] ?? COLORS.frame) | 0;
}

const zero6 = () => [0, 0, 0, 0, 0, 0];
const vec = (v, n) => (Array.isArray(v) ? [...v, ...Array(n).fill(0)].slice(0, n).map(Number) : Array(n).fill(0));

/** @returns {import('./dhf').Part} */
function part(o) {
  return {
    joint: -1, color: COLORS.frame, model: GHOST, filled: true, texture: -1, reset: false, size: [0, 0, 0, 0, 0],
    axis: 0, dir: 0, angle: 0, angleOffset: 0, offset: zero6(),
    chain: [zero6(), zero6(), zero6(), zero6(), zero6()], pick: [0, 0, 0], caption: '', ...o,
  };
}

/** Drawn parts for one shape, in the link frame. */
function shapeParts(s, caption) {
  const at = vec(s.at, 3);
  const rot = vec(s.rot, 3);
  const placed = (model, size, local, extra = {}) => part({ model, size: [...size, 0, 0, 0].slice(0, 5), color: color(s.color), caption, offset: [...local, ...rot], ...extra });
  switch (s.type) {
    case 'servo': {
      // The horn sits on the body's +Z face; place it through the shape's own rotation.
      const r = rotate(rot, [0, SERVO.hornUp, SERVO.d / 2 + SERVO.hornT / 2]);
      return [
        part({ model: 0, size: [SERVO.w, SERVO.h, SERVO.d, 0, 0], color: color(s.color ?? 'servo'), caption, offset: [...at, ...rot] }),
        part({ model: 1, size: [SERVO.hornR, SERVO.hornT, 0, 0, 0], color: COLORS.horn, caption,
          offset: [at[0] + r[0], at[1] + r[1], at[2] + r[2], ...hornRot(rot)] }),
      ];
    }
    case 'wheel': {
      const [radius, width] = vec(s.size, 2);
      // Cylinder axis is Y; a swing of 90 lays it along X before the shape's own rotation.
      return [placed(1, [radius, width], at, { offset: [...at, ...compose(rot, [0, 0, 90])], color: color(s.color ?? 'rubber') })];
    }
    case 'box': case 'cyl': case 'ball':
      return [placed(SHAPE_MODEL[s.type], vec(s.size, 3), at)];
    default:
      throw new KitError(`unknown shape type ${s.type}`);
  }
}

// --- small rotation helpers (degrees, same order as design.offsetMatrix: Rz * Rx * Ry) ---
const RAD = Math.PI / 180;
function matOf([pan, tilt, swing]) {
  const ry = [[Math.cos(pan * RAD), 0, Math.sin(pan * RAD)], [0, 1, 0], [-Math.sin(pan * RAD), 0, Math.cos(pan * RAD)]];
  const rx = [[1, 0, 0], [0, Math.cos(tilt * RAD), -Math.sin(tilt * RAD)], [0, Math.sin(tilt * RAD), Math.cos(tilt * RAD)]];
  const rz = [[Math.cos(swing * RAD), -Math.sin(swing * RAD), 0], [Math.sin(swing * RAD), Math.cos(swing * RAD), 0], [0, 0, 1]];
  return mul(mul(rz, rx), ry);
}
function mul(a, b) {
  return a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
}
function rotate(rot, v) {
  const m = matOf(rot);
  return m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
}
/** Euler (pan, tilt, swing) of R(rot) * R(extra), decomposed for the Rz * Rx * Ry order. */
function compose(rot, extra) {
  const m = mul(matOf(rot), matOf(extra));
  // m = Rz(s) Rx(t) Ry(p): m[2][1] = sin t
  const tilt = Math.asin(Math.max(-1, Math.min(1, m[2][1])));
  let pan; let swing;
  if (Math.abs(Math.cos(tilt)) > 1e-6) {
    pan = Math.atan2(-m[2][0], m[2][2]);
    swing = Math.atan2(-m[0][1], m[1][1]);
  } else {
    pan = Math.atan2(m[0][2], m[0][0]);
    swing = 0;
  }
  return [pan / RAD, tilt / RAD, swing / RAD];
}
/** The horn disc's axis (cylinder Y) must follow the body's +Z. */
const hornRot = (rot) => compose(rot, [0, 90, 0]);

/** @param {any} spec */
function validate(spec) {
  const fail = (m) => { throw new KitError(`${spec?.id ?? 'kit'}: ${m}`); };
  if (!spec || typeof spec !== 'object') fail('not an object');
  if (!/^[a-z0-9-]+$/.test(spec.id || '')) fail('id must be lowercase letters, digits and -');
  if (!spec.name?.ko || !spec.name?.en) fail('name.ko and name.en are required');
  if (!Array.isArray(spec.links) || !spec.links.length) fail('links missing');
  const names = new Set();
  const ids = [];
  for (const l of spec.links) {
    if (!l.name || names.has(l.name)) fail(`link name missing or repeated: ${l.name}`);
    if (l.parent != null && !names.has(l.parent)) fail(`link ${l.name}: parent ${l.parent} must come earlier`);
    names.add(l.name);
    if (l.joint) {
      if (!Number.isInteger(l.joint.id) || l.joint.id < 0 || l.joint.id > 252) fail(`link ${l.name}: joint id`);
      if (!(l.joint.axis in AXIS)) fail(`link ${l.name}: joint axis must be x, y or z`);
      if (!l.joint.label?.ko) fail(`link ${l.name}: joint label.ko`);
      ids.push(l.joint.id);
    }
    for (const s of l.shapes || []) if (!['servo', 'box', 'cyl', 'ball', 'wheel'].includes(s.type)) fail(`link ${l.name}: shape type ${s.type}`);
  }
  const sorted = [...ids].sort((a, b) => a - b);
  if (sorted.some((v, i) => v !== i)) fail(`joint ids must be 0..${ids.length - 1} without gaps (got ${sorted.join(',')})`);
  if (spec.dof !== ids.length) fail(`dof ${spec.dof} but ${ids.length} joints`);
  for (const [i, st] of (spec.steps || []).entries()) {
    if (!st.title?.ko || !st.text?.ko) fail(`step ${i + 1}: title.ko and text.ko`);
    for (const n of [...(st.show || []), ...(st.highlight || [])]) if (!names.has(n)) fail(`step ${i + 1}: unknown link ${n}`);
  }
  for (const [i, f] of (spec.demo?.frames || []).entries()) {
    for (const k of Object.keys(f.deg || {})) if (!ids.includes(Number(k))) fail(`demo frame ${i + 1}: joint ${k}`);
  }
  return spec;
}

/**
 * @param {any} spec a kit file, already parsed
 * @returns {{ id: string, name: string, family: 'kit', motorCount: number, motors: import('./dhf').Motor[],
 *   parts: import('./dhf').Part[], partLinks: string[], meshes: {}, canDownload: boolean, kit: any }}
 */
function kitRobot(spec, lang = 'ko') {
  validate(spec);
  const byName = new Map(spec.links.map((l) => [l.name, l]));
  const pathTo = (l) => {
    const out = [];
    for (let cur = l; cur; cur = cur.parent != null ? byName.get(cur.parent) : null) out.unshift(cur);
    return out;
  };
  /** @type {import('./dhf').Part[]} */
  const parts = [];
  const partLinks = [];
  for (const l of spec.links) {
    if (!(l.shapes || []).length) continue;
    pathTo(l).forEach((a, i) => {
      parts.push(part({
        reset: i === 0, chain: [[...vec(a.at, 3), ...vec(a.rot, 3)], zero6(), zero6(), zero6(), zero6()],
        joint: a.joint ? a.joint.id : -1, axis: a.joint ? AXIS[a.joint.axis] : 0, dir: a.joint?.dir ? 1 : 0,
      }));
      partLinks.push(l.name);
    });
    for (const s of l.shapes) {
      for (const p of shapeParts(s, l.name)) {
        parts.push(p);
        partLinks.push(l.name);
      }
    }
  }
  const joints = spec.links.filter((l) => l.joint).sort((a, b) => a.joint.id - b.joint.id);
  const motors = joints.map((l) => ({
    id: l.joint.id, dir: 0, limitUp: l.joint.limit?.[1] ?? 150, limitDown: l.joint.limit?.[0] ?? -150,
    center: 512, mechMove: 1024, mechAngle: 333, initAngle: 0, initAngle2: 0,
    nickName: l.joint.label[lang] || l.joint.label.ko, group: 0, mirror: -1,
  }));
  return {
    id: `kit:${spec.id}`, name: spec.name[lang] || spec.name.ko, family: 'kit', motorCount: motors.length, motors,
    parts, partLinks, meshes: {}, canDownload: true, kit: spec,
  };
}

module.exports = { kitRobot, validate, KitError, GHOST, COLORS, SERVO };
