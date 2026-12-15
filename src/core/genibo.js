// @ts-check
'use strict';
/**
 * GENIBO (SD / Edu) for simulation. HYULIM A-TECH (robot division, formerly Dongbu Robot) publishes no 3D data or motion protocol for GENIBO, so
 * this is our own simple model of its 15 joints, built from boxes and balls in the same part format
 * the DR-SIM robots use (see dhf.js), so one renderer and one motion editor serve both.
 *
 *   0 neck pan, 1 neck tilt, 2 tail
 *   legs (abduct, hip, knee): front right 3-5, front left 6-8, rear right 9-11, rear left 12-14
 */

const BODY = 0xffe9e4da | 0; // warm white plastic
const DARK = 0xff4a4a52 | 0;
const EYE = 0xff3fa9f5 | 0;

/** @returns {import('./dhf').Part} */
function part(o) {
  return {
    joint: -1, color: BODY, model: 0, filled: true, texture: -1, reset: false, size: [10, 10, 10, 0, 0],
    axis: 0, dir: 0, angle: 0, angleOffset: 0, offset: [0, 0, 0, 0, 0, 0],
    chain: [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
    pick: [0, 0, 0], caption: '', ...o,
  };
}

const at = (x, y, z) => [[x, y, z, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];

function leg(first, x, z, name, mirror) {
  const side = mirror ? 1 : 0;
  return [
    part({ reset: true, chain: at(x, -20, z), joint: first, axis: 2, dir: side, color: DARK, size: [28, 30, 34, 0, 0], caption: `${name} 벌리기` }),
    part({ joint: first + 1, axis: 1, size: [24, 64, 30, 0, 0], offset: [0, -30, 0, 0, 0, 0], caption: `${name} 엉덩이` }),
    part({ chain: at(0, -62, 0), joint: first + 2, axis: 1, color: DARK, size: [20, 62, 22, 0, 0], offset: [0, -30, 0, 0, 0, 0], caption: `${name} 무릎` }),
    part({ chain: at(0, -62, 4), model: 2, size: [14, 0, 16, 0, 0], caption: `${name} 발` }),
  ];
}

const parts = [
  part({ reset: true, size: [96, 70, 180, 0, 0], caption: '몸통' }),
  part({ reset: true, chain: at(0, 30, 92), joint: 0, axis: 0, color: DARK, model: 1, size: [16, 30, 16, 0, 0], offset: [0, 10, 0, 0, 0, 0], caption: '목 좌우' }),
  part({ chain: at(0, 26, 0), joint: 1, axis: 1, dir: 1, size: [84, 72, 86, 0, 0], offset: [0, 26, 34, 0, 0, 0], caption: '머리 위아래' }),
  part({ size: [40, 30, 30, 0, 0], offset: [0, 12, 84, 0, 0, 0], caption: '주둥이' }),
  part({ model: 2, color: DARK, size: [8, 0, 12, 0, 0], offset: [0, 22, 100, 0, 0, 0], caption: '코' }),
  part({ model: 2, color: EYE, size: [9, 0, 12, 0, 0], offset: [-22, 38, 77, 0, 0, 0], caption: '오른눈' }),
  part({ model: 2, color: EYE, size: [9, 0, 12, 0, 0], offset: [22, 38, 77, 0, 0, 0], caption: '왼눈' }),
  part({ color: DARK, size: [14, 56, 34, 0, 0], offset: [-46, 30, 30, 0, 0, -20], caption: '오른귀' }),
  part({ color: DARK, size: [14, 56, 34, 0, 0], offset: [46, 30, 30, 0, 0, 20], caption: '왼귀' }),
  part({ reset: true, chain: [[0, 22, -90, 0, -35, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]], joint: 2, axis: 0, color: DARK, model: 1, size: [6, 60, 6, 0, 0], offset: [0, 0, -30, 0, 90, 0], caption: '꼬리' }),
  ...leg(3, -40, 62, '앞 오른다리', false),
  ...leg(6, 40, 62, '앞 왼다리', true),
  ...leg(9, -40, -62, '뒤 오른다리', false),
  ...leg(12, 40, -62, '뒤 왼다리', true),
];

const NAMES = ['목 좌우', '목 위아래', '꼬리', '앞오른 벌리기', '앞오른 엉덩이', '앞오른 무릎', '앞왼 벌리기', '앞왼 엉덩이', '앞왼 무릎',
  '뒤오른 벌리기', '뒤오른 엉덩이', '뒤오른 무릎', '뒤왼 벌리기', '뒤왼 엉덩이', '뒤왼 무릎'];
const LIMITS = [[-60, 60], [-30, 40], [-60, 60], [-30, 30], [-80, 80], [-100, 20], [-30, 30], [-80, 80], [-100, 20],
  [-30, 30], [-80, 80], [-20, 100], [-30, 30], [-80, 80], [-20, 100]];

/** @returns {import('./dhf').Motor[]} */
function motors() {
  return NAMES.map((nickName, id) => ({
    id, dir: 0, limitUp: LIMITS[id][1], limitDown: LIMITS[id][0], center: 512, mechMove: 1024, mechAngle: 300,
    initAngle: 0, initAngle2: 0, nickName, group: 0, mirror: -1,
  }));
}

function geniboRobot() {
  return {
    id: 'builtin:genibo', name: 'GENIBO (SD·Edu)', family: 'genibo', motorCount: 15, motors: motors(),
    parts, meshes: {}, canDownload: false, floor: -150,
  };
}

module.exports = { geniboRobot };
