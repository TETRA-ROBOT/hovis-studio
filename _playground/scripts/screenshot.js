// Launches the app headless with virtual servos and writes screenshots to ./screenshots.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');

const dir = path.resolve(process.argv[2] || 'screenshots');
const args = ['.', '--ozone-platform=headless', '--disable-gpu'];
if (process.platform === 'linux') args.push('--no-sandbox');
const result = spawnSync(electron, args, {
  cwd: path.join(__dirname, '..'),
  env: { ...process.env, PLAYGROUND_SCREENSHOT_DIR: dir },
  stdio: 'inherit',
  timeout: 60000,
});
process.exit(result.status ?? 1);
