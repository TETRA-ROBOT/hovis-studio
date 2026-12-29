// @ts-check
'use strict';
/**
 * Robot definition files: reading them, checking them, and the few sums everything else needs
 * (limits, servo positions). A new robot is added by writing these files, never by changing the app.
 *
 *   robot.yaml   joints, servos, limits, poses. The only source of joint facts.
 *   shape.json   what the robot looks like, link by link.
 *
 * Units are millimetres and degrees, axes follow ROS (x forward, y left, z up). The file format is
 * described in the README of the hovis_buddy repository.
 *
 * A value nobody has confirmed is listed under `unverified`; `id: null` means nobody has decided it.
 * The checks below keep it that way: a misspelled field is an error, never a silently confirmed value.
 */
const YAML = require('yaml');
const { MODELS } = require('./servo/models');
const { BAUD_CODES, MAX_ID } = require('./herkulex');
const { fromAtRpy, transformDirection, linkTransforms } = require('./robot-fk');

const FORMAT = 1;
const KINDS = Object.freeze(['arm', 'humanoid', 'quadruped', 'hand', 'other']);
/** servo_bus: the PC drives the servos itself. drc: through the robot's DRC-005T controller. */
const CONNECTIONS = Object.freeze(['servo_bus', 'drc']);
const FEATURES = Object.freeze([
  'joints', 'torque', 'stop', 'motion', 'walk', 'mapping', 'navigation', 'servo_calibration', 'walk_calibration',
]);
const SHAPE_TYPES = Object.freeze(['mesh', 'servo', 'box', 'cylinder', 'sphere']);

/** Every field a definition may have. `x_...` fields are free for private notes. */
const FIELDS = Object.freeze({
  robot: ['format', 'id', 'name', 'summary', 'kind', 'icon', 'source', 'connection', 'features', 'groups', 'joints', 'poses'],
  connection: ['type', 'baud', 'buses', 'unverified'],
  group: ['id', 'name'],
  joint: ['name', 'label', 'group', 'parent', 'child', 'at', 'rpy', 'axis', 'limit', 'servos', 'same_dir', 'mixed_models', 'note', 'unverified'],
  servo: ['name', 'model', 'id', 'dir', 'zero', 'bus', 'unverified'],
  pose: ['id', 'name', 'deg'],
  shapeFile: ['format', 'robot', 'made_by', 'links'],
  mesh: ['type', 'part', 'file', 'color'],
  servoShape: ['type', 'part', 'model', 'servo', 'at', 'rpy'],
  box: ['type', 'part', 'size', 'at', 'rpy', 'color'],
  cylinder: ['type', 'part', 'radius', 'length', 'at', 'rpy', 'color'],
  sphere: ['type', 'part', 'radius', 'at', 'color'],
});
/** What `unverified` may name: facts, not names and labels. */
const FACTS = Object.freeze({
  connection: ['type', 'baud', 'buses'],
  joint: ['parent', 'child', 'at', 'rpy', 'axis', 'limit'],
  servo: ['model', 'id', 'dir', 'zero', 'bus'],
});

/** Degrees of slack for sums done in radians and back; far below one servo count. */
const SLACK = 1e-6;
/** An axis may be this far from length 1 (0.7071 written with four digits is fine). */
const AXIS_SLACK = 1e-3;
/** A servo's output axis may be drawn this far from its joint's axis: millimetres, and cosine of the angle. */
const SHAPE_SLACK = Object.freeze({ mm: 0.5, cos: 0.9999 });

/**
 * @typedef {{ ko: string, en: string }} Text
 * @typedef {{ name: string, model: string, id: number | null, dir: 1 | -1, zero: number, bus: string, unverified: string[] }} Servo
 * @typedef {{ name: string, label: Text, group: string, parent: string, child: string, at: number[], rpy: number[], axis: number[],
 *   limit: [number, number], servos: Servo[], same_dir?: true, mixed_models?: true, note?: Text, unverified: string[] }} Joint
 *   same_dir, mixed_models: somebody made sure that the servos of this joint may be like that (checkTwins)
 * @typedef {{ id: string, name: Text, deg: Record<string, number> }} Pose
 * @typedef {{ format: number, id: string, name: Text, summary: Text, kind: string, icon: string, source: string,
 *   connection: { type: string, baud: number, buses: string[], unverified: string[] }, features: string[],
 *   groups: { id: string, name: Text }[], joints: Joint[], poses: Pose[] }} RobotDef
 * @typedef {{ code: string, where: string, message: string, path: (string | number)[], line?: number }} Problem
 *   code is stable (tests, translations), where names the place, message says what to fix, line is
 *   the line of robot.yaml when it is known
 */

class RobotDefError extends Error {
  /** @param {Problem[]} problems @param {string} [file] */
  constructor(problems, file = 'robot.yaml') {
    const lines = problems.map((p) => `- ${p.line ? `${p.line}번째 줄: ` : ''}${p.message}`);
    super(`${file}에 고칠 곳이 ${problems.length}군데 있어요.\n${lines.join('\n')}`);
    this.name = 'RobotDefError';
    this.code = 'bad_robot';
    this.problems = problems;
    this.info = problems; // travels to the page with the error
  }
}

// ─── small helpers ───────────────────────────────────────────────

/** @param {any} v */
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {any} v @param {number} n */
const isVector = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
/** @param {any} v */
const isName = (v) => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v);
/** @param {any} v */
const show = (v) => (v === undefined ? '없음' : JSON.stringify(v));
/** @param {number} deg up to two decimals, never "-0" */
const degrees = (deg) => `${Math.round(deg * 100) / 100 + 0}°`;
/** @param {readonly any[]} names */
const list = (names) => names.join(', ');

/** Letters to change to get from a to b. @param {string} a @param {string} b */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** " 혹시 limit인가요?" when a known name is close to what was written. @param {any} written @param {readonly string[]} known */
function maybe(written, known) {
  const text = String(written).toLowerCase();
  const best = known.map((k) => ({ k, d: distance(text, k.toLowerCase()) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d > 0 && best.d <= Math.max(1, Math.floor(best.k.length / 3)) ? ` 혹시 ${best.k}인가요?` : '';
}

/** `joints.shoulder.servos.J2a.dir`: list places are named by their name or id. @param {any} root @param {(string | number)[]} path */
function whereOf(root, path) {
  let at = root;
  let text = '';
  for (const key of path) {
    at = at?.[key];
    const name = typeof key === 'number' && isMap(at) ? at.name ?? at.id ?? at.type : undefined;
    if (typeof key === 'number') text += typeof name === 'string' ? `.${name}` : `[${key}]`;
    else text += text ? `.${key}` : key;
  }
  return text;
}

/** Collects problems about one file. */
class Report {
  /** @param {any} root */
  constructor(root) {
    this.root = root;
    /** @type {Problem[]} */
    this.problems = [];
  }

  /** @param {string} code @param {(string | number)[]} path @param {string} message */
  add(code, path, message) {
    this.problems.push({ code, where: whereOf(this.root, path), message, path });
  }

  /** Fields we do not know are typing mistakes until proven otherwise. */
  keys(/** @type {any} */ map, /** @type {(string | number)[]} */ path, /** @type {readonly string[]} */ known, /** @type {string} */ who) {
    for (const key of Object.keys(map)) {
      if (known.includes(key) || key.startsWith('x_')) continue;
      this.add('unknown_key', [...path, key], `${who}: 모르는 항목이 있어요: "${key}".${maybe(key, known)} `
        + `쓸 수 있는 항목: ${list(known)}. 나만의 메모는 x_로 시작하는 이름으로 적어 주세요.`);
    }
  }

  /** { ko, en } @param {any} text @param {(string | number)[]} path @param {string} who */
  text(text, path, who) {
    const missing = ['ko', 'en'].filter((l) => typeof text?.[l] !== 'string' || !text[l].trim());
    if (missing.length) {
      this.add('text', path, `${who}: 한국어(ko)와 영어(en)를 모두 적어 주세요. 예: {ko: 어깨, en: Shoulder} (빠진 것: ${list(missing)})`);
    } else this.keys(text, path, ['ko', 'en'], who);
  }

  /** @param {any} v @param {(string | number)[]} path @param {string} who @param {string} what */
  vector(v, path, who, what) {
    if (isVector(v, 3)) return true;
    this.add('vector', path, `${who}: ${what}에는 숫자 3개를 적어 주세요. 예: [0, 0, 41.1] (지금: ${show(v)})`);
    return false;
  }

  /** @param {any} v the owner of `unverified` @param {(string | number)[]} path @param {readonly string[]} facts @param {string} who */
  unverified(v, path, facts, who) {
    if (v.unverified === undefined) return;
    const at = [...path, 'unverified'];
    if (!Array.isArray(v.unverified)) {
      this.add('unverified_field', at, `${who}: unverified는 목록이어야 해요. 예: [id, dir, zero]`);
      return;
    }
    v.unverified.forEach((/** @type {any} */ field, /** @type {number} */ i) => {
      if (facts.includes(field) && field in v) return;
      this.add('unverified_field', [...at, i], `${who}: unverified에 적은 항목이 여기 없어요: ${show(field)}.${maybe(field, facts)} `
        + `확인하지 못한 항목의 이름을 그대로 적어 주세요. 쓸 수 있는 이름: ${list(facts.filter((f) => f in v))}.`);
    });
  }
}

/**
 * Runs `each` for every item of a list whose items are told apart by `key`, and says so when two share it.
 * @param {Report} r @param {any[]} items @param {string} at where the list is ('joints') @param {string} key
 * @param {{ code: string, what: string }} kind @param {(item: any, i: number) => void} each
 */
function eachNamed(r, items, at, key, kind, each) {
  const seen = new Set();
  items.forEach((item, i) => {
    if (!isMap(item)) {
      r.add('not_a_map', [at, i], `${i + 1}번째 ${kind.what}: {${key}: ...}처럼 "항목: 값" 모양으로 적어 주세요 (지금: ${show(item)}).`);
      return;
    }
    if (seen.has(item[key]) && item[key] !== undefined) {
      r.add(kind.code, [at, i, key], `${kind.what} ${key}가 겹쳐요: ${show(item[key])}. ${kind.what}마다 다른 ${key}를 써 주세요.`);
    }
    seen.add(item[key]);
    each(item, i);
  });
}

/** 관절 shoulder(어깨) @param {any} joint @param {number} i */
function jointTitle(joint, i) {
  const label = joint?.label?.ko;
  return joint?.name ? `관절 ${joint.name}${label ? `(${label})` : ''}` : `${i + 1}번째 관절`;
}

// ─── reading ─────────────────────────────────────────────────────

/**
 * @param {string} yamlText the contents of robot.yaml
 * @returns {RobotDef} checked, with every optional field filled in; poses list every joint
 * @throws {RobotDefError}
 */
function parseRobot(yamlText) {
  const counter = new YAML.LineCounter();
  const doc = YAML.parseDocument(String(yamlText).replace(/^\uFEFF/, ''), { lineCounter: counter });
  if (doc.errors.length) {
    throw new RobotDefError(doc.errors.map((err) => {
      const line = counter.linePos(err.pos[0]).line;
      return {
        code: 'not_yaml', where: `line ${line}`, path: [], line,
        message: `YAML로 읽을 수 없어요. 들여쓰기, 쉼표, 괄호, 따옴표를 확인해 주세요 (${err.message.split('\n')[0]}).`,
      };
    }));
  }
  const def = doc.toJS();
  const problems = checkRobot(def);
  if (problems.length) throw new RobotDefError(problems.map((p) => ({ ...p, ...lineOf(doc, counter, p.path) })));
  return normalize(def);
}

/** Line of the closest part of the file to `path`. @param {any} doc @param {YAML.LineCounter} counter @param {(string | number)[]} path */
function lineOf(doc, counter, path) {
  for (let n = path.length; n > 0; n -= 1) {
    const node = doc.getIn(path.slice(0, n), true);
    if (node?.range) return { line: counter.linePos(node.range[0]).line };
  }
  return {};
}

/** Fills in what a definition may leave out. @param {any} def @returns {RobotDef} */
function normalize(def) {
  const facts = (/** @type {any} */ v) => [...new Set(v.unverified ?? [])];
  return {
    ...def,
    icon: def.icon ?? '🤖',
    source: def.source ?? '',
    connection: { ...def.connection, buses: [...def.connection.buses], unverified: facts(def.connection) },
    features: [...(def.features ?? [])],
    groups: def.groups.map((/** @type {any} */ g) => ({ ...g })),
    joints: def.joints.map((/** @type {any} */ j) => ({
      ...j, at: [...j.at], rpy: [...(j.rpy ?? [0, 0, 0])], axis: [...j.axis], limit: [...j.limit], unverified: facts(j),
      servos: j.servos.map((/** @type {any} */ s) => ({ ...s, unverified: facts(s) })),
    })),
    poses: (def.poses ?? []).map((/** @type {any} */ p) => ({
      ...p, deg: Object.fromEntries(def.joints.map((/** @type {any} */ j) => [j.name, p.deg?.[j.name] ?? 0])),
    })),
  };
}

// ─── checking robot.yaml ─────────────────────────────────────────

/** Every rule of robot.yaml, all problems at once. @param {any} def @returns {Problem[]} */
function checkRobot(def) {
  const r = new Report(def);
  if (!isMap(def)) {
    r.add('not_a_robot', [], '로봇 정의 파일이 비어 있거나 모양이 달라요. format, id, name, joints 같은 항목을 적어 주세요.');
    return r.problems;
  }
  if (def.format !== FORMAT) {
    r.add('format', ['format'], `format은 ${FORMAT}이어야 해요 (지금: ${show(def.format)}). 더 새로운 형식이면 앱을 업데이트해 주세요.`);
    if (Number(def.format) > FORMAT) return r.problems; // a newer format has rules we do not know
  }
  r.keys(def, [], FIELDS.robot, '로봇');
  if (!isName(def.id)) {
    r.add('robot_id', ['id'], `로봇 id는 영어 소문자로 시작하고 소문자, 숫자, _만 써요. 예: arm_s (지금: ${show(def.id)})`);
  }
  r.text(def.name, ['name'], '로봇 이름(name)');
  r.text(def.summary, ['summary'], '로봇 소개(summary)');
  if (!KINDS.includes(def.kind)) {
    r.add('kind', ['kind'], `로봇 종류(kind)는 ${list(KINDS)} 가운데 하나예요 (지금: ${show(def.kind)}).${maybe(def.kind, KINDS)}`);
  }
  for (const key of ['icon', 'source']) {
    if (def[key] !== undefined && typeof def[key] !== 'string') r.add(key, [key], `${key}에는 글자를 적어 주세요 (지금: ${show(def[key])}).`);
  }
  checkConnection(r, def.connection);
  checkFeatures(r, def.features);
  checkGroups(r, def.groups);
  checkJoints(r, def);
  checkTree(r, def.joints);
  checkPoses(r, def);
  return r.problems;
}

/** @param {Report} r @param {any} connection */
function checkConnection(r, connection) {
  const path = ['connection'];
  const who = '연결 방법(connection)';
  if (!isMap(connection)) {
    r.add('connection', path, `${who}: 컴퓨터가 서보를 움직이는 방법을 적어 주세요. 예: connection: {type: servo_bus, baud: 115200, buses: [main]}`);
    return;
  }
  r.keys(connection, path, FIELDS.connection, who);
  if (!CONNECTIONS.includes(connection.type)) {
    r.add('connection', [...path, 'type'], `${who}: type은 servo_bus(컴퓨터가 서보를 바로 움직여요) 또는 drc(제어기 DRC-005T를 거쳐요)예요 (지금: ${show(connection.type)}).`);
  }
  if (!(String(connection.baud) in BAUD_CODES)) {
    r.add('baud', [...path, 'baud'], `${who}: baud는 서보가 쓸 수 있는 통신 속도여야 해요: ${list(Object.keys(BAUD_CODES))} (지금: ${show(connection.baud)}).`);
  }
  const buses = connection.buses;
  if (!Array.isArray(buses) || !buses.length || !buses.every(isName) || new Set(buses).size !== buses.length) {
    r.add('buses', [...path, 'buses'], `${who}: buses에는 서보 줄(버스)의 이름을 겹치지 않게 적어 주세요. 한 줄이면 [main]이에요 (지금: ${show(buses)}).`);
  }
  r.unverified(connection, path, FACTS.connection, who);
}

/** @param {Report} r @param {any} features */
function checkFeatures(r, features) {
  if (features === undefined) return;
  if (!Array.isArray(features)) {
    r.add('features', ['features'], '할 수 있는 일(features)은 목록이어야 해요. 예: [joints, torque, stop]');
    return;
  }
  features.forEach((f, i) => {
    if (!FEATURES.includes(f)) {
      r.add('features', ['features', i], `할 수 있는 일(features): 앱이 모르는 이름이에요: ${show(f)}.${maybe(f, FEATURES)} 쓸 수 있는 이름: ${list(FEATURES)}.`);
    } else if (features.indexOf(f) !== i) r.add('features', ['features', i], `할 수 있는 일(features): 같은 이름이 두 번 나와요: ${f}. 하나만 남겨 주세요.`);
  });
}

/** @param {Report} r @param {any} groups */
function checkGroups(r, groups) {
  if (!Array.isArray(groups) || !groups.length) {
    r.add('groups', ['groups'], '관절 묶음(groups)이 하나는 있어야 해요. 예: groups: [{id: arm, name: {ko: 팔, en: Arm}}]');
    return;
  }
  eachNamed(r, groups, 'groups', 'id', { code: 'group_twice', what: '묶음' }, (g, i) => {
    const who = `묶음 ${g.id ?? i + 1}`;
    r.keys(g, ['groups', i], FIELDS.group, who);
    if (!isName(g.id)) r.add('group_id', ['groups', i, 'id'], `${who}: id는 영어 소문자, 숫자, _로 적어 주세요. 예: right_arm (지금: ${show(g.id)})`);
    r.text(g.name, ['groups', i, 'name'], `${who}의 이름(name)`);
  });
}

/** @param {Report} r @param {any} def */
function checkJoints(r, def) {
  if (!Array.isArray(def.joints) || !def.joints.length) {
    r.add('joints', ['joints'], '관절(joints)이 하나도 없어요. 움직이는 곳마다 관절을 하나씩 적어 주세요.');
    return;
  }
  const groups = (Array.isArray(def.groups) ? def.groups : []).map((/** @type {any} */ g) => g?.id).filter(isName);
  /** @type {Map<string, string>} servo name → joint title */
  const servoNames = new Map();
  /** @type {Map<string, string>} bus + id → servo */
  const servoIds = new Map();
  eachNamed(r, def.joints, 'joints', 'name', { code: 'joint_twice', what: '관절' }, (joint, i) => {
    const path = ['joints', i];
    const who = jointTitle(joint, i);
    r.keys(joint, path, FIELDS.joint, who);
    if (!isName(joint.name)) {
      r.add('joint_name', [...path, 'name'], `${who}: name은 영어 소문자로 시작하고 소문자, 숫자, _만 써요. 예: wrist_pitch (지금: ${show(joint.name)})`);
    }
    r.text(joint.label, [...path, 'label'], `${who}의 이름표(label)`);
    if (joint.note !== undefined) r.text(joint.note, [...path, 'note'], `${who}의 설명(note)`);
    if (groups.length && !groups.includes(joint.group)) {
      r.add('group_unknown', [...path, 'group'], `${who}: groups에 없는 묶음이에요: ${show(joint.group)}.${maybe(joint.group, groups)} groups에 있는 id를 적어 주세요: ${list(groups)}.`);
    }
    for (const key of ['parent', 'child']) {
      if (!isName(joint[key])) {
        r.add('link_name', [...path, key], `${who}: ${key}에는 이 관절이 잇는 ${key === 'parent' ? '몸 쪽' : '바깥쪽'} 링크의 이름을 영어 소문자로 적어 주세요. 예: upper_arm (지금: ${show(joint[key])})`);
      }
    }
    r.vector(joint.at, [...path, 'at'], who, '관절의 자리 at');
    if (joint.rpy !== undefined) r.vector(joint.rpy, [...path, 'rpy'], who, '기울기 rpy');
    if (r.vector(joint.axis, [...path, 'axis'], who, '도는 축 axis')) {
      const length = Math.hypot(...joint.axis);
      if (Math.abs(length - 1) > AXIS_SLACK) {
        const fixed = joint.axis.map((/** @type {number} */ v) => Math.round((v / length) * 1e4) / 1e4 + 0);
        r.add('axis_length', [...path, 'axis'], `${who}: axis의 길이는 1이어야 해요 (지금: ${Math.round(length * 1e4) / 1e4}).${length ? ` ${show(fixed)}으로 바꿔 주세요.` : ' 예: [0, 0, 1]은 위아래 축이에요.'}`);
      }
    }
    const limit = isVector(joint.limit, 2);
    if (!limit) r.add('limit', [...path, 'limit'], `${who}: 움직일 수 있는 각도 limit을 [작은 값, 큰 값]으로 적어 주세요. 예: [-110, 110] (지금: ${show(joint.limit)})`);
    else if (!(joint.limit[0] < joint.limit[1])) {
      r.add('limit_order', [...path, 'limit'], `${who}: limit은 작은 값을 먼저 적어요. ${show(joint.limit)}을 ${show([...joint.limit].sort((a, b) => a - b))}처럼 두 값이 다르게, 작은 값부터 적어 주세요.`);
    }
    r.unverified(joint, path, FACTS.joint, who);
    checkServos(r, def, joint, i, servoNames, servoIds);
  });
}

/**
 * @param {Report} r @param {any} def @param {any} joint @param {number} i
 * @param {Map<string, string>} servoNames @param {Map<string, string>} servoIds
 */
function checkServos(r, def, joint, i, servoNames, servoIds) {
  const title = jointTitle(joint, i);
  const base = ['joints', i, 'servos'];
  if (!Array.isArray(joint.servos) || !joint.servos.length) {
    r.add('servos', base, `${title}: 이 관절을 움직이는 서보를 하나는 적어 주세요. 예: servos: [{name: J1, model: DRS-0201, id: 1, dir: 1, zero: 512, bus: main}]`);
    return;
  }
  const buses = (Array.isArray(def.connection?.buses) ? def.connection.buses : []).filter(isName);
  // The DRC-005T controller itself answers to 253.
  const maxId = def.connection?.type === 'drc' ? MAX_ID - 1 : MAX_ID;
  joint.servos.forEach((/** @type {any} */ servo, /** @type {number} */ k) => {
    const path = [...base, k];
    if (!isMap(servo)) {
      r.add('not_a_map', path, `${title}: ${k + 1}번째 서보를 {name: J1, model: DRS-0201, id: 1, ...} 모양으로 적어 주세요.`);
      return;
    }
    const who = `${title}의 서보 ${servo.name ?? k + 1}`;
    r.keys(servo, path, FIELDS.servo, who);
    if (typeof servo.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(servo.name)) {
      r.add('servo_name', [...path, 'name'], `${who}: name은 영어 글자로 시작하고 글자, 숫자, _만 써요. 예: J2a (지금: ${show(servo.name)})`);
    } else if (servoNames.has(servo.name)) {
      r.add('servo_twice', [...path, 'name'], `${who}: 같은 이름의 서보가 ${servoNames.get(servo.name)}에도 있어요. 서보마다 다른 이름을 붙여 주세요.`);
    } else servoNames.set(servo.name, title);

    const spec = Object.hasOwn(MODELS, servo.model) ? MODELS[servo.model] : null;
    if (!spec) r.add('model', [...path, 'model'], `${who}: 모르는 서보 모델이에요: ${show(servo.model)}.${maybe(servo.model, Object.keys(MODELS))} 쓸 수 있는 모델: ${list(Object.keys(MODELS))}.`);
    if (buses.length && !buses.includes(servo.bus)) {
      r.add('bus_unknown', [...path, 'bus'], `${who}: connection.buses에 없는 bus예요: ${show(servo.bus)}. 이 가운데 하나를 적어 주세요: ${list(buses)}.`);
    }
    checkId(r, servo, path, who, maxId, servoIds);
    if (servo.dir !== 1 && servo.dir !== -1) {
      r.add('dir', [...path, 'dir'], `${who}: 방향 dir은 1 또는 -1이에요. 서보 위치 값이 커질 때 관절 각도가 커지면 1, 작아지면 -1이에요 (지금: ${show(servo.dir)}).`);
    }
    const max = spec?.maxPosition;
    if (!Number.isInteger(servo.zero) || servo.zero < 0 || (max !== undefined && servo.zero > max)) {
      r.add('zero', [...path, 'zero'], `${who}: zero는 관절이 0°일 때의 서보 위치 값이에요. 0부터 ${max ?? 32767}까지의 정수로 적어 주세요. 서보 가운데는 ${spec?.center ?? 512}예요 (지금: ${show(servo.zero)}).`);
    } else if (spec && Math.abs(servo.dir) === 1 && isVector(joint.limit, 2)) checkReach(r, joint, servo, spec, who, i);
    r.unverified(servo, path, FACTS.servo, who);
  });
  if (joint.servos.length > 1) checkTwins(r, joint, i);
  checkPermissions(r, joint, i);
}

/** @param {Report} r @param {any} servo @param {(string | number)[]} path @param {string} who @param {number} maxId @param {Map<string, string>} servoIds */
function checkId(r, servo, path, who, maxId, servoIds) {
  const marked = Array.isArray(servo.unverified) && servo.unverified.includes('id');
  if (servo.id === null) {
    if (!marked) r.add('id_not_marked', [...path, 'id'], `${who}: 번호가 아직 정해지지 않았으면(id: null) unverified에 id를 적어 주세요. 예: unverified: [id]`);
    return;
  }
  if (!Number.isInteger(servo.id) || servo.id < 0 || servo.id > maxId) {
    const drc = servo.id === MAX_ID && maxId < MAX_ID ? ` ${MAX_ID}번은 제어기 DRC-005T의 번호예요.` : '';
    r.add('servo_id', [...path, 'id'], `${who}: 번호 id는 0부터 ${maxId}까지의 정수예요.${drc} 아직 모르면 id: null로 두고 unverified에 id를 적어 주세요 (지금: ${show(servo.id)}).`);
    return;
  }
  const key = `${servo.bus}/${servo.id}`;
  if (servoIds.has(key)) {
    r.add('id_twice', [...path, 'id'], `${who}: ${servo.id}번은 이미 쓰는 번호예요 (${servoIds.get(key)}). 같은 줄(${servo.bus})에 꽂은 서보는 번호가 모두 달라야 해요.`);
  } else servoIds.set(key, who);
}

/** Both ends of the joint's range must be positions this servo has. */
function checkReach(/** @type {Report} */ r, /** @type {any} */ joint, /** @type {any} */ servo, /** @type {any} */ spec,
  /** @type {string} */ who, /** @type {number} */ i) {
  const ends = [0, spec.maxPosition].map((p) => jointAngle(servo, p)).sort((a, b) => a - b);
  const tooFar = joint.limit.filter((/** @type {number} */ deg) => deg < ends[0] - SLACK || deg > ends[1] + SLACK);
  if (!tooFar.length) return;
  r.add('limit_range', ['joints', i, 'limit'], `${who}: 이 서보(${servo.model}, zero ${servo.zero})로는 ${list(tooFar.map(degrees))}까지 돌 수 없어요. `
    + `limit을 ${show([Math.ceil(ends[0]), Math.floor(ends[1])])} 안으로 줄여 주세요.`);
}

/**
 * Two or more servos on one joint pull on the same part. If they disagree they fight each other
 * until something gets hot or breaks. What looks like a mistake has to be allowed by a field of its own;
 * a note is for people and is copied along too easily. @param {Report} r @param {any} joint @param {number} i
 */
function checkTwins(r, joint, i) {
  const servos = joint.servos.filter(isMap);
  const who = `${jointTitle(joint, i)}: 서보 ${list(servos.map((/** @type {any} */ s) => s.name))}`;
  const path = ['joints', i, 'servos'];
  const different = (/** @type {(s: any) => any} */ of) => new Set(servos.map(of)).size > 1;
  if (different((s) => s.bus)) {
    r.add('twin_bus', path, `${who}: bus가 서로 달라요. 한 번의 명령으로 같은 순간에 움직이게 같은 bus에 꽂아 주세요.`);
  }
  if (different((s) => family(s.model)) && joint.mixed_models !== true) {
    r.add('twin_model', path, `${who}: 서로 다른 종류의 서보예요 (${list(servos.map((/** @type {any} */ s) => s.model))}). 같은 종류로 맞춰 주세요. 함께 써도 되는 것을 확인했다면 이 관절에 mixed_models: true를 적어 주세요.`);
  }
  if (!different((s) => s.dir) && joint.same_dir !== true) {
    r.add('twin_dir', path, `${who}: dir이 모두 같아요 (${servos[0]?.dir}). 등을 맞대고 단 서보는 서로 반대로 돌아야 해서 1과 -1이에요. 정말 같은 쪽을 보고 달렸다면 이 관절에 same_dir: true를 적어 주세요.`);
  }
}

/** The two permissions above only stand where they are needed, or they would hide the next mistake. @param {Report} r @param {any} joint @param {number} i */
function checkPermissions(r, joint, i) {
  const servos = Array.isArray(joint.servos) ? joint.servos.filter(isMap) : [];
  const kinds = (/** @type {(s: any) => any} */ of) => new Set(servos.map(of)).size;
  const needed = { same_dir: servos.length > 1 && kinds((s) => s.dir) === 1, mixed_models: kinds((s) => family(s.model)) > 1 };
  for (const [key, use] of Object.entries(needed)) {
    if (joint[key] === undefined || (use && joint[key] === true)) continue;
    r.add('permission', ['joints', i, key], `${jointTitle(joint, i)}: ${key}는 ${key === 'same_dir' ? '서보 여러 개의 dir이 모두 같은' : '서로 다른 종류의 서보를 함께 쓰는'} 관절에만 true로 적어요. 필요 없으면 지워 주세요.`);
  }
}

/** Same body and same position scale: DRS-0101 = DRS-0201, DRS-0402 = DRS-0602. @param {any} model */
function family(model) {
  const spec = Object.hasOwn(MODELS, model) ? MODELS[model] : null;
  return spec ? `${/^DRS-0[12]/.test(model) ? 'small' : 'big'}/${spec.degPerCount}` : model;
}

/** All links hang from one root, each on exactly one joint. @param {Report} r @param {any} joints */
function checkTree(r, joints) {
  if (!Array.isArray(joints)) return;
  const usable = joints.map((joint, i) => ({ joint, i })).filter(({ joint }) => isName(joint?.parent) && isName(joint?.child));
  if (usable.length !== joints.length || !usable.length) return; // names first
  /** @type {Map<string, number>} */
  const holder = new Map();
  for (const { joint, i } of usable) {
    if (joint.parent === joint.child) {
      r.add('tree_loop', ['joints', i, 'child'], `${jointTitle(joint, i)}: parent와 child가 같은 링크(${joint.child})예요. 서로 다른 두 링크를 이어 주세요.`);
      return;
    }
    if (holder.has(joint.child)) {
      const other = /** @type {number} */ (holder.get(joint.child));
      r.add('tree_two_parents', ['joints', i, 'child'], `${jointTitle(joint, i)}: child로 적은 링크 "${joint.child}"는 이미 ${jointTitle(joints[other], other)}에 매달려 있어요. 링크 하나는 관절 하나의 child로만 적어 주세요.`);
      return;
    }
    holder.set(joint.child, i);
  }
  const roots = [...new Set(usable.map(({ joint }) => joint.parent))].filter((link) => !holder.has(link));
  if (roots.length > 1) {
    const [first, ...rest] = roots;
    for (const link of rest) {
      const { joint, i } = /** @type {{ joint: any, i: number }} */ (usable.find((u) => u.joint.parent === link));
      r.add('tree_pieces', ['joints', i, 'parent'], `${jointTitle(joint, i)}: parent로 적은 링크 "${link}"를 child로 가진 관절이 없어서 로봇이 두 조각이 돼요.${maybe(link, [first, ...holder.keys()])} `
        + `모든 링크는 "${first}"에서 시작해 한 덩어리로 이어져야 해요.`);
    }
    return;
  }
  // From the root outwards; what is never reached goes round in circles.
  const reached = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const { joint } of usable) {
      if (reached.has(joint.parent) && !reached.has(joint.child)) {
        reached.add(joint.child);
        grew = true;
      }
    }
  }
  const lost = usable.filter(({ joint }) => !reached.has(joint.child));
  if (lost.length) {
    r.add('tree_loop', ['joints', lost[0].i, 'parent'], `이 관절들이 고리처럼 빙 돌아 이어져 있어요: ${list(lost.map(({ joint }) => joint.name))}. 받침이나 몸통에서 시작해 바깥쪽으로 가지처럼 이어 주세요.`);
  }
}

/** @param {Report} r @param {any} def */
function checkPoses(r, def) {
  if (def.poses === undefined) return;
  if (!Array.isArray(def.poses)) {
    r.add('poses', ['poses'], '자세(poses)는 목록이어야 해요. 예: poses: [{id: home, name: {ko: 기본 자세, en: Home}, deg: {}}]');
    return;
  }
  const joints = (Array.isArray(def.joints) ? def.joints : []).filter(isMap);
  const names = joints.map((/** @type {any} */ j) => j.name).filter(isName);
  eachNamed(r, def.poses, 'poses', 'id', { code: 'pose_twice', what: '자세' }, (pose, i) => {
    const path = ['poses', i];
    const who = `자세 ${pose.id ?? i + 1}`;
    r.keys(pose, path, FIELDS.pose, who);
    if (!isName(pose.id)) r.add('pose_id', [...path, 'id'], `${who}: id는 영어 소문자, 숫자, _로 적어 주세요. 예: ready (지금: ${show(pose.id)})`);
    r.text(pose.name, [...path, 'name'], `${who}의 이름(name)`);
    if (!isMap(pose.deg)) {
      r.add('pose_deg', [...path, 'deg'], `${who}: deg에 관절 각도를 적어 주세요. 예: {shoulder: 22, elbow: 82}. 모두 0°이면 {}예요.`);
      return;
    }
    for (const [name, deg] of Object.entries(pose.deg)) {
      if (!names.includes(name)) r.add('pose_joint', [...path, 'deg', name], `${who}: 없는 관절이에요: "${name}".${maybe(name, names)} joints에 적은 이름을 써 주세요.`);
      else if (!Number.isFinite(deg)) r.add('pose_angle', [...path, 'deg', name], `${who}: 관절 ${name}의 각도를 숫자로 적어 주세요 (지금: ${show(deg)}).`);
    }
    joints.forEach((/** @type {any} */ joint, /** @type {number} */ k) => {
      const written = Object.hasOwn(pose.deg, joint.name);
      const deg = written ? pose.deg[joint.name] : 0;
      if (!isVector(joint.limit, 2) || joint.limit[0] >= joint.limit[1]) return; // already said above
      if (!Number.isFinite(deg) || within(joint, deg)) return;
      r.add('pose_limit', written ? [...path, 'deg', joint.name] : [...path, 'deg'], `${who}: ${jointTitle(joint, k)}: ${written ? '' : '적지 않은 관절은 0°인데, '}${degrees(deg)}는 `
        + `움직일 수 있는 각도(${degrees(joint.limit[0])} ~ ${degrees(joint.limit[1])}) 밖이에요. 그 안의 각도를 적어 주세요.`);
    });
  });
}

// ─── checking shape.json ─────────────────────────────────────────

/**
 * Every rule of shape.json. It also compares the drawing with robot.yaml: a servo has to sit on the
 * axis of the joint it turns, and servos sharing a joint have to turn it the same way.
 * @param {RobotDef} def a checked definition @param {any} shape @param {Iterable<string>} [files] files next to shape.json
 * @returns {Problem[]}
 */
function checkShape(def, shape, files) {
  const r = new Report(shape);
  if (!isMap(shape) || !isMap(shape.links)) {
    r.add('shape', [], 'shape.json에는 links가 있어야 해요. 예: {"format": 1, "robot": "arm_s", "links": {"base": []}}');
    return r.problems;
  }
  if (shape.format !== FORMAT) r.add('format', ['format'], `shape.json의 format은 ${FORMAT}이어야 해요 (지금: ${show(shape.format)}).`);
  if (shape.robot !== def.id) r.add('shape_robot', ['robot'], `shape.json의 robot(${show(shape.robot)})이 로봇 id(${def.id})와 달라요.`);
  r.keys(shape, [], FIELDS.shapeFile, 'shape.json');
  const links = linkNames(def);
  const have = files ? new Set(files) : null;
  /** @type {Map<string, { link: string, matrix: Float64Array, path: (string | number)[] }>} */
  const drawn = new Map();
  for (const [link, shapes] of Object.entries(shape.links)) {
    const path = ['links', link];
    if (!links.includes(link)) {
      r.add('shape_link', path, `shape.json: robot.yaml에 없는 링크예요: "${link}".${maybe(link, links)} 관절의 parent나 child에 있는 이름을 써 주세요.`);
    }
    if (!Array.isArray(shapes)) r.add('shape', path, `shape.json: 링크 ${link}에는 모양의 목록([...])을 적어 주세요.`);
    else shapes.forEach((s, i) => checkOneShape(r, def, s, [...path, i], link, have, drawn));
  }
  if (!r.problems.length) checkServoAxes(r, def, drawn);
  return r.problems;
}

/**
 * @param {Report} r @param {RobotDef} def @param {any} s @param {(string | number)[]} path @param {string} link
 * @param {Set<string> | null} files @param {Map<string, { link: string, matrix: Float64Array, path: (string | number)[] }>} drawn
 */
function checkOneShape(r, def, s, path, link, files, drawn) {
  const who = `shape.json: 링크 ${link}의 ${/** @type {number} */ (path[2]) + 1}번째 모양`;
  if (!isMap(s) || !SHAPE_TYPES.includes(s.type)) {
    r.add('shape_type', path, `${who}: type은 ${list(SHAPE_TYPES)} 가운데 하나예요 (지금: ${show(s?.type)}).`);
    return;
  }
  r.keys(s, path, FIELDS[/** @type {'mesh'} */ (s.type === 'servo' ? 'servoShape' : s.type)], who);
  if (s.part !== undefined) r.text(s.part, [...path, 'part'], `${who}의 이름(part)`);
  if (s.type !== 'servo' && !/^#[0-9a-f]{6}$/i.test(s.color)) {
    r.add('shape_color', [...path, 'color'], `${who}: color에는 "#ff7f47"처럼 색을 적어 주세요 (지금: ${show(s.color)}).`);
  }
  const placed = ['at', 'rpy'].map((key) => s[key] === undefined || r.vector(s[key], [...path, key], who, key)).every(Boolean);
  const sizes = { box: ['size'], cylinder: ['radius', 'length'], sphere: ['radius'] }[/** @type {'box'} */ (s.type)] ?? [];
  for (const key of sizes) {
    const ok = key === 'size' ? isVector(s.size, 3) && s.size.every((/** @type {number} */ v) => v > 0) : Number.isFinite(s[key]) && s[key] > 0;
    if (!ok) r.add('shape_size', [...path, key], `${who}: ${key}에는 0보다 큰 숫자${key === 'size' ? ' 3개 [x, y, z]' : ''}를 적어 주세요 (지금: ${show(s[key])}).`);
  }
  if (s.type === 'mesh') {
    // Only files inside the robot's own folder, so a definition can never reach anything else.
    if (typeof s.file !== 'string' || !/^([\w-][\w.-]*\/)*[\w-][\w.-]*\.stl$/i.test(s.file)) {
      r.add('shape_mesh', [...path, 'file'], `${who}: file에는 로봇 폴더 안에 있는 STL 파일을 영어 이름으로 적어 주세요. 예: "meshes/base_plate.stl" (지금: ${show(s.file)})`);
    } else if (files && !files.has(s.file)) r.add('shape_mesh', [...path, 'file'], `${who}: 파일이 없어요: ${s.file}`);
  }
  if (s.type !== 'servo') return;
  if (!Object.hasOwn(MODELS, s.model)) r.add('model', [...path, 'model'], `${who}: 모르는 서보 모델이에요 (지금: ${show(s.model)}).`);
  if (s.servo === undefined) return;
  const servo = def.joints.flatMap((j) => j.servos).find((v) => v.name === s.servo);
  if (!servo) r.add('shape_servo', [...path, 'servo'], `${who}: robot.yaml에 없는 서보예요: ${show(s.servo)}.`);
  else if (servo.model !== s.model) r.add('shape_servo', [...path, 'model'], `${who}: 서보 ${s.servo}의 모델이 달라요 (robot.yaml은 ${servo.model}, shape.json은 ${s.model}).`);
  else if (drawn.has(s.servo)) r.add('shape_servo', [...path, 'servo'], `${who}: 같은 서보를 두 번 그렸어요: ${s.servo}.`);
  else if (placed) drawn.set(s.servo, { link, matrix: fromAtRpy(s.at, s.rpy), path });
}

/**
 * All HerkuleX servos count the same way round, so the drawing tells whether two servos on one joint
 * agree: the horn's side (+Z of the servo) and `dir` have to flip together.
 * @param {Report} r @param {RobotDef} def @param {Map<string, { link: string, matrix: Float64Array, path: (string | number)[] }>} drawn
 */
function checkServoAxes(r, def, drawn) {
  const zeros = linkTransforms(def);
  for (const joint of def.joints) {
    /** @type {Map<string, number>} servo → 1 when a growing count turns the joint the way its axis says */
    const turns = new Map();
    for (const servo of joint.servos) {
      const place = drawn.get(servo.name);
      if (!place) continue;
      const who = `shape.json: 서보 ${servo.name}`;
      if (place.link !== joint.parent && place.link !== joint.child) {
        r.add('shape_servo', place.path, `${who}: 관절 ${joint.name}의 서보라서 링크 ${joint.parent} 또는 ${joint.child}에 있어야 해요 (지금: ${place.link}).`);
        continue;
      }
      // Servo axis and joint axis at 0°, both seen from the child link's frame.
      const inChild = (/** @type {number[]} */ v) => transformDirection(inverseRotation(zeros[joint.child]), transformDirection(zeros[place.link], v));
      const horn = inChild(transformDirection(place.matrix, [0, 0, 1]));
      const along = horn[0] * joint.axis[0] + horn[1] * joint.axis[1] + horn[2] * joint.axis[2];
      const from = originIn(zeros[joint.child], zeros[place.link], place.matrix);
      const off = Math.hypot(...cross(from, joint.axis));
      if (Math.abs(along) < SHAPE_SLACK.cos || off > SHAPE_SLACK.mm) {
        r.add('shape_axis', place.path, `${who}: 회전축이 관절 ${joint.name}의 축과 어긋나요 (${Math.round(off * 10) / 10} mm, ${Math.round((Math.acos(Math.min(1, Math.abs(along))) * 180) / Math.PI)}°). at과 rpy를 확인해 주세요.`);
        continue;
      }
      turns.set(servo.name, Math.sign(along) * (place.link === joint.parent ? 1 : -1) * servo.dir);
    }
    if (new Set(turns.values()).size > 1) {
      r.add('twin_dir', drawn.get(joint.servos[0].name)?.path ?? [], `관절 ${joint.name}: 서보 ${list([...turns.keys()])}: 그림에서 달린 방향과 robot.yaml의 dir이 서로 맞지 않아요. 이대로 움직이면 두 서보가 서로 반대로 힘을 줘요. 반대쪽을 보고 달린 서보끼리는 dir도 반대(1과 -1)여야 해요.`);
    }
  }
}

/** @param {ArrayLike<number>} m */
function inverseRotation(m) {
  return Float64Array.from([m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1]);
}
/** Origin of a shape, seen from another link. */
function originIn(/** @type {ArrayLike<number>} */ to, /** @type {ArrayLike<number>} */ link, /** @type {ArrayLike<number>} */ shape) {
  const local = transformDirection(link, [shape[12], shape[13], shape[14]]);
  return transformDirection(inverseRotation(to), [0, 1, 2].map((k) => link[12 + k] + local[k] - to[12 + k]));
}
/** @param {number[]} a @param {number[]} b */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * A stick figure for a robot that has no shape.json yet: a rod from each joint to the next and a
 * drum on every joint axis, so a new robot can be tried before anything is drawn.
 * @param {RobotDef} def
 */
function stickShape(def) {
  /** @type {Record<string, any[]>} */
  const links = Object.fromEntries(linkNames(def).map((l) => [l, []]));
  /** Turns +Z towards v. @param {number[]} v */
  const towards = (v) => [0, (Math.atan2(Math.hypot(v[0], v[1]), v[2]) * 180) / Math.PI, (Math.atan2(v[1], v[0]) * 180) / Math.PI];
  for (const joint of def.joints) {
    links[joint.child].push({ type: 'cylinder', radius: 9, length: 30, at: [0, 0, 0], rpy: towards(joint.axis), color: '#33363d' });
    const length = Math.hypot(...joint.at);
    if (length > 1) {
      links[joint.parent].push({ type: 'cylinder', radius: 5, length, at: joint.at.map((v) => v / 2), rpy: towards(joint.at), color: '#6fa5d8' });
    }
  }
  for (const link of linkNames(def)) if (!links[link].some((s) => s.radius === 5)) links[link].push({ type: 'sphere', radius: 12, at: [0, 0, 0], color: '#ff7f47' });
  return { format: FORMAT, robot: def.id, made_by: 'stickShape', links };
}

// ─── asking a definition ─────────────────────────────────────────

/** @param {RobotDef} def @param {string} name @returns {Joint | undefined} */
const jointByName = (def, name) => def.joints.find((j) => j.name === name);

/** @param {RobotDef} def */
const servoCount = (def) => def.joints.reduce((n, j) => n + j.servos.length, 0);

/** The link everything hangs from: the base of an arm, the pelvis of a humanoid. @param {RobotDef} def */
function rootLink(def) {
  const children = new Set(def.joints.map((j) => j.child));
  return /** @type {Joint} */ (def.joints.find((j) => !children.has(j.parent))).parent;
}

/** Root first. @param {RobotDef} def @returns {string[]} */
function linkNames(def) {
  return [...new Set([rootLink(def), ...def.joints.flatMap((j) => [j.parent, j.child])])];
}

/** Everything the definition itself says is not confirmed. @param {RobotDef} def */
function unverified(def) {
  /** @type {{ joint: string | null, servo: string | null, field: string, value: any }[]} */
  const out = [];
  const collect = (/** @type {any} */ owner, /** @type {string | null} */ joint, /** @type {string | null} */ servo) => {
    for (const field of owner.unverified ?? []) out.push({ joint, servo, field, value: owner[field] });
  };
  collect(def.connection, null, null);
  for (const j of def.joints) {
    collect(j, j.name, null);
    for (const s of j.servos) collect(s, j.name, s.name);
  }
  return out;
}

/** @param {{ limit: number[] }} joint @param {number} deg */
const within = (joint, deg) => deg >= joint.limit[0] - SLACK && deg <= joint.limit[1] + SLACK;

/**
 * What is wrong with a move command; empty when it is fine. Checked before anything is sent.
 * @param {RobotDef} def @param {Record<string, any>} targets degrees by joint name
 * @returns {{ joint: string, value: any, min: number | null, max: number | null, code: 'over_limit' | 'unknown_joint' | 'not_a_number' }[]}
 */
function checkTargets(def, targets) {
  /** @type {ReturnType<typeof checkTargets>} */
  const out = [];
  for (const [name, value] of Object.entries(targets ?? {})) {
    const joint = jointByName(def, name);
    const [min, max] = joint ? joint.limit : [null, null];
    if (!joint) out.push({ joint: name, value, min, max, code: 'unknown_joint' });
    else if (typeof value !== 'number' || !Number.isFinite(value)) out.push({ joint: name, value, min, max, code: 'not_a_number' });
    else if (!within(joint, value)) out.push({ joint: name, value, min, max, code: 'over_limit' });
  }
  return out;
}

/**
 * Servo positions for joint angles; a joint with two servos gives two targets. Never gives a position
 * for an angle outside the limits.
 * @param {RobotDef} def @param {Record<string, number>} targets degrees by joint name
 * @returns {{ joint: string, servo: string, id: number | null, model: string, bus: string, dir: 1 | -1, zero: number, position: number }[]}
 */
function servoTargets(def, targets) {
  const wrong = checkTargets(def, targets);
  if (wrong.length) throw Object.assign(new Error(`${wrong[0].code}: ${wrong[0].joint} ${wrong[0].value}`), { code: wrong[0].code, info: wrong });
  return Object.entries(targets).flatMap(([name, deg]) => /** @type {Joint} */ (jointByName(def, name)).servos.map((s) => ({
    joint: name, servo: s.name, id: s.id, model: s.model, bus: s.bus, dir: s.dir, zero: s.zero, position: servoPosition(s, deg),
  })));
}

/** Position (counts) of one servo when its joint is at `deg`. @param {{ model: string, dir: number, zero: number }} servo @param {number} deg */
function servoPosition(servo, deg) {
  return Math.round(servo.zero + (servo.dir * deg) / MODELS[servo.model].degPerCount);
}

/** Joint angle that a servo position means. @param {{ model: string, dir: number, zero: number }} servo @param {number} position */
function jointAngle(servo, position) {
  return (position - servo.zero) * MODELS[servo.model].degPerCount * servo.dir + 0; // + 0: never -0
}

/** What a list of robots shows. @param {RobotDef} def */
function summary(def) {
  return {
    id: def.id, name: def.name, summary: def.summary, kind: def.kind, icon: def.icon,
    joints: def.joints.length, servos: servoCount(def), connection: def.connection, features: def.features,
    unverified: unverified(def).length,
  };
}

module.exports = {
  FORMAT, KINDS, CONNECTIONS, FEATURES, RobotDefError,
  parseRobot, checkRobot, checkShape, stickShape, unverified, jointByName, servoCount, rootLink, linkNames,
  checkTargets, servoTargets, servoPosition, jointAngle, summary,
};
