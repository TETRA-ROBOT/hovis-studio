'use strict';
// The definition files move the way their sources do: HOVIS Lite like the assembly kit, Arm S like
// the design files it was drawn with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseRobot, jointByName, servoTargets, jointAngle } = require('../src/core/robot-def');
const FK = require('../src/core/robot-fk');
const { solve } = require('../src/core/design');
const { kitRobot, GHOST } = require('../src/core/kit');
const spec = require('../src/kits/20-humanoid-20.json');
const reference = require('./fixtures/arm_s_reference.json');

const ROBOTS = path.join(__dirname, '..', 'src', 'robots');
const load = (id) => ({
  def: parseRobot(fs.readFileSync(path.join(ROBOTS, id, 'robot.yaml'), 'utf8')),
  shape: JSON.parse(fs.readFileSync(path.join(ROBOTS, id, 'shape.json'), 'utf8')),
});
const lite = load('hovis_lite');
const arm = load('arm_s');

/** Same matrix (column-major), millimetres and direction cosines. */
function near(actual, expected, slack, what) {
  for (let i = 0; i < 16; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= slack, `${what}: number ${i} is ${actual[i]}, expected ${expected[i]}`);
  }
}
/** Repeatable random numbers. */
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}
/** Angles all over the range, both ends included. */
function anglesOf(def, next) {
  return Object.fromEntries(def.joints.map((j) => {
    const [lo, hi] = j.limit;
    const r = next();
    return [j.name, r < 0.1 ? lo : r > 0.9 ? hi : lo + (hi - lo) * next()];
  }));
}

// ─── HOVIS Lite and the kit ──────────────────────────────────────

const kit = kitRobot(spec);
const kitJoints = new Map(spec.links.filter((l) => l.joint).map((l) => [l.joint.id, l]));
/** Kit x left, y up, z forward → robot x forward, y left, z up. */
const PLACE = Float64Array.from([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
const BACK = Float64Array.from([0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
const toRos = (m) => FK.multiply(FK.multiply(PLACE, m), BACK);

/**
 * Kit servo (middle of the body, y along the body, horn towards z) in our servo frame (origin on the
 * output axis, +X along the body, horn towards +Z), with the axes in the order toRos leaves them.
 */
const BODY = Float64Array.from([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 11, 0, 0, 1]);

/** Kit link → link of robot.yaml, found through the joints only. */
const linkOf = new Map();
for (const l of spec.links) {
  const joint = l.joint && lite.def.joints.find((j) => j.servos[0].id === l.joint.id);
  linkOf.set(l.name, joint ? joint.child : l.parent === null ? 'pelvis' : linkOf.get(l.parent));
}

test('HOVIS Lite: ids, directions, limits, labels and the tree are the kit\'s', () => {
  assert.equal(lite.def.joints.length, 20);
  for (const joint of lite.def.joints) {
    const [servo] = joint.servos;
    const link = kitJoints.get(servo.id);
    const want = link.joint;
    assert.equal(joint.servos.length, 1);
    assert.equal(servo.dir, want.dir ? -1 : 1, `${joint.name}: dir`);
    assert.equal(servo.zero, kit.motors[servo.id].center, `${joint.name}: zero`);
    // The kit writes its limits in motor degrees.
    assert.deepEqual(want.limit.map((v) => v * servo.dir + 0).sort((a, b) => a - b), joint.limit, `${joint.name}: limit`);
    assert.equal(joint.label.ko, want.label.ko);
    assert.equal(want.label.en, `${joint.label.en} (${servo.name.replace('_', '.')})`);
    assert.equal(joint.parent, linkOf.get(link.parent), `${joint.name}: parent`);
  }
  assert.deepEqual([...new Set(lite.def.joints.map((j) => j.servos[0].id))].sort((a, b) => a - b), [...Array(20).keys()]);
});

test('HOVIS Lite: every link is where the kit puts it, at 300 random angle sets', () => {
  const next = random(20);
  for (let round = 0; round < 300; round += 1) {
    const deg = round ? anglesOf(lite.def, next) : {};
    const motor = new Map(lite.def.joints.map((j) => [j.servos[0].id, j.servos[0].dir * (deg[j.name] ?? 0)]));
    const drawn = solve(kit.parts, (id) => motor.get(id));
    const links = FK.linkTransforms(lite.def, deg);
    let compared = 0;
    kit.parts.forEach((p, i) => {
      // The last bare part before a link's shapes carries the link's own frame.
      if (p.model !== GHOST || kit.parts[i + 1].model === GHOST) return;
      // design.js counts with OpenJigWare's pi, 3.14159: up to 0.002 mm at the end of a leg.
      near(links[linkOf.get(kit.partLinks[i])], toRos(drawn[i]), 0.005, `round ${round}, ${kit.partLinks[i]}`);
      compared += 1;
    });
    assert.equal(compared, spec.links.length);
  }
});

test('HOVIS Lite: shape.json draws every box and servo where the kit does, in the kit\'s colours', () => {
  const deg = anglesOf(lite.def, random(5));
  const motor = new Map(lite.def.joints.map((j) => [j.servos[0].id, j.servos[0].dir * deg[j.name]]));
  const drawn = solve(kit.parts, (id) => motor.get(id));
  const links = FK.linkTransforms(lite.def, deg);
  const taken = Object.fromEntries(Object.keys(lite.shape.links).map((l) => [l, 0]));
  let boxes = 0;
  let servos = 0;
  kit.parts.forEach((p, i) => {
    if (p.model !== 0) return; // boxes and servo bodies; horns belong to the servo
    const link = linkOf.get(kit.partLinks[i]);
    const s = lite.shape.links[link][taken[link]];
    taken[link] += 1;
    const at = FK.multiply(links[link], FK.fromAtRpy(s.at, s.rpy));
    const want = toRos(drawn[i]);
    if (s.type === 'servo') {
      near(FK.multiply(at, BODY), want, 0.005, s.servo);
      servos += 1;
    } else {
      near(at, want, 0.005, `${link}, shape ${taken[link]}`);
      assert.deepEqual(s.size, [p.size[2], p.size[0], p.size[1]]);
      assert.equal(parseInt(s.color.slice(1), 16), p.color & 0xffffff);
      boxes += 1;
    }
  });
  assert.deepEqual([servos, boxes], [20, 62]);
});

test('HOVIS Lite: the arm poses are the ones of the kit\'s demo, with straight legs', () => {
  const pose = (id) => lite.def.poses.find((p) => p.id === id).deg;
  for (const [id, frame] of [['attention', 0], ['hands_up', 2], ['hello', 3]]) {
    const { deg } = spec.demo.frames[frame];
    for (const joint of lite.def.joints) {
      const [servo] = joint.servos;
      const isArm = joint.group.endsWith('_arm');
      if (!isArm) assert.equal(pose(id)[joint.name], 0, `${id}: only the arms move`);
      else assert.ok(Math.abs(servo.dir * pose(id)[joint.name] - deg[servo.id]) < 7.5, `${id}: ${joint.name}`);
    }
  }
  // Hands beside the body, above the head, and one of each.
  const hands = (id) => ['right_forearm', 'left_forearm'].map((l) => FK.linkTransforms(lite.def, pose(id))[l][14]);
  assert.ok(hands('attention').every((z) => z < -30));
  assert.ok(hands('hands_up').every((z) => z > 100));
  assert.ok(hands('hello')[0] > 100 && hands('hello')[1] < 0);
});

// ─── Arm S and its design files ──────────────────────────────────

const LINK = { base: 'base', yaw: 'turret', shoulder: 'upper_arm', elbow: 'forearm', wpitch: 'wrist', wroll: 'palm', J6_: 'jaw' };
const JOINT = { yaw: 'base_yaw', shoulder: 'shoulder', elbow: 'elbow', wpitch: 'wrist_pitch', wroll: 'wrist_roll', J6_: 'gripper' };
/** Three rows of a matrix → column-major. */
const fromRows = ([a, b, c]) => Float64Array.from([a[0], b[0], c[0], 0, a[1], b[1], c[1], 0, a[2], b[2], c[2], 0, a[3], b[3], c[3], 1]);

test('Arm S: joints have the parents, axes and collision-checked limits of the design', () => {
  const frames = FK.jointFrames(arm.def);
  assert.equal(arm.def.joints.length, Object.keys(reference.joints).length);
  for (const [name, want] of Object.entries(reference.joints)) {
    const joint = jointByName(arm.def, JOINT[name]);
    assert.equal(joint.child, LINK[name]);
    assert.equal(joint.parent, LINK[want.parent]);
    assert.deepEqual(joint.axis, want.axis);
    assert.deepEqual(joint.limit, want.checked);
    assert.ok(joint.limit[0] >= want.designed[0] && joint.limit[1] <= want.designed[1]);
    assert.ok(joint.servos.some((s) => s.name === want.servo));
    frames[joint.name].origin.forEach((v, k) => assert.ok(Math.abs(v - want.at[k]) < 1e-6, `${name} at ${frames[joint.name].origin}`));
  }
});

test('Arm S: links move like the design', () => {
  assert.equal(reference.poses.length, 5);
  for (const { deg, links } of reference.poses) {
    const at = FK.linkTransforms(arm.def, Object.fromEntries(Object.entries(deg).map(([n, v]) => [JOINT[n], v])));
    for (const [link, rows] of Object.entries(links)) near(at[LINK[link]], fromRows(rows), 1e-4, link);
  }
  const ready = arm.def.poses.find((p) => p.id === 'ready').deg;
  for (const [n, v] of Object.entries(reference.poses[0].deg)) assert.equal(ready[JOINT[n]], v);
});

test('Arm S: servos sit where the design puts them, with the right model', () => {
  const at = FK.linkTransforms(arm.def);
  const drawn = Object.entries(arm.shape.links).flatMap(([link, shapes]) => shapes.filter((s) => s.type === 'servo').map((s) => ({ link, ...s })));
  assert.equal(drawn.length, 7);
  for (const s of drawn) {
    const want = reference.servos[s.servo];
    assert.equal(s.link, LINK[want.link]);
    assert.equal(s.model, want.model);
    assert.equal(arm.def.joints.flatMap((j) => j.servos).find((v) => v.name === s.servo).model, want.model);
    near(FK.multiply(at[s.link], FK.fromAtRpy(s.at, s.rpy)), fromRows(want.matrix), 1e-6, s.servo);
  }
});

test('Arm S: parts sit where the design puts them', () => {
  const at = FK.linkTransforms(arm.def);
  const drawn = Object.entries(arm.shape.links).flatMap(([link, shapes]) => shapes.filter((s) => s.type === 'mesh').map((s) => ({ link, ...s })));
  assert.deepEqual(drawn.map((s) => path.basename(s.file, '.stl')).sort(), Object.keys(reference.parts).sort());
  for (const s of drawn) {
    const want = reference.parts[path.basename(s.file, '.stl')];
    assert.equal(s.link, LINK[want.link]);
    const stl = fs.readFileSync(path.join(ROBOTS, 'arm_s', s.file));
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let volume = 0;
    for (let i = 84; i < stl.length; i += 50) {
      const p = [0, 1, 2].map((k) => FK.transformPoint(at[s.link], [0, 1, 2].map((c) => stl.readFloatLE(i + 12 + k * 12 + c * 4))));
      for (const v of p) for (let c = 0; c < 3; c += 1) { min[c] = Math.min(min[c], v[c]); max[c] = Math.max(max[c], v[c]); }
      const [a, b, c] = p;
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    for (let c = 0; c < 3; c += 1) assert.ok(Math.abs(min[c] - want.min[c]) < 1e-3 && Math.abs(max[c] - want.max[c]) < 1e-3, `${s.file}: ${min} ${max}`);
    assert.ok(volume > 1000, `${s.file}: faces point outwards`);
  }
});

// ─── both ────────────────────────────────────────────────────────

test('servo positions and joint angles belong together, on both robots', () => {
  for (const { def } of [lite, arm]) {
    const next = random(3);
    for (let round = 0; round < 20; round += 1) {
      const deg = anglesOf(def, next);
      for (const t of servoTargets(def, deg)) {
        assert.ok(t.position >= 0 && t.position <= 1023, `${t.servo}: ${t.position}`);
        assert.ok(Math.abs(jointAngle(t, t.position) - deg[t.joint]) <= 0.325 / 2 + 1e-9);
      }
    }
  }
  // The two shoulder servos of Arm S look away from each other, so they count in opposite directions.
  const [a, b] = servoTargets(arm.def, { shoulder: 32.5 });
  assert.deepEqual([a.position, b.position], [612, 412]);
});
