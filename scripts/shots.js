// Dev only: runs the app headless (software WebGL, virtual devices only) and saves screenshots.
//   node scripts/shots.js <folder> [walk-through.js]
// Without a walk-through it takes the pictures used in README.md (see src/main/screenshot.js).
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');

const [dir = 'screenshots', script] = process.argv.slice(2);
const args = ['.', '--ozone-platform=headless', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
if (process.platform === 'linux') args.push('--no-sandbox');
const env = { ...process.env, HOVIS_VIRTUAL_ONLY: '1', STUDIO_SCREENSHOT_DIR: path.resolve(dir) };
if (script) env.STUDIO_SCRIPT = path.resolve(script);
else if (!Object.keys(env).some((k) => /^STUDIO_(README|FLEET|KIT|CALIB|UPDATE_URL)$/.test(k))) env.STUDIO_README = '1';
const result = spawnSync(electron, args, { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 180000 });
// Headless Chromium grumbles about D-Bus and GPUs that are not there; keep only what the app says.
const noise = /dbus|gpu|vaapi|viz|angle|egl|gl_|Failed to connect to the bus|DevTools/i;
for (const line of `${result.stdout}\n${result.stderr}`.split('\n')) if (line.trim() && (/^(ok  |FAIL) /.test(line) || !noise.test(line))) console.log(line);
process.exit(result.status ?? 1);
