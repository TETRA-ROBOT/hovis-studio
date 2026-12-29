// Dev launcher. The npm Electron binary has no AppArmor profile, so Ubuntu 24.04 blocks its
// sandbox; the installed .deb ships a profile and keeps the sandbox. Page content is local-only,
// context-isolated and CSP-locked either way.
//   --virtual   no real port is opened, only virtual ones (npm run start:virtual). As an option
//               instead of VAR=1 in package.json, because that does not work in the Windows shell.
//   --sim       begins in the playground with virtual servos (npm run start:sim); real ports still work
const { spawn } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');

const asked = process.argv.slice(2);
const args = ['.', ...asked.filter((arg) => arg !== '--virtual')];
const env = { ...process.env };
if (asked.includes('--virtual')) env.HOVIS_VIRTUAL_ONLY = '1';
if (process.platform === 'linux') args.push('--no-sandbox');
const child = spawn(electron, args, { cwd: path.join(__dirname, '..'), env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
