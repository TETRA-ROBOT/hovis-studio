// Block programming: Blockly blocks for HOVIS / GENIBO and a small interpreter that runs them on the
// 3D robot (and on the real robot when "진짜 로봇도 같이" is on). No eval: the page's CSP forbids it.
import { state, on, emit, toast, showError, playMotion, stopMoving, stopPlayback, setPose, sendPose, homePose, jointLabel, awayMotion } from './app.js';
import { startMotion } from './robot-tab.js';
import { rawToDeg, degToRaw } from './viewer.js';
import { language, onLanguage } from './common/i18n.js';
import { tr } from './tr.js';

const Blockly = globalThis.Blockly;
const api = window.studio;
const $ = (id) => document.getElementById(id);
let workspace = null;
let run = null; // { stop: boolean, moving: boolean }

/** Names of the motions that blocks use, by key. Some are not in the list: made before a restart, or for another robot. */
const used = new Map();
const motionBlocks = () => workspace.getBlocksByType('hovis_motion');
const motionOf = (key) => state.motions.find((m) => m.key === key);
/** The motion with this name, for a block whose own one is gone. Not a blank one: the app makes a "새 모션 1" at every start. */
const namesake = (name) => state.motions.find((m) => m.name === name && !m.blank);

/** A new block plays the first of these: the motion that is open, and a blank one only when there is nothing else. */
function motionOptions() {
  const rank = (m) => (m.blank ? 2 : 0) + (m === state.motions[state.active] ? 0 : 1);
  const there = [...state.motions].sort((a, b) => rank(a) - rank(b)).map((m) => [m.name, m.key]);
  const gone = [...used].filter(([key]) => !motionOf(key)).map(([key, name]) => [tr('(없음) {name}', { name }), key]);
  return [...(there.length ? there : [[tr('(모션 없음)'), '-1']]), ...gone];
}
/** Joints that blocks ask for. One that the robot does not have stays in its block and says so, like a motion. */
const asked = new Set();
const jointFields = () => workspace.getAllBlocks(false).map((b) => b.getField('J')).filter(Boolean);

function jointOptions() {
  const r = state.robot;
  const there = r ? r.motors.slice(0, r.motorCount).map((_, i) => [`${i} ${jointLabel(i)}`, String(i)]) : [['-', '-1']];
  const gone = [...asked].filter((j) => !(Number(j) < (r?.motorCount ?? 0))).map((j) => [tr('(없음) {name}', { name: j }), j]);
  return [...there, ...gone];
}

/** The program as it is kept. The names of its motions go along: after a restart nothing else is left of them. A blank one has nothing to remember. */
function programOf() {
  const keys = new Set(motionBlocks().map((b) => b.getFieldValue('M')));
  for (const m of state.motions) if (keys.has(m.key) && !m.blank) used.set(m.key, m.name);
  for (const field of jointFields()) asked.add(field.getValue());
  const named = [...used].filter(([key]) => keys.has(key) && !(motionOf(key) ?? awayMotion(key))?.blank);
  return { ...Blockly.serialization.workspaces.save(workspace), motions: Object.fromEntries(named) };
}

/** For changes that nobody makes by hand: without events there is nothing to undo, and nothing is kept by itself. @param {() => void} change */
function quietly(change) {
  Blockly.Events.disable();
  try {
    change();
  } finally {
    Blockly.Events.enable();
  }
}

/** A program came while the screen was away. */
let unseen = false;
/** Shows the program from its first block. While the screen is away Blockly does not know how big it is, and pushes all blocks into the corner. */
function showStart() {
  unseen = !$('blockly').offsetParent;
  if (unseen) return;
  Blockly.svgResize(workspace);
  const { left, top } = workspace.getBlocksBoundingBox();
  workspace.scroll(24 - left * workspace.scale, 24 - top * workspace.scale);
}

/** Puts a program on the table. A motion or a joint that is not there stays in its block and says so; no other one takes its place. @param {any} kept */
function load({ motions = {}, ...program }) {
  const keyNow = (key) => {
    if (motionOf(key)) return key;
    const name = Object.hasOwn(motions, key) ? String(motions[key]) : null;
    // Without a name it was a blank motion, or a program of an older version: that one kept the place in the list.
    const item = awayMotion(key) ? null : name === null ? state.motions[Math.max(0, Number(key) || 0)] : namesake(name);
    if (!item) used.set(key, name ?? used.get(key) ?? tr('모션 {n}', { n: Number(key) + 1 || '?' }));
    return item?.key ?? key;
  };
  const visit = (part) => {
    if (!part || typeof part !== 'object') return;
    if (part.type === 'hovis_motion' && part.fields) part.fields.M = keyNow(String(part.fields.M));
    if (part.fields?.J !== undefined) asked.add(String(part.fields.J));
    Object.values(part).forEach(visit);
  };
  visit(program);
  quietly(() => Blockly.serialization.workspaces.load(program, workspace));
  showStart();
}

/** Shows a choice with the list as it is now. */
function choose(field, value) {
  field.getOptions(false);
  field.setValue(value);
  field.forceRerender();
}

/** Motion blocks show the list as it is now: a new name, a motion that is back, or one that left with its robot. */
function followMotions() {
  const replaced = new Set();
  quietly(() => {
    for (const field of motionBlocks().map((b) => b.getField('M'))) {
      const key = field.getValue();
      let now = key;
      if (key === '-1') now = state.motions[0]?.key ?? key; // made when there was no motion at all
      else if (!motionOf(key)) {
        if (!used.has(key)) used.set(key, field.getText()); // so far its name stands only on the block
        const away = awayMotion(key);
        if (away?.blank) now = state.motions.find((m) => m.blank)?.key ?? key; // nobody has put anything into it: the blank one of this robot does as well
        else if (!away) now = namesake(used.get(key))?.key ?? key;
      }
      choose(field, now);
      if (now !== key) replaced.add(key);
    }
  });
  for (const key of replaced) used.delete(key);
}

/** Joint blocks name the joints of the robot that is there now. */
const followJoints = () => quietly(() => jointFields().forEach((field) => choose(field, field.getValue())));

/** Blockly's own words; index.html brings the Korean ones, the others are fetched when first needed. */
const messages = { ko: { ...Blockly.Msg } };
async function useMessages(lang) {
  if (!messages[lang]) {
    await new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = `../../node_modules/blockly/msg/${lang}.js`;
      script.addEventListener('load', resolve);
      script.addEventListener('error', resolve);
      document.head.append(script);
    });
    messages[lang] = { ...Blockly.Msg };
  }
  Object.assign(Blockly.Msg, messages[lang]);
}

function defineBlocks() {
  for (const type of Object.keys(Blockly.Blocks)) if (type.startsWith('hovis_')) delete Blockly.Blocks[type]; // again, in another language
  Blockly.common.defineBlocksWithJsonArray([
    { type: 'hovis_motion', message0: tr('🎬 모션 %1 실행'), args0: [{ type: 'field_dropdown', name: 'M', options: motionOptions }],
      previousStatement: null, nextStatement: null, colour: 20, tooltip: tr('모션 목록에 있는 모션을 처음부터 끝까지 실행해요') },
    { type: 'hovis_joint', message0: tr('🦾 관절 %1 을 %2 도로 %3 ms 동안'), args0: [
      { type: 'field_dropdown', name: 'J', options: jointOptions }, { type: 'input_value', name: 'DEG', check: 'Number' },
      { type: 'field_number', name: 'MS', value: 500, min: 0, max: 10000 }],
    inputsInline: true, previousStatement: null, nextStatement: null, colour: 20 },
    { type: 'hovis_home', message0: tr('🧍 기본 자세로 %1 ms 동안'), args0: [{ type: 'field_number', name: 'MS', value: 800, min: 0, max: 10000 }],
      previousStatement: null, nextStatement: null, colour: 20 },
    { type: 'hovis_wait', message0: tr('⏳ %1 ms 기다리기'), args0: [{ type: 'input_value', name: 'MS', check: 'Number' }],
      inputsInline: true, previousStatement: null, nextStatement: null, colour: 120 },
    { type: 'hovis_robot_motion', message0: tr('🤖 로봇에 저장된 모션 %1 번 실행'), args0: [{ type: 'field_number', name: 'N', value: 0, min: 0, max: 127 }],
      previousStatement: null, nextStatement: null, colour: 260, tooltip: tr('로봇(DRC)에 넣어 둔 모션을 실행해요. 3D 화면은 움직이지 않아요.') },
    { type: 'hovis_buzz', message0: tr('🔔 버저 %1 번 울리기'), args0: [{ type: 'field_number', name: 'N', value: 1, min: 1, max: 63 }],
      previousStatement: null, nextStatement: null, colour: 260 },
    { type: 'hovis_joint_angle', message0: tr('관절 %1 의 각도'), args0: [{ type: 'field_dropdown', name: 'J', options: jointOptions }],
      output: 'Number', colour: 230 },
    { type: 'hovis_forever', message0: tr('🔁 계속 반복 %1'), args0: [{ type: 'input_statement', name: 'DO' }], previousStatement: null, colour: 120 },
  ]);
}

const toolbox = () => ({
  kind: 'categoryToolbox',
  contents: [
    { kind: 'category', name: tr('로봇'), colour: '20', contents: [
      { kind: 'block', type: 'hovis_motion' },
      { kind: 'block', type: 'hovis_joint', inputs: { DEG: { shadow: { type: 'math_number', fields: { NUM: 30 } } } } },
      { kind: 'block', type: 'hovis_home' },
      { kind: 'block', type: 'hovis_joint_angle' },
    ] },
    { kind: 'category', name: tr('진짜 로봇'), colour: '260', contents: [
      { kind: 'block', type: 'hovis_robot_motion' },
      { kind: 'block', type: 'hovis_buzz' },
    ] },
    { kind: 'category', name: tr('흐름'), colour: '120', contents: [
      { kind: 'block', type: 'hovis_wait', inputs: { MS: { shadow: { type: 'math_number', fields: { NUM: 500 } } } } },
      { kind: 'block', type: 'controls_repeat_ext', inputs: { TIMES: { shadow: { type: 'math_number', fields: { NUM: 3 } } } } },
      { kind: 'block', type: 'hovis_forever' },
      { kind: 'block', type: 'controls_whileUntil' },
      { kind: 'block', type: 'controls_if' },
      { kind: 'block', type: 'controls_for', inputs: {
        FROM: { shadow: { type: 'math_number', fields: { NUM: 1 } } }, TO: { shadow: { type: 'math_number', fields: { NUM: 5 } } },
        BY: { shadow: { type: 'math_number', fields: { NUM: 1 } } } } },
    ] },
    { kind: 'category', name: tr('논리'), colour: '210', contents: [
      { kind: 'block', type: 'logic_compare' }, { kind: 'block', type: 'logic_operation' },
      { kind: 'block', type: 'logic_negate' }, { kind: 'block', type: 'logic_boolean' },
    ] },
    { kind: 'category', name: tr('숫자'), colour: '230', contents: [
      { kind: 'block', type: 'math_number' }, { kind: 'block', type: 'math_arithmetic' },
      { kind: 'block', type: 'math_random_int', inputs: {
        FROM: { shadow: { type: 'math_number', fields: { NUM: 1 } } }, TO: { shadow: { type: 'math_number', fields: { NUM: 6 } } } } },
    ] },
    { kind: 'category', name: tr('변수'), colour: '330', custom: 'VARIABLE' },
  ],
});

/* ---------- interpreter ---------- */

class Stop extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wait(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (run?.stop) throw new Stop();
    await sleep(Math.min(50, end - performance.now()));
  }
}

/** A servo command lasts 2.8 s at most: the robot gets a longer way in legs. */
const LEG_MS = 2500;

/** Eases the 3D pose to `target` over ms, and the robot with it. */
async function moveTo(target, ms) {
  const from = state.pose.slice();
  /** The pose on the way, from 0 to 1. */
  const at = (k) => from.map((p, i) => p + ((target[i] ?? p) - p) * k);
  let told = 0; // how much of the way the robot knows, in ms
  const tell = (now) => {
    const next = Math.min(ms, told + LEG_MS);
    sendPose(at(ms > 0 ? next / ms : 1), Math.max(200, next - now)).catch(() => undefined);
    told = next;
  };
  const start = performance.now();
  tell(0);
  run.moving = true;
  while (true) {
    if (run.stop) throw new Stop();
    const now = performance.now() - start;
    if (told < ms && now >= told) tell(now);
    const k = ms > 0 ? Math.min(1, now / ms) : 1;
    const pose = at(k);
    state.pose = pose;
    window.__studio.viewer.setPose(pose);
    if (k >= 1) break;
    await sleep(16);
  }
  run.moving = false;
  setPose(target, { fromRobot: true }); // it is there already
}

/** A joint on its way stops where the picture is, and the robot with it: now, because another robot may come next. */
function endProgram() {
  if (!run || run.stop) return;
  run.stop = true;
  stopPlayback();
  if (run.moving) setPose(state.pose, { fromPlayback: true });
}

/** The joint of a block. One that this robot does not have stops the program and says so, like a motion. */
function jointFor(b) {
  const id = Number(b.getFieldValue('J'));
  const motor = state.robot?.motors[id];
  if (!motor) throw new Error(tr('이 로봇에는 {n}번 관절이 없어요. 블록에서 다른 관절을 골라 주세요.', { n: id }));
  return { id, motor };
}

async function value(block, name, fallback = 0) {
  const b = block.getInputTargetBlock(name);
  return b ? evaluate(b) : fallback;
}

async function evaluate(b) {
  switch (b.type) {
    case 'math_number': return Number(b.getFieldValue('NUM'));
    case 'logic_boolean': return b.getFieldValue('BOOL') === 'TRUE';
    case 'math_arithmetic': {
      const a = await value(b, 'A'); const c = await value(b, 'B');
      return { ADD: a + c, MINUS: a - c, MULTIPLY: a * c, DIVIDE: c ? a / c : 0, POWER: a ** c }[b.getFieldValue('OP')];
    }
    case 'math_random_int': {
      const lo = await value(b, 'FROM'); const hi = await value(b, 'TO');
      return Math.floor(Math.min(lo, hi) + Math.random() * (Math.abs(hi - lo) + 1));
    }
    case 'logic_compare': {
      const a = await value(b, 'A'); const c = await value(b, 'B');
      return { EQ: a === c, NEQ: a !== c, LT: a < c, LTE: a <= c, GT: a > c, GTE: a >= c }[b.getFieldValue('OP')];
    }
    case 'logic_operation': {
      const a = await value(b, 'A', false);
      if (b.getFieldValue('OP') === 'AND') return a && value(b, 'B', false);
      return a || value(b, 'B', false);
    }
    case 'logic_negate': return !(await value(b, 'BOOL', false));
    case 'variables_get': return vars.get(b.getFieldValue('VAR')) ?? 0;
    case 'hovis_joint_angle': {
      const { id, motor } = jointFor(b);
      return Math.round(rawToDeg(motor, state.pose[id]) * 10) / 10;
    }
    default: return 0;
  }
}

const vars = new Map();

async function execute(block) {
  for (let b = block; b; b = b.getNextBlock()) {
    if (run?.stop) throw new Stop();
    if (b.isEnabled && !b.isEnabled()) continue;
    workspace.highlightBlock(b.id);
    await step(b);
  }
}

async function step(b) {
  switch (b.type) {
    case 'hovis_motion': {
      const key = b.getFieldValue('M');
      const item = motionOf(key);
      if (!item && used.has(key)) throw new Error(tr('“{name}” 모션이 지금은 없어요. 🎬 모션 탭에서 다시 만들거나 열고, 블록에서 골라 주세요.', { name: used.get(key) }));
      if (!item) throw new Error(tr('실행할 모션이 없어요. 🎬 모션 탭에서 모션을 먼저 만들거나 열어 주세요.'));
      await playMotion(item.motion);
      return;
    }
    case 'hovis_joint': {
      const { id, motor: m } = jointFor(b);
      const deg = await value(b, 'DEG');
      const lo = Math.min(m.limitDown, m.limitUp); const hi = Math.max(m.limitDown, m.limitUp);
      const target = state.pose.slice();
      target[id] = degToRaw(m, lo || hi ? Math.max(lo, Math.min(hi, deg)) : deg);
      await moveTo(target, Number(b.getFieldValue('MS')));
      return;
    }
    case 'hovis_home': await moveTo(homePose(), Number(b.getFieldValue('MS'))); return;
    case 'hovis_wait': await wait(await value(b, 'MS', 500)); return;
    case 'hovis_robot_motion':
      if (!state.connection) throw Object.assign(new Error(''), { code: 'not_connected' });
      await startMotion(Number(b.getFieldValue('N')));
      return;
    case 'hovis_buzz':
      if (!state.connection) throw Object.assign(new Error(''), { code: 'not_connected' });
      await api.call('buzz', Number(b.getFieldValue('N')));
      return;
    case 'controls_repeat_ext': {
      const n = await value(b, 'TIMES', 0);
      for (let i = 0; i < n; i += 1) await execute(b.getInputTargetBlock('DO'));
      return;
    }
    case 'hovis_forever':
      while (!b.isDeadOrDying()) { // somebody may take the block away while it runs
        await execute(b.getInputTargetBlock('DO'));
        await wait(1);
      }
      return;
    case 'controls_whileUntil': {
      const until = b.getFieldValue('MODE') === 'UNTIL';
      while (!b.isDeadOrDying() && Boolean(await value(b, 'BOOL', false)) !== until) {
        await execute(b.getInputTargetBlock('DO'));
        await wait(1);
      }
      return;
    }
    case 'controls_for': {
      const name = b.getFieldValue('VAR');
      const from = await value(b, 'FROM'); const to = await value(b, 'TO'); const by = Math.abs(await value(b, 'BY', 1)) || 1;
      for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? by : -by) {
        vars.set(name, i);
        await execute(b.getInputTargetBlock('DO'));
      }
      return;
    }
    case 'controls_if': {
      let k = 0;
      for (; b.getInput(`IF${k}`); k += 1) {
        if (await value(b, `IF${k}`, false)) return execute(b.getInputTargetBlock(`DO${k}`));
      }
      if (b.getInput('ELSE')) await execute(b.getInputTargetBlock('ELSE'));
      return;
    }
    case 'variables_set': vars.set(b.getFieldValue('VAR'), await value(b, 'VALUE')); return;
    case 'math_change': vars.set(b.getFieldValue('VAR'), (vars.get(b.getFieldValue('VAR')) ?? 0) + await value(b, 'DELTA', 1)); return;
    default:
  }
}

async function runProgram() {
  if (run) return;
  const tops = workspace.getTopBlocks(true).filter((b) => b.previousConnection === null || !b.getPreviousBlock());
  const starts = tops.filter((b) => !b.outputConnection);
  if (!starts.length) return toast(tr('실행할 블록이 없어요. 왼쪽에서 블록을 끌어다 놓아 주세요.'));
  stopMoving(); // a motion that still plays: one thing at a time
  run = { stop: false, moving: false };
  state.running = true;
  vars.clear();
  $('prog-state').textContent = state.live && state.connection ? tr('실행 중 (진짜 로봇도 같이)') : tr('실행 중 (3D 시뮬레이션)');
  try {
    for (const b of starts) await execute(b);
    if (run.stop) throw new Stop(); // in the middle of the last block
    $('prog-state').textContent = tr('끝났어요');
    emit('program-done');
  } catch (e) {
    $('prog-state').textContent = e instanceof Stop ? tr('멈췄어요') : '';
    if (e.code) showError(e);
    else if (!(e instanceof Stop)) toast(e.message, true);
  } finally {
    workspace.highlightBlock(null);
    run = null;
    state.running = false;
  }
}

export function setupBlocks() {
  // Joint dropdowns need the robot's joint list, so restore the saved program
  // only after the first robot has loaded; otherwise every joint choice is lost.
  let restored = false;
  /** What this page last read from the storage or wrote into it. Something else there now is newer work, from another tab of the preview. */
  let known = null;
  const save = () => {
    if (!restored) return;
    known = JSON.stringify(programOf());
    localStorage.setItem('program', known);
  };

  /** Block texts are fixed when a block is made, so another language means a new workspace with the same program. */
  const build = () => {
    const program = workspace && restored ? programOf() : null;
    workspace?.dispose();
    defineBlocks();
    workspace = Blockly.inject($('blockly'), {
      toolbox: toolbox(), media: '../../node_modules/blockly/media/', sounds: false, trashcan: true,
      modalInputs: false, // on a phone, too, a number is typed in its block and not in a window of the browser
      zoom: { controls: true, wheel: true, pinch: true, startScale: 0.9 }, grid: { spacing: 24, length: 3, colour: '#e1eae8', snap: true },
    });
    if (program) load(program);
    workspace.addChangeListener((e) => { if (!e.isUiEvent) save(); });
    window.__blocks = { workspace, runProgram };
  };
  build();
  onLanguage(async (lang) => {
    endProgram();
    $('prog-state').textContent = '';
    await useMessages(lang);
    if (lang === language()) build(); // not when somebody switched back meanwhile
  });
  const restore = () => {
    if (restored || !state.robot) return;
    restored = true;
    known = localStorage.getItem('program');
    try {
      if (known) load(JSON.parse(known));
    } catch { /* old program from another version */ }
  };
  on('robot', restore);
  on('robot', followJoints);
  restore();
  for (const event of ['robot', 'motions']) {
    on(event, () => {
      if (!motionBlocks().length) return;
      followMotions();
      if (localStorage.getItem('program') === known) save(); // nobody changed the program here
    });
  }
  on('tab', (name) => { if (name === 'blocks') setTimeout(() => (unseen ? showStart() : Blockly.svgResize(workspace)), 0); });
  on('stop', endProgram);
  // Blockly's number boxes are text boxes: a space would make the number 0. Here it writes nothing, as in every other number box.
  document.addEventListener('keydown', (e) => { if (e.code === 'Space' && e.target.matches?.('.blocklyHtmlInput')) e.preventDefault(); }, true);
  $('prog-run').addEventListener('click', runProgram);
  $('prog-stop').addEventListener('click', () => stopMoving(true));
  $('prog-save').addEventListener('click', async () => {
    const r = await api.call('saveProgram', programOf()).catch(showError);
    if (r) toast(tr('저장했어요.'));
  });
  $('prog-open').addEventListener('click', async () => {
    const r = await api.call('openProgram').catch(showError);
    if (!r) return;
    const refuse = () => toast(tr('이 파일은 블록 프로그램이 아닌 것 같아요.'), true);
    if (!r.program?.blocks && !r.program?.motions) return refuse(); // a program without any block still has `motions`
    stopMoving(); // the program that runs is about to go
    const before = programOf();
    try {
      load(r.program);
      workspace.clearUndo(); // it would put blocks of the old program into this one
      save();
    } catch {
      load(before); // half of the other one may be on the table
      refuse();
    }
  });
}
