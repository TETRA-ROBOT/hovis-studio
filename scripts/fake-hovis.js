// @ts-check
'use strict';
/**
 * Dev only: a virtual HOVIS that other programs and computers can reach, as if
 * `ros2 launch herkulex_buddy hovis.launch.py` ran here, so the 관제 tab can be tried without ROS.
 * In the app itself "🧪 가상 HOVIS 로 연습하기" starts the same robot with one click; what it can and
 * cannot do is written in src/sim/virtual-hovis.js.
 *
 *   node scripts/fake-hovis.js [port=9090] [lite|fighter] [speed=1]     (speed > 1 walks faster, for quick checks)
 *   then in HOVIS Studio: 🛰️ 관제 → ➕ 로봇 추가 → 주소 localhost:9090
 */
const { startVirtualHovis } = require('../src/sim/virtual-hovis');

async function main() {
  const [port = '9090', wanted = 'lite', speed = '1'] = process.argv.slice(2);
  const model = wanted === 'fighter' ? 'fighter' : 'lite';
  try {
    const hovis = await startVirtualHovis({ port: Number(port), host: '0.0.0.0', model, speed: Number(speed) });
    console.log(`가상 HOVIS ${model} 가 ws://localhost:${hovis.port} 에서 기다려요. (Ctrl+C 로 끝)`);
  } catch (/** @type {any} */ err) {
    if (err.code !== 'EADDRINUSE') throw err;
    console.error(`😥 ${port}번 포트는 다른 프로그램이 쓰고 있어요. 다른 번호로 켜 주세요. 예: node scripts/fake-hovis.js 9191`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = { main };
