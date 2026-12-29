// Block programming: Blockly blocks for HOVIS / GENIBO and a small interpreter that runs them on the
// 3D robot (and on the real robot when "진짜 로봇도 같이" is on). No eval: the page's CSP forbids it.
import { state, on, emit, toast, errorText, playMotion, stopPlayback, setPose, sendPose, homePose, jointLabel } from './app.js';
import { rawToDeg, degToRaw } from './viewer.js';
import { language, onLanguage } from './common/i18n.js';
import { tr } from './tr.js';

const Blockly = globalThis.Blockly;
const api = window.studio;
const $ = (id) => document.getElementById(id);
let workspace = null;
let run = null; // { stop: boolean }

const motionOptions = () => (state.motions.length ? state.motions.map((m, i) => [m.name, String(i)]) : [[tr('(모션 없음)'), '-1']]);
const jointOptions = () => {
  const r = state.robot;
  if (!r) return [['-', '-1']];
  return r.motors.slice(0, r.motorCount).map((_, i) => [`${i} ${jointLabel(i)}`, String(i)]);
};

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
  const { robot } = state;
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
  while (true) {
    if (run?.stop) {
      if (state.robot === robot) setPose(state.pose, { fromPlayback: true }); // and the robot stops where the picture does
      throw new Stop();
    }
    const now = performance.now() - start;
    if (told < ms && now >= told) tell(now);
    const k = ms > 0 ? Math.min(1, now / ms) : 1;
    const pose = at(k);
    state.pose = pose;
    window.__studio.viewer.setPose(pose);
    if (k >= 1) break;
    await sleep(16);
  }
  setPose(target, { fromRobot: true }); // it is there already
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
      const id = Number(b.getFieldValue('J'));
      return state.robot?.motors[id] ? Math.round(rawToDeg(state.robot.motors[id], state.pose[id]) * 10) / 10 : 0;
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
      const item = state.motions[Number(b.getFieldValue('M'))];
      if (!item) throw new Error(tr('실행할 모션이 없어요. 🎬 모션 탭에서 모션을 먼저 만들거나 열어 주세요.'));
      const done = playMotion(item.motion);
      while (state.playing) {
        if (run?.stop) { stopPlayback(); throw new Stop(); }
        await sleep(30);
      }
      await done;
      return;
    }
    case 'hovis_joint': {
      const id = Number(b.getFieldValue('J'));
      const m = state.robot?.motors[id];
      if (!m) return;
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
      await api.call('playMotion', Number(b.getFieldValue('N')), false);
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
      while (true) {
        await execute(b.getInputTargetBlock('DO'));
        await wait(1);
      }
    case 'controls_whileUntil': {
      const until = b.getFieldValue('MODE') === 'UNTIL';
      while (Boolean(await value(b, 'BOOL', false)) !== until) {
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
  run = { stop: false };
  state.running = true;
  vars.clear();
  $('prog-state').textContent = state.live && state.connection ? tr('실행 중 (진짜 로봇도 같이)') : tr('실행 중 (3D 시뮬레이션)');
  try {
    for (const b of starts) await execute(b);
    $('prog-state').textContent = tr('끝났어요');
    emit('program-done');
  } catch (e) {
    $('prog-state').textContent = e instanceof Stop ? tr('멈췄어요') : '';
    if (!(e instanceof Stop)) toast(e.code ? errorText(e) : e.message, true);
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

  /** Block texts are fixed when a block is made, so another language means a new workspace with the same program. */
  const build = () => {
    const program = workspace && restored ? Blockly.serialization.workspaces.save(workspace) : null;
    workspace?.dispose();
    defineBlocks();
    workspace = Blockly.inject($('blockly'), {
      toolbox: toolbox(), media: '../../node_modules/blockly/media/', sounds: false, trashcan: true,
      zoom: { controls: true, wheel: true, startScale: 0.9 }, grid: { spacing: 24, length: 3, colour: '#e3e8f2', snap: true },
    });
    if (program) Blockly.serialization.workspaces.load(program, workspace);
    workspace.addChangeListener((e) => {
      if (e.isUiEvent || !restored) return;
      localStorage.setItem('program', JSON.stringify(Blockly.serialization.workspaces.save(workspace)));
    });
    window.__blocks = { workspace, runProgram };
  };
  build();
  onLanguage(async (lang) => {
    if (run) run.stop = true;
    $('prog-state').textContent = '';
    await useMessages(lang);
    if (lang === language()) build(); // not when somebody switched back meanwhile
  });
  const restore = () => {
    if (restored || !state.robot) return;
    restored = true;
    const saved = localStorage.getItem('program');
    try {
      if (saved) Blockly.serialization.workspaces.load(JSON.parse(saved), workspace);
    } catch { /* old program from another version */ }
  };
  on('robot', restore);
  restore();
  on('tab', (name) => { if (name === 'blocks') setTimeout(() => Blockly.svgResize(workspace), 0); });
  on('stop', () => { if (run) run.stop = true; });
  $('prog-run').addEventListener('click', runProgram);
  $('prog-stop').addEventListener('click', () => { if (run) run.stop = true; stopPlayback(); });
  $('prog-save').addEventListener('click', async () => {
    const r = await api.call('saveProgram', Blockly.serialization.workspaces.save(workspace)).catch((e) => toast(errorText(e), true));
    if (r) toast(tr('저장했어요.'));
  });
  $('prog-open').addEventListener('click', async () => {
    const r = await api.call('openProgram').catch((e) => toast(errorText(e), true));
    if (r) Blockly.serialization.workspaces.load(r.program, workspace);
  });
}
