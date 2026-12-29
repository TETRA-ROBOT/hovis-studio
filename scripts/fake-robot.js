// @ts-check
'use strict';
/**
 * Dev only: a pretend robot computer, so 로봇 → 관절 조절 → 진짜 로봇에 연결 can be tried without ROS and
 * from another computer. Any robot of src/robots works. In the app itself "가상 로봇으로 연습" starts
 * the same robot with one click; what it can and cannot do is written in src/sim/virtual-robot.js.
 *
 *   node scripts/fake-robot.js [robot id=arm_s] [port=9191] [--host 0.0.0.0]
 *   then in the app: 로봇 → 관절 조절 → 진짜 로봇에 연결 → 127.0.0.1:9191
 *
 * Only this computer can reach it unless --host says otherwise. The port is never 9090 by itself:
 * a real rosbridge may be there.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { parseRobot } = require('../src/core/robot-def');
const { startVirtualRobot } = require('../src/sim/virtual-robot');

const ROBOTS = path.join(__dirname, '..', 'src', 'robots');
const USAGE = '쓰는 법: node scripts/fake-robot.js [로봇=arm_s] [포트=9191] [--host 0.0.0.0]';

/** @returns {string[]} */
function robotIds() {
  if (!fs.existsSync(ROBOTS)) return [];
  return fs.readdirSync(ROBOTS).filter((id) => fs.existsSync(path.join(ROBOTS, id, 'robot.yaml')));
}

/** @param {string} text */
function fail(text) {
  console.error(text);
  process.exitCode = 1;
}

async function main() {
  let given;
  try {
    given = parseArgs({ allowPositionals: true, options: { host: { type: 'string', default: '127.0.0.1' } } });
  } catch {
    return fail(`😥 모르는 옵션이에요.\n${USAGE}`);
  }
  const [id = 'arm_s', port = '9191'] = given.positionals;
  const { host } = given.values;
  const ids = robotIds();
  if (!ids.length) return fail('😥 src/robots 에 로봇이 없어요. 먼저 node scripts/sync-robots.js 를 실행해 주세요.');
  if (!ids.includes(id)) return fail(`😥 "${id}" 로봇은 없어요. 쓸 수 있는 로봇: ${ids.join(', ')}\n${USAGE}`);
  if (!/^\d+$/.test(port) || Number(port) > 65535) return fail(`😥 포트는 0부터 65535까지의 숫자예요. (받은 값: ${port})\n${USAGE}`);
  try {
    const def = parseRobot(fs.readFileSync(path.join(ROBOTS, id, 'robot.yaml'), 'utf8'));
    const robot = await startVirtualRobot(def, { port: Number(port), host });
    console.log(`${def.icon} 가상 ${def.name.ko} 이(가) ${host}:${robot.port} 에서 기다려요. (Ctrl+C 로 끝)`);
    console.log(`앱에서: 로봇 → 관절 조절 → ${def.name.ko} → 진짜 로봇에 연결 → ${host === '0.0.0.0' ? '이 컴퓨터의 IP 주소' : host}:${robot.port}`);
  } catch (/** @type {any} */ err) {
    if (err.code === 'EADDRINUSE') return fail(`😥 ${port}번 포트는 다른 프로그램이 쓰고 있어요. 다른 번호로 켜 주세요. 예: node scripts/fake-robot.js ${id} ${Number(port) === 9292 ? 9191 : 9292}`);
    if (['EADDRNOTAVAIL', 'ENOTFOUND', 'EAI_AGAIN'].includes(err.code)) return fail(`😥 --host ${host} 는 이 컴퓨터의 주소가 아니에요. 빼면 127.0.0.1 로 켜져요.`);
    if (err.code === 'EACCES') return fail(`😥 ${port}번 포트를 쓸 권한이 없어요. 1024보다 큰 번호로 켜 주세요.`);
    if (err.code === 'bad_robot') return fail(`😥 ${err.message}`);
    throw err;
  }
}

if (require.main === module) main();
module.exports = { main };
