// Dev only: goes through the phone app on an emulator or a phone with USB debugging and saves screenshots.
//   node scripts/android-walk.js <folder> [part ...]
// Needs adb, one device, and the debug APK installed (only that lets us talk to its WebView). Parts:
//   looks                                     every screen, upright and sideways: does it fit?
//   phone                                     what only the phone has: back button, Wi-Fi, files
//   remote                                    🦾 → 🕹️: the remote control in the Studio, with its virtual robot
//   play studio joints fleet maps care lab    the same walk as on the PC (scripts/walkthrough.js)
// Starting a screen directly needs `adb root`, which emulators without the Play Store have.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP = 'io.github.tetrarobot.hovis';
const PORT = 9333;
const PC_PARTS = ['play', 'studio', 'joints', 'fleet', 'maps', 'care', 'lab'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const shell = (command) => adb('shell', command);

const [folder = 'screenshots', ...wanted] = process.argv.slice(2);
fs.mkdirSync(folder, { recursive: true });
let failures = 0;
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` (${detail})`}`);
  if (!ok) failures += 1;
};
const shot = async (name) => {
  fs.writeFileSync(path.join(folder, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));
};

/** The page in the WebView, over the DevTools protocol. */
async function connect() {
  for (const end = Date.now() + 40000; ; await wait(500)) {
    try {
      const socket = `webview_devtools_remote_${shell(`pidof ${APP} || true`).trim()}`; // the one of an app that was just closed can still be listed
      if (!shell('cat /proc/net/unix').includes(`@${socket}\n`)) throw new Error('no WebView yet');
      adb('forward', `tcp:${PORT}`, `localabstract:${socket}`);
      const pages = await (await fetch(`http://localhost:${PORT}/json`)).json();
      const page = pages.find((p) => p.url.includes('studio.hovis.invalid'));
      if (!page) throw new Error('the Studio page is not open');
      return await attach(page.webSocketDebuggerUrl);
    } catch (err) {
      if (Date.now() > end) throw err;
    }
  }
}

async function attach(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools refused')); });
  const waiting = new Map();
  let id = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const e = m.params.exceptionDetails;
      check('no error in the page', false, e.exception?.description ?? e.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && /^(error|warning)$/.test(m.params.type)) {
      console.log(`[page ${m.params.type}] ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
  };
  ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('the page went away')); };
  await send('Runtime.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return { js, touch, close: () => ws.close() };
}

/** What is on the screen, the page's and Android's own things alike, as uiautomator tells it. */
function dump() {
  shell('uiautomator dump /sdcard/ui.xml');
  return shell('cat /sdcard/ui.xml').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))); // emoji come as numbers
}

/** Taps what Android itself shows (its own windows, not the page): the first thing with this text or id. */
async function tap(what, pattern, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) {
    let ui = '';
    try { ui = dump(); } catch { continue; } // while something moves there is nothing to dump
    const node = ui.match(/<node [^>]*>/g)?.find((n) => pattern.test(n));
    const at = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? '');
    if (!at) continue;
    shell(`input tap ${(Number(at[1]) + Number(at[3])) / 2} ${(Number(at[2]) + Number(at[4])) / 2}`);
    check(what, true);
    return true;
  }
  check(what, false, 'not on the screen');
  return false;
}

/** A fresh app, straight on the Studio page. */
async function start({ clear = true } = {}) {
  if (clear) shell(`pm clear ${APP}`); else shell(`am force-stop ${APP}`);
  shell(`cmd locale set-app-locales ${APP} --locales ko-KR`);
  shell(`am start -W -n ${APP}/.studio.StudioActivity`);
  const page = await connect();
  for (const end = Date.now() + 40000; !(await page.js("document.readyState === 'complete' && Boolean(window.__app && document.querySelector('.home-step'))")); await wait(200)) {
    if (Date.now() > end) throw new Error('the page does not start');
  }
  return page;
}

const turn = async (sideways) => {
  shell('settings put system accelerometer_rotation 0');
  shell(`settings put system user_rotation ${sideways ? 1 : 0}`);
  await wait(2500);
};

/** Buttons and fields that are cut off at the side, unless something around them scrolls. */
const CUT_OFF = `(() => { const out = [];
  for (const e of document.querySelectorAll('button, input, select, a, h1, h2, .box-head')) {
    if (!e.offsetParent) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || (r.left >= -1 && r.right <= innerWidth + 1)) continue;
    let p = e.parentElement;
    while (p && !(p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(p).overflowX))) p = p.parentElement;
    if (!p) out.push((e.id || e.className || e.tagName) + ' ' + e.textContent.trim().slice(0, 20) + ' ' + Math.round(r.left) + '-' + Math.round(r.right));
  }
  return out.slice(0, 8); })()`;

const parts = {
  async looks() {
    const { js, close } = await start();
    await js("window.studio.call('connect', 'virtual', 115200)").catch((e) => check('virtual DRC', false, e.message));
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    const places = [['home'], ['play', 'connect'], ['play', 'play'], ['play', 'teach'], ['play', 'care'], ['play', 'learn'], ['studio', 'build'], ['studio', 'motion'],
      ['studio', 'blocks'], ['studio', 'robot'], ['studio', 'calib'], ['robot', 'joints'], ['robot', 'fleet']];
    for (const sideways of [false, true]) {
      await turn(sideways);
      const way = sideways ? 'sideways' : 'upright';
      console.log(`     ${way}: ${await js("innerWidth + ' x ' + innerHeight + ', Chrome ' + /Chrome\\/(\\d+)/.exec(navigator.userAgent)[1]")}`);
      for (const [area, tab] of places) {
        await js(`window.__app.go(${JSON.stringify(area)}, ${JSON.stringify(tab ?? null)} ?? undefined, { autoSim: ${tab !== 'connect'} })`);
        await wait(area === 'play' ? 3500 : 1500);
        await js("(document.querySelector('#coach:not(.hidden) .coach-close')?.click(), 0)"); // the help was seen by the walk of the PC
        if (tab === 'build' && !sideways) await js("(document.getElementById('build-demo-take').click(), window.__app.go('studio', 'build'), document.querySelectorAll('#build-steps li')[4]?.click(), 0)");
        if (tab === 'motion') { await js('(window.__studio.selectFrame(1), 0)'); await wait(800); }
        for (let i = 0; i < 40 && await js("Boolean(document.querySelector('.toast'))"); i += 1) await wait(250);
        await js('new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 2000); }).then(() => 0)');
        if (tab === 'joints') {
          await js("(document.querySelector('.robot-card[data-robot=\"hovis_lite\"]')?.click(), 0)");
          await wait(1200);
          await js("(document.querySelector('#joints-virtual')?.click(), 0)");
          await wait(1500);
          await js("(window.__app.joints.select('right_shoulder_pitch'), 0)");
          await wait(800);
        }
        if (tab === 'fleet' && !sideways) { await js("(document.getElementById('fleet-practice').click(), 0)"); await wait(2500); }
        await shot(`${way}-${area}${tab ? `-${tab}` : ''}`);
        const cut = await js(CUT_OFF);
        check(`${way} ${area} ${tab ?? ''}: nothing is cut off`, !cut.length, cut.join(' | '));
        const wide = await js('document.documentElement.scrollWidth - innerWidth');
        if (wide > 1) check(`${way} ${area} ${tab ?? ''}: not wider than the screen`, false, `${wide} px`);
      }
      await js("(document.getElementById('conn-btn').click(), 0)");
      await wait(500);
      await shot(`${way}-connections`);
      await js("(document.getElementById('conn-btn').click(), document.getElementById('settings-btn').click(), 0)");
      await wait(3000);
      await shot(`${way}-settings`);
      shell('input keyevent BACK');
      for (let i = 0; i < 20 && (await js("Boolean(document.querySelector('#overlay .modal-backdrop'))")); i += 1) await wait(250); // a busy emulator takes its time
      await wait(700);
      check(`${way}: the back button closes a window first`, (await js("!document.querySelector('#overlay .modal-backdrop') && document.body.dataset.area")) === 'robot');
    }
    await turn(false);
    close();
  },

  async phone() {
    // as the phone's home screen starts it
    shell(`pm clear ${APP}`);
    shell(`cmd locale set-app-locales ${APP} --locales ko-KR`);
    shell(`am start -W -n ${APP}/.MainActivity`);
    const { js, close } = await connect();
    const until = async (what, code, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await js(`Boolean(${code})`).catch(() => false)) { check(what, true); return true; }
      check(what, false, 'timed out');
      return false;
    };
    await until('it opens on the first screen of the Studio', "window.__app && document.body.dataset.area === 'home' && document.querySelector('.home-step')");
    await wait(3000);
    await shot('phone-first');

    // a robot on the network: a real WebSocket to the computer that runs the emulator
    const robot = spawn(process.execPath, [path.join(__dirname, 'fake-hovis.js'), '9191', 'lite', '4'], { stdio: 'inherit' });
    try {
      await wait(1500);
      await js("(window.__app.go('robot', 'fleet'), 0)");
      await js(`(() => { document.getElementById('fleet-add').classList.remove('hidden');
        document.getElementById('fleet-add-name').value = '거실 Lite'; document.getElementById('fleet-add-address').value = '10.0.2.2:9191';
        document.getElementById('fleet-add').requestSubmit(); })()`);
      const st = 'window.__fleet.status.get(window.__fleet.selected)';
      if (await until('a robot on the network answers', st)) {
        const before = await js(`${st}.steps`);
        for (let i = 0; i < 12; i += 1) { await js("window.studio.call('fleetDrive', window.__fleet.selected, 0.1, 0, 0)"); await wait(150); }
        await until('and walks', `${st}.steps > ${before}`);
      }
      await shot('phone-fleet-network');
    } finally { robot.kill(); }

    // a motion goes to the phone's files and comes back
    const S = 'window.__studio.state';
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    await js("(window.__app.go('studio', 'motion'), 0)");
    await js("(() => { const e = document.getElementById('motion-name'); e.value = 'phonetest'; e.dispatchEvent(new Event('change')); document.getElementById('frame-add').click(); })()");
    await until('a motion that is not saved', `${S}.motions[${S}.active].dirty`);
    await js("(window.__app.go('home'), 0)");
    shell('input keyevent BACK');
    await tap('leaving asks about the motion that is not saved', /text="돌아갈게요"/i);
    await wait(700);
    check('and stays', (await js('document.body.dataset.area')) === 'home');
    await js("(window.__app.go('studio', 'motion'), 0)");
    await js("(document.getElementById('motion-save').click(), 0)");
    await wait(2000);
    await shot('phone-save');
    await tap("Android's window to save it", /resource-id="android:id\/button1"/);
    await wait(2500);
    try { // once more if it was still sliding in; whether it worked is what the next line tells
      const at = /resource-id="android:id\/button1"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(dump());
      if (at) shell(`input tap ${(Number(at[1]) + Number(at[3])) / 2} ${(Number(at[2]) + Number(at[4])) / 2}`);
    } catch { /* it is closing */ }
    await until('it is saved', `${S}.motions[${S}.active].file && !${S}.motions[${S}.active].dirty`);
    const before = await js(`${S}.motions[${S}.active].motion.frames.length`);
    console.log(`     files: ${shell('ls -la /sdcard/Download /sdcard/Documents 2>/dev/null').replace(/\s+/g, ' ')}`);
    await js(`(() => { ${S}.motions.splice(0); document.getElementById('motion-open').click(); })()`);
    await wait(2000);
    await shot('phone-open');
    await tap("Android's window to open it", /text="phonetest[^"]*"/);
    await until('and it is back with all its frames', `${S}.motions.some((m) => m.name.startsWith('phonetest') && m.motion.frames.length === ${before})`);
    shell('input keyevent BACK');
    await wait(700);
    check('back leads to the first screen', (await js('document.body.dataset.area')) === 'home');
    shell('input keyevent BACK');
    await wait(2500);
    const focus = shell('dumpsys activity activities | grep -m1 -E "ResumedActivity|topResumedActivity"');
    check('and from there out of the app', !focus.includes(APP), focus.trim());
    close();
  },

  async remote() {
    shell('settings put secure immersive_mode_confirmations confirmed'); // Android's own hint about full screen
    const { js, close } = await start();
    const text = (pattern) => new RegExp(`(text|content-desc)="[^"]*${pattern}[^"]*"`);
    const see = async (what, pattern, ms = 12000) => {
      let ui = '';
      for (const end = Date.now() + ms; Date.now() < end; await wait(400)) {
        try { ui = dump(); } catch { continue; }
        if (text(pattern).test(ui)) { check(what, true); return true; }
      }
      check(what, false, [...ui.matchAll(/text="([^"]+)"/g)].map((m) => m[1]).slice(0, 30).join(' | '));
      return false;
    };
    const back = async () => { shell('input keyevent BACK'); await wait(1200); };
    // A swipe carries a list further on one run than on another, so this scrolls in small steps until the thing shows.
    const scrollTo = async (pattern, from = 1700, to = 1100) => {
      for (let i = 0; i < 8; i += 1) {
        try { if (pattern.test(dump())) return; } catch { /* still moving */ }
        shell(`input swipe 540 ${from} 540 ${to} 600`);
        await wait(900);
      }
    };
    const robot = "document.querySelector('#conn-btn .dot-remote')";
    await js("([...document.querySelectorAll('#area-home button')].find((b) => b.textContent.includes('🕹️')).scrollIntoView({ block: 'center' }), 0)");
    await wait(600);
    await tap('the first screen leads there', text('리모컨'));
    await see('the remote is a tab of the Studio', '로봇 없이');
    check('under the header of the Studio', (await js('document.body.dataset.area')) === 'robot' && (await js("document.querySelector('.sub-tab.active').dataset.tab")) === 'remote');
    await js("(document.querySelector('.coach-close')?.click(), 0)");
    await wait(900);
    await shot('remote-home');
    await js("(document.getElementById('conn-btn').click(), 0)");
    await see('the list of connections', '연결 모아 보기');
    await wait(1500);
    await shot('remote-connections');
    check('a window of the page lies on top', !text('파이터').test(dump()));
    await back();
    await see('and gives the place back', '파이터');
    await tap('to the robots', /text="로봇 연결"/);
    await see('cable and Bluetooth', 'USB 케이블');
    await shot('remote-connect');
    await back();
    await tap('demo mode', /text="[^"가-힣]*체험 모드"/);
    await wait(1200);
    check('the header shows its robot', await js(`Boolean(${robot})`));
    await shot('remote-demo');
    await scrollTo(text('껴안듯'));
    await wait(600);
    await shot('remote-home-lower');
    for (const [name, open, inside] of [['lite', '관제 대시보드', '비상 정지'], ['joints', '슬라이더로', '비상 정지'], ['map', '탐사하며', '비상 정지'], ['grasp', '껴안듯', '비상 정지'], ['help', '도움말', '1'], ['settings', '리모컨 설정', '채널']]) {
      if (name === 'help') { shell('input swipe 540 1900 540 700 300'); await wait(1200); } // and from here on the list stays where it was
      await scrollTo(text(open));
      if (!(await tap(`${name}: open`, text(open)))) continue;
      await see(`${name}: there`, inside);
      await wait(2000);
      await shot(`remote-${name}`);
      if (name === 'lite') {
        for (let i = 0; i < 2; i += 1) { shell('input swipe 540 1900 540 900 600'); await wait(800); }
        await shot('remote-lite-sensors');
      }
      if (name === 'map') {
        shell('input swipe 540 1900 540 1100 600');
        await wait(800);
        await tap('the virtual robot explores', text('탐사 \\('));
        await scrollTo(text('비상 정지'), 1100, 1900);
        await wait(45000);
        await shot('remote-map-explored');
        await tap('and stops', text('비상 정지'));
      }
      await back();
    }
    for (let i = 0; i < 3; i += 1) shell('input swipe 540 900 540 2100 200');
    await wait(1000);
    for (const [name, open, inside] of [['motion', '태스크 실행', '모션 번호'], ['pad', '1·2·3 버튼', '앞으로'], ['fighter', '패드 3개', 'READY']]) {
      if (!(await tap(`${name}: open`, text(open)))) continue;
      await wait(1500);
      await see(`${name}: there`, inside);
      if (name !== 'motion') {
        const size = /cur=(\d+)x(\d+)/.exec(shell('dumpsys window displays | grep -m1 cur='));
        check(`${name}: sideways`, Number(size?.[1]) > Number(size?.[2]), size?.[0]);
      }
      await shot(`remote-${name}`);
      await back();
      await wait(1200);
    }
    await see('back under the header', '체험 끝내기');
    await tap('motion once more', text('태스크 실행'));
    await tap('a motion is sent', /text="[^"]*모션 실행"/);
    await tap('the packets', text('패킷 보기'));
    await see('they are listed', '지우기');
    await wait(3000);
    await shot('remote-packets');
    await back();
    await back();
    await see('and back again', '체험 끝내기');
    const fits = await js("Math.round(document.getElementById('area-remote').getBoundingClientRect().height)");
    check('the area has its size again', fits > 400, `${fits} px`);
    await turn(true);
    await shot('remote-sideways');
    await turn(false);
    await js("(document.getElementById('lang-btn').click(), 0)");
    await see('it speaks the language of the Studio', 'Demo mode');
    await shot('remote-english');
    await js("(document.getElementById('lang-btn').click(), window.__app.go('studio', 'motion'), 0)");
    await wait(1500);
    check('gone with its tab', !text('체험 끝내기').test(dump()));
    await js("(document.getElementById('conn-btn').click(), document.querySelector('[data-conn=remote] .text-btn').click(), 0)");
    await wait(1500);
    check('disconnected from the list of connections', !(await js(`Boolean(${robot})`)));
    await js("(document.getElementById('settings-btn').click(), 0)");
    await wait(1500);
    await shot('remote-studio-settings');
    close();
  },
};

for (const name of PC_PARTS) {
  parts[name] = async () => {
    const page = await start();
    process.env.WALK = name;
    const win = { webContents: { sendInputEvent({ type, x, y }) { // the PC walk clicks with a mouse, here it is a finger
      if (type === 'mouseDown') page.touch('touchStart', x, y);
      if (type === 'mouseUp') page.touch('touchEnd', x, y);
    } } };
    await require('./walkthrough.js')({ js: page.js, shot: (n) => shot(`${name}-${n}`), wait, win });
    page.close();
  };
}

(async () => {
  for (let tries = 5; ; tries -= 1) { // right after the start adbd is not always ready to begin again
    try { adb('root'); break; } catch (err) { if (!tries) throw err; }
    await wait(3000);
    adb('wait-for-device');
  }
  await wait(1500);
  adb('wait-for-device');
  for (const name of wanted.length ? wanted : Object.keys(parts)) {
    console.log(`── ${name}`);
    shell('logcat -c');
    try { await parts[name](); } catch (err) {
      check(`${name} went through`, false, err.stack);
      await shot(`${name}-stopped`);
    }
    const crash = shell(`logcat -d -s AndroidRuntime:E chromium:E | grep -v "^-----" | tail -40`).trim();
    if (crash) console.log(`     logcat:\n${crash}`);
    if (/FATAL EXCEPTION/.test(crash)) check('the app did not crash', false);
  }
  process.exit(failures || process.exitCode ? 1 : 0);
})();
