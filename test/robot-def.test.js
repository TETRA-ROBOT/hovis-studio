'use strict';
// Robot definition files: one broken example for every rule, and the sums of a joint with two servos.
// The example is the made-up duck of test/fixtures/robots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const D = require('../src/core/robot-def');

const DUCK = path.join(__dirname, 'fixtures', 'robots', 'duck');
const text = fs.readFileSync(path.join(DUCK, 'robot.yaml'), 'utf8');
const shapeText = fs.readFileSync(path.join(DUCK, 'shape.json'), 'utf8');
const files = ['meshes/body.stl', 'meshes/beak.stl'];
const raw = () => YAML.parse(text);
const joint = (d, name) => d.joints.find((j) => j.name === name);
const hip = (d) => joint(d, 'left_hip');

/** Rule, how to break it, what the message has to name. */
const BROKEN = [
  ['format', (d) => { d.format = 2; }, /format.*업데이트/],
  ['unknown_key', (d) => { hip(d).limits = hip(d).limit; }, /left_hip\(왼쪽 엉덩이\).*"limits".*혹시 limit인가요/],
  ['unknown_key', (d) => { hip(d).servos[0].unverifed = ['id']; }, /left_hip.*L1a.*혹시 unverified인가요/],
  ['robot_id', (d) => { d.id = 'My Duck'; }, /My Duck/],
  ['text', (d) => { hip(d).label = '엉덩이'; }, /left_hip.*label.*ko, en/],
  ['text', (d) => { delete d.name.en; }, /name.*빠진 것: en/],
  ['kind', (d) => { d.kind = 'humanoit'; }, /혹시 humanoid인가요/],
  ['icon', (d) => { d.icon = 7; }, /icon/],
  ['source', (d) => { d.source = ['a']; }, /source/],
  ['connection', (d) => { d.connection.type = 'usb'; }, /servo_bus.*"usb"/],
  ['connection', (d) => { delete d.connection; }, /connection/],
  ['baud', (d) => { d.connection.baud = 9600; }, /9600/],
  ['buses', (d) => { d.connection.buses = []; }, /buses/],
  ['features', (d) => { d.features.push('fly'); }, /"fly"/],
  ['features', (d) => { d.features.push('stop'); }, /두 번.*stop/],
  ['features', (d) => { d.features = 'walk'; }, /목록/],
  ['groups', (d) => { d.groups = []; }, /groups/],
  ['group_id', (d) => { d.groups[1].id = 'Legs'; }, /Legs/],
  ['group_twice', (d) => { d.groups[1].id = 'head'; }, /묶음.*"head"/],
  ['group_unknown', (d) => { hip(d).group = 'leg'; }, /left_hip.*"leg".*혹시 legs인가요/],
  ['joints', (d) => { d.joints = []; }, /관절\(joints\)이 하나도 없어요/],
  ['joint_twice', (d) => { hip(d).name = 'neck'; }, /관절.*"neck"/],
  ['joint_name', (d) => { hip(d).name = 'left-hip'; }, /left-hip/],
  ['link_name', (d) => { hip(d).child = 'Left Leg'; }, /left_hip.*child.*Left Leg/],
  ['vector', (d) => { hip(d).at = [0, 30]; }, /left_hip.*at.*\[0,30\]/],
  ['axis_length', (d) => { hip(d).axis = [0, 1, 1]; }, /left_hip.*axis.*\[0,0\.7071,0\.7071\]/],
  ['limit', (d) => { hip(d).limit = 45; }, /left_hip.*limit/],
  ['limit_order', (d) => { hip(d).limit = [45, -45]; }, /left_hip.*\[-45,45\]/],
  ['limit_range', (d) => { joint(d, 'neck').limit = [-60, 170]; }, /neck\(목\)의 서보 N1.*170°/],
  ['servos', (d) => { hip(d).servos = []; }, /left_hip.*서보를 하나는/],
  ['not_a_map', (d) => { hip(d).servos[1] = 'L1b'; }, /left_hip.*2번째 서보/],
  ['not_a_map', (d) => { d.joints[0] = 'neck'; }, /1번째 관절/],
  ['servo_name', (d) => { hip(d).servos[0].name = '1a'; }, /left_hip.*서보 1a/],
  ['servo_twice', (d) => { hip(d).servos[1].name = 'L1a'; }, /left_hip.*L1a.*같은 이름/],
  ['model', (d) => { hip(d).servos[0].model = 'DRS-602'; }, /left_hip.*L1a.*혹시 DRS-0602인가요/],
  ['bus_unknown', (d) => { joint(d, 'neck').servos[0].bus = 'middle'; }, /neck.*N1.*"middle"/],
  ['id_not_marked', (d) => { hip(d).servos[0].id = null; }, /left_hip.*L1a.*unverified/],
  ['servo_id', (d) => { hip(d).servos[0].id = 254; }, /left_hip.*L1a.*254/],
  ['servo_id', (d) => { d.connection.type = 'drc'; hip(d).servos[0].id = 253; }, /left_hip.*253번은 제어기/],
  ['id_twice', (d) => { hip(d).servos[1].id = 2; }, /left_hip.*L1b.*2번은 이미.*L1a/],
  ['dir', (d) => { hip(d).servos[0].dir = 0; }, /left_hip.*L1a.*dir/],
  ['zero', (d) => { hip(d).servos[0].zero = 40000; }, /left_hip.*L1a.*zero.*40000/],
  ['unverified_field', (d) => { hip(d).servos[0].unverified = ['ID']; }, /left_hip.*L1a.*"ID"/],
  ['unverified_field', (d) => { hip(d).unverified = 'limit'; }, /left_hip.*목록/],
  ['twin_bus', (d) => { hip(d).servos[1].bus = 'right'; hip(d).servos[1].id = 9; }, /left_hip.*L1a, L1b.*bus/],
  ['twin_model', (d) => { Object.assign(hip(d).servos[1], { model: 'DRS-0601', zero: 1024 }); }, /left_hip.*L1a, L1b.*DRS-0601/],
  ['twin_dir', (d) => { hip(d).servos[1].dir = 1; }, /left_hip.*L1a, L1b.*dir이 모두 같아요.*same_dir: true/],
  ['twin_dir', (d) => { Object.assign(hip(d), { note: { ko: '전선 조심', en: 'Mind the cables' } }); hip(d).servos[1].dir = 1; }, /dir이 모두 같아요/], // a note is no permission
  ['permission', (d) => { hip(d).same_dir = true; }, /left_hip.*same_dir/], // they are opposite
  ['permission', (d) => { joint(d, 'neck').mixed_models = true; }, /neck.*mixed_models/], // only one servo
  ['tree_loop', (d) => { hip(d).child = 'body'; }, /left_hip.*같은 링크\(body\)/],
  ['tree_loop', (d) => { hip(d).parent = 'left_foot'; }, /고리처럼.*left_hip, left_ankle/],
  ['tree_two_parents', (d) => { hip(d).child = 'head'; }, /left_hip.*"head".*neck/],
  ['tree_pieces', (d) => { hip(d).parent = 'bodi'; }, /left_hip.*"bodi".*혹시 body인가요/],
  ['poses', (d) => { d.poses = {}; }, /poses/],
  ['pose_id', (d) => { d.poses[1].id = '인사'; }, /인사/],
  ['pose_twice', (d) => { d.poses[1].id = 'stand'; }, /자세.*"stand"/],
  ['pose_deg', (d) => { delete d.poses[1].deg; }, /자세 bow.*deg/],
  ['pose_joint', (d) => { d.poses[1].deg.nek = 3; }, /자세 bow.*"nek".*혹시 neck인가요/],
  ['pose_angle', (d) => { d.poses[1].deg.neck = '30'; }, /자세 bow.*neck/],
  ['pose_limit', (d) => { d.poses[1].deg.left_hip = 46; }, /자세 bow.*left_hip\(왼쪽 엉덩이\).*46°.*-45° ~ 45°/],
  ['pose_limit', (d) => { delete d.poses[0].deg.left_ankle; }, /자세 stand.*left_ankle.*적지 않은 관절은 0°/],
];

const BROKEN_SHAPES = [
  ['shape', (s) => { delete s.links; }, /links/],
  ['shape', (s) => { s.links.body = {}; }, /body.*목록/],
  ['format', (s) => { s.format = 9; }, /format/],
  ['shape_robot', (s) => { s.robot = 'goose'; }, /goose.*duck/],
  ['shape_link', (s) => { s.links.hed = []; }, /"hed".*혹시 head인가요/],
  ['shape_type', (s) => { s.links.head[0].type = 'ball'; }, /head의 1번째.*"ball"/],
  ['shape_color', (s) => { s.links.head[0].color = 'red'; }, /head.*"red"/],
  ['shape_size', (s) => { s.links.head[0].radius = 0; }, /head.*radius/],
  ['shape_mesh', (s) => { s.links.body[0].file = '../../x.stl'; }, /body.*로봇 폴더 안/],
  ['shape_mesh', (s) => { s.links.body[0].file = '/etc/x.stl'; }, /로봇 폴더 안/],
  ['shape_mesh', (s) => { s.links.body[0].file = 'meshes/lost.stl'; }, /파일이 없어요: meshes\/lost\.stl/],
  ['shape_servo', (s) => { s.links.body.push({ type: 'servo', model: 'DRS-0101', servo: 'N9' }); }, /N9/],
  ['shape_axis', (s) => { s.links.body.push({ type: 'servo', model: 'DRS-0101', servo: 'N1', at: [60, 5, 40] }); }, /N1.*neck.*5 mm/],
  ['twin_dir', (s) => { // both horns drawn on the same side, though robot.yaml says dir 1 and -1
    for (const servo of ['L1a', 'L1b']) s.links.body.push({ type: 'servo', model: 'DRS-0602', servo, at: [0, 30, 0], rpy: [-90, 0, 0] });
  }, /left_hip.*L1a, L1b/],
];

test('the duck is a good definition', () => {
  const def = D.parseRobot(text);
  assert.deepEqual(D.checkShape(def, JSON.parse(shapeText), files), []);
  assert.equal(D.rootLink(def), 'body');
  assert.equal(D.servoCount(def), 7);
  assert.deepEqual(D.unverified(def), []);
  assert.equal(def.poses[0].deg.neck, 0, 'a pose lists every joint');
});

test('every broken robot.yaml is refused with a message that names the place', () => {
  for (const [code, spoil, says] of BROKEN) {
    const d = raw();
    spoil(d);
    const found = D.checkRobot(d);
    assert.ok(found.some((p) => p.code === code && says.test(p.message)), `${code} ${says} not reported: ${JSON.stringify(found, null, 1)}`);
    assert.throws(() => D.parseRobot(YAML.stringify(d)), (e) => e.code === 'bad_robot' && says.test(e.message) && e.problems.length === found.length, code);
  }
});

test('every broken shape.json is refused with a message that names the place', () => {
  for (const [code, spoil, says] of BROKEN_SHAPES) {
    const s = JSON.parse(shapeText);
    spoil(s);
    const found = D.checkShape(D.parseRobot(text), s, files);
    assert.ok(found.some((p) => p.code === code && says.test(p.message)), `${code} ${says} not reported: ${JSON.stringify(found, null, 1)}`);
  }
});

test('every rule in robot-def.js has a broken example here', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/core/robot-def.js'), 'utf8');
  const rules = new Set([...source.matchAll(/(?:\.add\(|\{ code: )'(\w+)'/g)].map((m) => m[1]));
  const shown = new Set(['not_a_robot', ...[...BROKEN, ...BROKEN_SHAPES].map((b) => b[0])]);
  assert.ok(rules.size > 45);
  assert.deepEqual([...rules].filter((r) => !shown.has(r)), []);
});

test('wrong files: nothing in them, not YAML, a mistake with its line, all mistakes at once', () => {
  for (const nothing of ['', 'null', '- 1', '"duck"']) {
    assert.throws(() => D.parseRobot(nothing), (e) => e.code === 'bad_robot' && e.problems[0].code === 'not_a_robot', nothing);
  }
  assert.throws(() => D.parseRobot('format: 1\njoints: [{name: a'), (e) => e.code === 'bad_robot' && e.problems[0].code === 'not_yaml');
  const twice = text.replace('limit: [-60, 60]', 'limit: [60, -60]').replace('id: 3, dir: -1, zero: 16000', 'id: 3, dir: 2, zero: 16000');
  assert.throws(() => D.parseRobot(twice), (e) => {
    const line = text.slice(0, text.indexOf('limit: [-60, 60]')).split('\n').length;
    assert.deepEqual(e.problems.map((p) => p.code), ['limit_order', 'dir']);
    assert.equal(e.problems[0].line, line);
    assert.equal(e.problems[1].where, 'joints.left_hip.servos.L1b.dir');
    return e.message.includes(`${line}번째 줄`);
  });
});

test('two servos on one joint: two targets with mirrored counts, each from its own zero', () => {
  const def = D.parseRobot(text);
  const [a, b, ...rest] = D.servoTargets(def, { left_hip: 30 });
  assert.deepEqual(rest, []);
  assert.deepEqual([a.servo, a.id, a.position], ['L1a', 2, 16384 + Math.round(30 / 0.02778)]);
  assert.deepEqual([b.servo, b.id, b.position], ['L1b', 3, 16000 - Math.round(30 / 0.02778)]);
  assert.equal(a.position - a.zero, -(b.position - b.zero));
  for (const t of [a, b]) assert.ok(Math.abs(D.jointAngle(t, t.position) - 30) < 0.02);
});

test('limits: the edge is allowed, a hair more is not, and no position is worked out for it', () => {
  const def = D.parseRobot(text);
  assert.deepEqual(D.checkTargets(def, { left_hip: 45, neck: -60 }), []);
  assert.deepEqual(D.checkTargets(def, { left_hip: 45.01, wing: 1, neck: NaN, left_ankle: '10' }).map((w) => [w.joint, w.code]),
    [['left_hip', 'over_limit'], ['wing', 'unknown_joint'], ['neck', 'not_a_number'], ['left_ankle', 'not_a_number']]);
  assert.throws(() => D.servoTargets(def, { neck: 0, left_hip: -46 }), { code: 'over_limit' });
});

test('what is not confirmed stays visible: id null is allowed only when it is marked', () => {
  const d = raw();
  Object.assign(hip(d).servos[1], { id: null, unverified: ['id', 'zero'] });
  d.connection.unverified = ['baud'];
  const def = D.parseRobot(YAML.stringify(d));
  assert.deepEqual(D.unverified(def), [
    { joint: null, servo: null, field: 'baud', value: 57600 },
    { joint: 'left_hip', servo: 'L1b', field: 'id', value: null },
    { joint: 'left_hip', servo: 'L1b', field: 'zero', value: 16000 },
  ]);
  assert.equal(D.summary(def).unverified, 3);
});

test('a robot without shape.json gets a stick figure that follows the same rules', () => {
  const def = D.parseRobot(text);
  assert.deepEqual(D.checkShape(def, D.stickShape(def)), []);
});
