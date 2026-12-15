// @ts-check
/**
 * Forward kinematics for DR-SIM / OpenJigWare robot designs, without any 3D library, so the same
 * code runs in tests and in the renderer (which hands the matrices to three.js).
 *
 * Mirrors COjwDesigner.OjwDraw_Class, one part after another with one running matrix M (OpenGL
 * style, Y up, millimetres):
 *   reset part            M = I
 *   chain[0..2]           M = M * T(tx,ty,tz) * Ry(pan) * Rx(tilt) * Rz(swing)
 *   joint                 J = rotation about the part's axis (0 pan/Y, 1 tilt/X, 2 swing/Z)
 *                         by angle * (-1)^dir; the part is drawn with M*J*R(angleOffset), and M = M*J
 *                         carries on to every later part until the next reset
 *   own geometry          vertex' = Rz(oswing) * Rx(otilt) * Ry(opan) * vertex + (ox,oy,oz)
 *
 * Matrices are column-major Float64Array(16), the layout three.js Matrix4.fromArray expects.
 * This file is shared by Node (tests) and the browser (ES module import via a small wrapper), so it
 * only uses plain JavaScript.
 */

const DEG = 3.14159 / 180; // OpenJigWare's own pi

function identity() {
  const m = new Float64Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

/** a * b @param {Float64Array} a @param {Float64Array} b */
function multiply(a, b) {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      let s = 0;
      for (let k = 0; k < 4; k += 1) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

function translation(x, y, z) {
  const m = identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

/** @param {0|1|2} axis 0 = Y (pan), 1 = X (tilt), 2 = Z (swing) @param {number} deg */
function rotation(axis, deg) {
  const m = identity();
  if (!deg) return m;
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  if (axis === 0) { m[0] = c; m[2] = -s; m[8] = s; m[10] = c; } // Ry
  else if (axis === 1) { m[5] = c; m[6] = s; m[9] = -s; m[10] = c; } // Rx
  else { m[0] = c; m[1] = s; m[4] = -s; m[5] = c; } // Rz
  return m;
}

/** glRotate(pan, Y); glRotate(tilt, X); glRotate(swing, Z) */
function panTiltSwing(pan, tilt, swing) {
  return multiply(multiply(rotation(0, pan), rotation(1, tilt)), rotation(2, swing));
}

/** The part's own placement: T(o) * Rz * Rx * Ry, the order of COjwDesigner.Rotation. @param {number[]} o */
function offsetMatrix(o) {
  return multiply(translation(o[0], o[1], o[2]),
    multiply(multiply(rotation(2, o[5]), rotation(1, o[4])), rotation(0, o[3])));
}

/**
 * @param {import('./dhf').Part[]} parts
 * @param {(joint: number) => number} jointDegrees angle of a motor, in degrees
 * @returns {Float64Array[]} one world matrix per part (geometry placement included)
 */
function solve(parts, jointDegrees) {
  let m = identity();
  return parts.map((p) => {
    if (p.reset) m = identity();
    for (let k = 0; k < 3; k += 1) {
      const c = p.chain[k];
      if (c.some((v) => v !== 0)) m = multiply(m, multiply(translation(c[0], c[1], c[2]), panTiltSwing(c[3], c[4], c[5])));
    }
    const sign = p.dir % 2 ? -1 : 1;
    const angle = p.joint >= 0 ? jointDegrees(p.joint) : p.angle;
    const axis = /** @type {0|1|2} */ (Math.max(0, Math.min(2, p.axis)));
    const joint = rotation(axis, sign * angle);
    const drawn = multiply(multiply(m, joint), multiply(rotation(axis, sign * p.angleOffset), offsetMatrix(p.offset)));
    m = multiply(m, joint);
    return drawn;
  });
}

const api = { solve, identity, multiply, rotation, translation, offsetMatrix };
if (typeof module !== 'undefined') module.exports = api;
else globalThis.HovisDesign = api;
