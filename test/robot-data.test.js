'use strict';
// The robot files that ship with the app, the rules they have to follow, and the script that copies them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const YAML = require('yaml');
const { parseRobot, checkRobot, checkShape, unverified, rootLink, servoCount, summary, linkNames } = require('../src/core/robot-def');
const robots = require('../scripts/sync-robots');

const ROBOTS = path.join(__dirname, '..', 'src', 'robots');
const text = (id) => fs.readFileSync(path.join(ROBOTS, id, 'robot.yaml'), 'utf8');
const shapeOf = (id) => JSON.parse(fs.readFileSync(path.join(ROBOTS, id, 'shape.json'), 'utf8'));

// ─── the two robots ──────────────────────────────────────────────

test('the app ships Arm S and HOVIS Lite, and every robot in it is without a mistake', () => {
  const { problems, ignored, robots: names } = robots.readRobots(ROBOTS);
  assert.deepEqual(problems, []);
  assert.deepEqual(ignored, []);
  // More robots may join them: adding one must not need a change here.
  assert.ok(names.includes('arm_s') && names.includes('hovis_lite'));
  const arm = summary(parseRobot(text('arm_s')));
  assert.deepEqual([arm.kind, arm.joints, arm.servos, arm.connection.type], ['arm', 6, 7, 'servo_bus']);
  const lite = summary(parseRobot(text('hovis_lite')));
  assert.deepEqual([lite.kind, lite.joints, lite.servos, lite.connection.type, lite.connection.baud], ['humanoid', 20, 20, 'drc', 115200]);
  assert.equal(rootLink(parseRobot(text('arm_s'))), 'base');
  assert.equal(rootLink(parseRobot(text('hovis_lite'))), 'pelvis');
});

test('what nobody has confirmed is exactly this list', () => {
  // A value leaves this list only when a document, code or a measurement confirms it: say which in robot.yaml.
  const written = (id) => unverified(parseRobot(text(id))).map((u) => `${u.servo ?? u.joint ?? 'connection'}.${u.field}=${JSON.stringify(u.value)}`);
  assert.deepEqual(written('arm_s'), [
    'connection.baud=115200', 'connection.buses=["main"]',
    'J1.id=null', 'J1.dir=1', 'J1.zero=512',
    'J2a.id=null', 'J2a.dir=1', 'J2a.zero=512',
    'J2b.id=null', 'J2b.dir=-1', 'J2b.zero=512',
    'J3.id=null', 'J3.dir=1', 'J3.zero=512',
    'J4.id=null', 'J4.dir=1', 'J4.zero=512',
    'J5.id=null', 'J5.dir=1', 'J5.zero=512',
    'J6.id=null', 'J6.dir=1', 'J6.zero=512',
  ]);
  assert.deepEqual(written('hovis_lite'), []);
});

test('Arm S and HOVIS Lite: every servo is drawn once and every link has a shape', () => {
  for (const id of ['arm_s', 'hovis_lite']) { // other robots may be drawn more simply, or not at all
    const def = parseRobot(text(id));
    const shape = shapeOf(id);
    const drawn = Object.values(shape.links).flat().filter((s) => s.type === 'servo').map((s) => s.servo);
    assert.equal(drawn.length, servoCount(def));
    assert.deepEqual([...drawn].sort(), def.joints.flatMap((j) => j.servos.map((s) => s.name)).sort());
    assert.deepEqual(Object.keys(shape.links).sort(), linkNames(def).sort());
    assert.ok(Object.values(shape.links).every((l) => l.length));
  }
});

test('src/robots is an untouched copy: SOURCE.json fits', () => {
  assert.deepEqual(robots.check({ from: null }), { problems: [], changes: [] });
  const { files, from } = JSON.parse(fs.readFileSync(path.join(ROBOTS, robots.SOURCE), 'utf8'));
  assert.ok(!path.isAbsolute(from));
  assert.ok(files['arm_s/robot.yaml'] && files['hovis_lite/robot.yaml']);
});

test('src/robots is up to date with ../hovis_buddy', { skip: !fs.existsSync(robots.DEFAULT_FROM) && 'no hovis_buddy next to the app' }, () => {
  assert.deepEqual(robots.check(), { problems: [], changes: [] });
});

// ─── the checks themselves (each rule has its own example in robot-def.test.js) ───

test('nothing in a broken file makes the check itself crash', () => {
  const junk = [undefined, null, 0, -1, NaN, '', 'x', [], {}, [null], [[]], [0, 0], { a: 1 }];
  const walk = (node, path_ = []) => (node && typeof node === 'object'
    ? Object.keys(node).flatMap((k) => [[...path_, k], ...walk(node[k], [...path_, k])]) : []);
  for (const id of ['arm_s', 'hovis_lite']) {
    // One joint of each kind is enough: the rules are the same for all of them.
    const good = YAML.parse(text(id));
    const places = walk(good).filter((p) => p[0] !== 'joints' || p.length < 2 || Number(p[1]) < 2);
    for (const place of places) {
      for (const value of junk) {
        const def = structuredClone(good);
        const owner = place.slice(0, -1).reduce((o, k) => o[k], def);
        owner[place.at(-1)] = value;
        assert.ok(Array.isArray(checkRobot(def)), place.join('.'));
      }
    }
  }
  const def = parseRobot(text('arm_s'));
  const drawing = shapeOf('arm_s');
  for (const place of walk(drawing)) {
    for (const value of junk) {
      const shape = structuredClone(drawing);
      const owner = place.slice(0, -1).reduce((o, k) => o[k], shape);
      owner[place.at(-1)] = value;
      assert.ok(Array.isArray(checkShape(def, shape, [])), place.join('.'));
    }
  }
  for (const value of junk) {
    assert.ok(checkRobot(value).length);
    assert.ok(checkShape(def, value).length);
    assert.throws(() => parseRobot(value === undefined ? '' : String(JSON.stringify(value))), { code: 'bad_robot' });
  }
  assert.throws(() => parseRobot('joints: [1, 2'), { code: 'bad_robot' });
});

// ─── the copy ────────────────────────────────────────────────────

test('sync: copies, cleans up, notices every difference, and refuses broken robots', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const from = path.join(dir, 'from');
  const to = path.join(dir, 'to');
  fs.cpSync(path.join(ROBOTS, 'arm_s'), path.join(from, 'arm_s'), { recursive: true });
  fs.mkdirSync(path.join(from, 'empty'));
  fs.writeFileSync(path.join(from, 'arm_s', 'notes.txt'), 'mine');
  const put = (base, file, data) => fs.writeFileSync(path.join(base, file), data);
  const what = (result) => result.changes.map((c) => `${c.what} ${c.file}`);

  assert.equal(robots.check({ from, to }).changes.length, 12);
  const first = robots.sync({ from, to });
  assert.deepEqual([first.problems, first.changes.length, first.ignored], [[], 12, ['arm_s/notes.txt']]);
  assert.deepEqual(robots.sync({ from, to }).changes, [], 'a second time changes nothing');
  assert.deepEqual(robots.check({ from, to }), { problems: [], changes: [] });

  // Somebody edits the copy, or drops a file into it.
  put(to, 'arm_s/robot.yaml', 'edited');
  put(to, 'arm_s/meshes/stray.stl', 'x');
  assert.deepEqual(what(robots.check({ from, to })).filter((w) => !w.includes('SOURCE')), ['extra arm_s/meshes/stray.stl', 'changed arm_s/robot.yaml']);
  assert.equal(robots.check({ from: null, to }).changes.length, 2);
  assert.deepEqual(what(robots.sync({ from, to })), ['extra arm_s/meshes/stray.stl', 'changed arm_s/robot.yaml']);

  // A broken robot: nothing is copied, not even the good one.
  fs.cpSync(path.join(from, 'arm_s'), path.join(from, 'arm_x'), { recursive: true });
  const before = robots.sync({ from, to });
  assert.ok(before.problems.some((p) => p.includes('arm_x') && p.includes('arm_s')), 'folder and id differ');
  assert.deepEqual(robots.check({ from: null, to }), { problems: [], changes: [] });
  fs.rmSync(path.join(from, 'arm_x'), { recursive: true });

  const stl = path.join(from, 'arm_s', 'meshes', 'jaw.stl');
  const whole = fs.readFileSync(stl);
  fs.writeFileSync(stl, whole.subarray(0, 500));
  assert.match(robots.sync({ from, to }).problems.join(), /jaw\.stl/);
  fs.writeFileSync(stl, whole);

  // A robot without a drawing is fine, and its old files go away.
  fs.rmSync(path.join(from, 'arm_s', 'shape.json'));
  assert.deepEqual(robots.sync({ from, to }).problems, []);
  assert.deepEqual(fs.readdirSync(path.join(to, 'arm_s')), ['robot.yaml']);
});
